(function () {
  'use strict';

  const PALETTE = ['#C2442B','#3F6B5E','#3B5BA0','#C97A18','#7C3F8A','#1E7A8C','#B23E76','#5C8A3F'];

  function hashColor(s) {
    let h = 0;
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
    return PALETTE[Math.abs(h) % PALETTE.length];
  }

  function genId() { return Math.random().toString(36).slice(2, 10); }

  function initials(name) {
    const parts = name.trim().split(/\s+/);
    if (parts.length >= 2) return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
    return name.slice(0, 2).toUpperCase();
  }

  function pathFor(node, root) {
    const parts = [];
    let cur = node;
    while (cur && cur !== root) {
      const p = cur.parentElement;
      if (!p) break;
      parts.push(Array.prototype.indexOf.call(p.childNodes, cur));
      cur = p;
    }
    return parts.reverse();
  }

  function nodeFromPath(path, root) {
    let cur = root;
    for (const idx of path) {
      if (!cur.childNodes || idx >= cur.childNodes.length) return null;
      cur = cur.childNodes[idx];
    }
    return cur;
  }

  function relTime(ts) {
    const s = Math.round((Date.now() - ts) / 1000);
    if (s < 60) return s + 's ago';
    if (s < 3600) return Math.round(s / 60) + 'm ago';
    if (s < 86400) return Math.round(s / 3600) + 'h ago';
    return new Date(ts).toLocaleDateString();
  }

  function escapeHtml(s) {
    return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  }

  /* ── Identity ── */
  let userName = localStorage.getItem('collab.name') || '';
  const userId = localStorage.getItem('collab.uid') || genId();
  if (!userName) userName = 'guest-' + userId.slice(0, 3);
  localStorage.setItem('collab.uid', userId);
  localStorage.setItem('collab.name', userName);
  const userColor = hashColor(userId + userName);
  const userInitials = initials(userName);

  /* ── DOM refs ── */
  const $remote = document.getElementById('remote-host');
  const $reader = document.getElementById('reader');
  const $presAvatars = document.getElementById('presence-avatars');
  const $commentsList = document.getElementById('comments-list');
  const $emptyState = document.getElementById('empty-state');
  const $nameInput = document.getElementById('name-input');
  const $myAvatar = document.getElementById('my-avatar');
  const $myColorLabel = document.getElementById('my-color-label');
  const $addBubble = document.getElementById('add-bubble');
  const $btnComment = document.getElementById('btn-comment');
  const $composer = document.getElementById('composer');
  const $composerText = document.getElementById('composer-text');
  const $composerSubmit = document.getElementById('composer-submit');
  const $composerCancel = document.getElementById('composer-cancel');
  const $composerTitle = document.getElementById('composer-title');
  const $composerAvatar = document.getElementById('composer-avatar');
  const $composerType = document.getElementById('composer-type');
  const $toasts = document.getElementById('toasts');
  const $connStatus = document.getElementById('conn-status');
  const $commentCount = document.getElementById('comment-count');
  const $noteCount = document.getElementById('note-count');

  /* ── Set identity ── */
  $nameInput.value = userName;
  $myAvatar.textContent = userInitials;
  $myAvatar.style.background = userColor;
  $myAvatar.style.color = userColor;
  if ($myColorLabel) {
    $myColorLabel.textContent = userName || 'you';
    $myColorLabel.style.color = userColor;
  }

  $nameInput.addEventListener('change', () => {
    userName = $nameInput.value.trim() || ('guest-' + userId.slice(0, 3));
    localStorage.setItem('collab.name', userName);
    if ($myColorLabel) $myColorLabel.textContent = userName;
    announcePresence();
  });

  /* ── Mode tabs ── */
  let mode = 'comments';

  document.querySelectorAll('.mode-tab').forEach(t => {
    t.addEventListener('click', () => {
      document.querySelectorAll('.mode-tab').forEach(x => x.classList.remove('active'));
      t.classList.add('active');
      mode = t.dataset.mode;
      hideComposer();
    });
  });

  /* ── SSE ── */
  const ROOM = 'default';
  const ev = new EventSource('/events?room=' + encodeURIComponent(ROOM));
  const presenceMap = new Map(); // uid -> { color, name }

  ev.addEventListener('presence', e => {
    renderPresence();
  });

  ev.addEventListener('presence:join', e => {
    const d = JSON.parse(e.data);
    presenceMap.set(d.uid, { color: d.color, name: d.user });
    renderPresence();
    if (d.uid !== userId) {
      toast(d.color, initials(d.user), d.user + ' joined');
    }
  });

  ev.addEventListener('comment:new', e => {
    const d = JSON.parse(e.data);
    const c = d.comment;
    comments.push(c);
    renderComments();
    applyHighlight(c);
    updateCounts();
    if (c.user !== userName) {
      toast(c.color, initials(c.user), c.user + ' added a ' + c.addType);
    }
  });

  ev.addEventListener('comment:delete', e => {
    const d = JSON.parse(e.data);
    comments = comments.filter(c => c.id !== d.id);
    renderComments();
    removeHighlight(d.id);
    updateCounts();
  });

  ev.addEventListener('note:new', e => {
    const d = JSON.parse(e.data);
    const c = d.note;
    comments.push(c);
    renderComments();
    updateCounts();
  });

  /* ── Announce presence ── */
  announcePresence();
  setInterval(announcePresence, 25000);

  function announcePresence() {
    fetch('/api/presence', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ room: ROOM, user: userName, color: userColor, uid: userId })
    }).catch(() => {});
    presenceMap.set(userId, { color: userColor, name: userName });
    renderPresence();
  }

  /* ── Connection status ── */
  ev.addEventListener('open', () => { $connStatus.textContent = 'connected'; $connStatus.style.color = '#3F6B5E'; });
  ev.addEventListener('error', () => { $connStatus.textContent = 'reconnecting'; $connStatus.style.color = '#C2442B'; });

  /* ── Load PRD ── */
  let comments = [];
  let notes = [];
  let pendingRange = null;

  fetch('/prd')
    .then(r => r.text())
    .then(html => {
      $remote.innerHTML = html;
      return fetch('/api/comments?room=' + encodeURIComponent(ROOM)).then(r => r.json());
    })
    .then(all => {
      const seen = new Set(comments.map(c => c.id));
      for (const c of (all || [])) {
        if (!seen.has(c.id)) comments.push(c);
      }
      renderComments();
      comments.forEach(c => applyHighlight(c));
      updateCounts();
    })
    .catch(err => {
      $remote.innerHTML = '<div class="loading-prd">Could not load PRD: ' + escapeHtml(err.message) + '</div>';
    });

  /* ── Text selection bubble ── */
  document.addEventListener('mouseup', () => { if (mode === 'comments') setTimeout(positionBubble, 10); });
  document.addEventListener('keyup', () => { if (mode === 'comments') setTimeout(positionBubble, 10); });

  function positionBubble() {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) return hideBubble();
    const range = sel.getRangeAt(0);
    if (!$remote.contains(range.commonAncestorContainer)) return hideBubble();
    const text = range.toString().trim();
    if (text.length < 2) return hideBubble();
    pendingRange = range.cloneRange();
    const rect = range.getBoundingClientRect();
    const rRect = $reader.getBoundingClientRect();
    $addBubble.style.left = (rect.left + rect.width / 2 - rRect.left + $reader.scrollLeft - 70) + 'px';
    $addBubble.style.top = (rect.top - rRect.top - 44 + $reader.scrollTop) + 'px';
    $addBubble.classList.add('visible');
  }

  function hideBubble() { $addBubble.classList.remove('visible'); }

  /* ── Comment bubble → composer ── */
  $btnComment.addEventListener('click', () => {
    if (!pendingRange) return;
    showComposer({
      title: 'Comment on selection',
      quote: pendingRange.toString().trim(),
      anchor: serializeRange(pendingRange),
      addType: 'comment'
    });
    hideBubble();
    window.getSelection().removeAllRanges();
  });

  $composerCancel.addEventListener('click', hideComposer);
  $composerSubmit.addEventListener('click', submitComposer);
  $composerText.addEventListener('keydown', e => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); submitComposer(); }
    if (e.key === 'Escape') hideComposer();
  });

  function showComposer({ title, quote, anchor, addType }) {
    $composerTitle.textContent = title;
    $composerAvatar.textContent = userInitials;
    $composerAvatar.style.background = userColor;
    $composerType.textContent = addType;
    $composerText.value = '';
    $composerText.placeholder = quote ? 'Reply to this passage…' : 'Write your thoughts…';
    $composer._anchor = anchor;
    $composer._quote = quote || '';
    $composer._addType = addType;

    let left, top;
    if (pendingRange) {
      const r = pendingRange.getBoundingClientRect();
      const rRect = $reader.getBoundingClientRect();
      left = r.left - rRect.left + $reader.scrollLeft;
      top = r.bottom - rRect.top + $reader.scrollTop + 10;
    } else {
      left = 40; top = 80;
    }
    $composer.style.left = Math.min(left, $reader.offsetWidth - 320) + 'px';
    $composer.style.top = Math.min(top, $reader.scrollHeight - 200) + 'px';
    $composer.classList.add('visible');
    setTimeout(() => $composerText.focus(), 50);
  }

  function hideComposer() {
    $composer.classList.remove('visible');
    $composerText.value = '';
    pendingRange = null;
  }

  async function submitComposer() {
    const body = $composerText.value.trim();
    if (!body) { hideComposer(); return; }
    const payload = {
      room: ROOM,
      user: userName,
      color: userColor,
      anchor: $composer._anchor,
      quote: $composer._quote,
      body: body,
      addType: $composer._addType
    };
    try {
      const res = await fetch('/api/comment', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (data.ok) hideComposer();
      else alert('Error: ' + (data.error || 'unknown'));
    } catch (e) {
      alert('Could not post comment');
    }
  }

  /* ── Range serialization ── */
  function serializeRange(range) {
    if (!range) return null;
    return {
      startPath: pathFor(range.startContainer, $remote),
      startOffset: range.startOffset,
      endPath: pathFor(range.endContainer, $remote),
      endOffset: range.endOffset,
      quote: range.toString().trim().slice(0, 200)
    };
  }

  function deserializeRange(anchor) {
    if (!anchor || !anchor.startPath) return null;
    const sn = nodeFromPath(anchor.startPath, $remote);
    const en = nodeFromPath(anchor.endPath, $remote);
    if (!sn || !en) return null;
    try {
      const r = document.createRange();
      r.setStart(sn, Math.min(anchor.startOffset, sn.length || 0));
      r.setEnd(en, Math.min(anchor.endOffset, en.length || 0));
      return r;
    } catch (_) { return null; }
  }

  /* ── Highlights ── */
  function applyHighlight(c) {
    if (!c.anchor) return;
    const range = deserializeRange(c.anchor);
    if (!range || range.collapsed || range.toString().trim().length === 0) return;
    try {
      const span = document.createElement('span');
      span.className = 'collab-highlight' + (c.addType === 'note' ? ' note' : '');
      span.dataset.id = c.id;
      span.dataset.author = c.user;
      span.style.background = 'linear-gradient(transparent 35%, ' + c.color + '33 35%, ' + c.color + '44 100%)';
      span.style.color = c.color;
      range.surroundContents(span);
      span.addEventListener('click', () => {
        showComposer({ title: 'Reply to ' + c.user, quote: c.anchor.quote, anchor: c.anchor, addType: 'comment' });
      });
    } catch (_) {
      try {
        const span = document.createElement('span');
        span.className = 'collab-highlight';
        span.dataset.id = c.id;
        span.style.background = 'linear-gradient(transparent 35%, ' + c.color + '30 100%)';
        range.extractContents();
        range.insertNode(span);
      } catch (_) {}
    }
  }

  function removeHighlight(id) {
    document.querySelectorAll('.collab-highlight[data-id="' + id + '"]').forEach(h => {
      const p = h.parentNode;
      while (h.firstChild) p.insertBefore(h.firstChild, h);
      p.removeChild(h);
      p.normalize();
    });
  }

  /* ── Render comments ── */
  function renderComments() {
    const filtered = comments.filter(c => {
      if (mode === 'notes') return c.addType === 'note';
      return c.addType === 'comment' || !c.addType;
    });
    updateCounts();
    if (filtered.length === 0) {
      $commentsList.innerHTML = '';
      const empty = document.getElementById('empty-state');
      if (empty) $commentsList.appendChild(empty);
      else {
        const e = document.createElement('div');
        e.className = 'empty-state';
        e.id = 'empty-state';
        e.innerHTML = '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>No ' + mode + ' yet.<br>Select any text to start a thread.';
        $commentsList.appendChild(e);
      }
      return;
    }
    $commentsList.innerHTML = '';
    const ordered = filtered.slice().sort((a, b) => b.createdAt - a.createdAt);
    for (const c of ordered) {
      const card = document.createElement('div');
      card.className = 'comment-card';
      const ini = initials(c.user);
      card.innerHTML =
        '<button class="del" data-id="' + c.id + '" title="Delete">&times;</button>' +
        '<div class="avatar-row">' +
          '<span class="mini-avatar" style="background:' + c.color + '">' + ini + '</span>' +
          '<span class="author-name" style="color:' + c.color + '">' + escapeHtml(c.user) + '</span>' +
          '<span class="time">' + relTime(c.createdAt) + '</span>' +
        '</div>' +
        (c.quote ? '<div class="quote">&ldquo;' + escapeHtml(c.quote) + '&rdquo;</div>' : '') +
        '<div class="body"><span style="display:block;width:20px;height:2px;border-radius:1px;margin-bottom:8px;background:' + c.color + ';opacity:0.4"></span>' + escapeHtml(c.body) + '</div>';
      card.querySelector('.del').addEventListener('click', () => {
        fetch('/api/comment?id=' + c.id + '&room=' + encodeURIComponent(ROOM), { method: 'DELETE' }).catch(() => {});
      });
      $commentsList.appendChild(card);
    }
  }

  function updateCounts() {
    if ($commentCount) $commentCount.textContent = comments.filter(c => c.addType === 'comment' || !c.addType).length;
    if ($noteCount) $noteCount.textContent = comments.filter(c => c.addType === 'note').length;
  }

  /* ── Presence ── */
  function renderPresence() {
    $presAvatars.innerHTML = '';
    if (presenceMap.size <= 1) {
      $presAvatars.innerHTML = '<span class="empty-state" style="padding:0">just you</span>';
      return;
    }
    for (const [uid, info] of presenceMap) {
      const el = document.createElement('span');
      el.className = 'presence-avatar';
      el.style.background = info.color;
      el.textContent = initials(info.name);
      el.dataset.tooltip = info.name + (uid === userId ? ' (you)' : '');
      $presAvatars.appendChild(el);
    }
  }

  /* ── Toasts ── */
  function toast(color, ini, text) {
    const el = document.createElement('div');
    el.className = 'toast';
    el.innerHTML =
      '<span class="mini-avatar" style="background:' + color + '">' + ini + '</span>' +
      '<span class="toast-body">' + escapeHtml(text) + '</span>';
    $toasts.appendChild(el);
    setTimeout(() => {
      el.style.animation = 'toastOut 0.3s ease-in forwards';
      setTimeout(() => el.remove(), 300);
    }, 3500);
  }

  /* ── Margin notes mode ── */
  $reader.addEventListener('click', e => {
    if (mode !== 'notes') return;
    if (e.target.closest('.composer') || e.target.closest('.sidebar') || e.target.closest('.add-bubble')) return;
    if (e.target.classList.contains('collab-highlight')) return;
    const root = $remote;
    let node = e.target;
    while (node && !node.parentElement) node = node.parentElement;
    if (!root.contains(node)) return;
    try {
      const r = document.createRange();
      r.selectNode(e.target);
      pendingRange = r;
    } catch (_) { return; }
    showComposer({ title: 'Margin note', quote: '', anchor: serializeRange(pendingRange), addType: 'note' });
  });

  /* ── Init ── */
  hideBubble();
  renderPresence();
})();
