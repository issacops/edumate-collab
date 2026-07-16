const http = require('http');
const fs   = require('fs');
const path = require('path');
const url  = require('url');

const PUB_DIR   = path.join(__dirname, 'public');
const PRD_PATH  = path.join(__dirname, 'prd.html');
const DATA_DIR  = process.env.DATA_DIR || path.join(__dirname, 'data');
const DB_FILE   = path.join(DATA_DIR, 'comments.json');
const PORT      = process.env.PORT ? Number(process.env.PORT) : 8080;

const rooms = new Map();

function loadDB() {
  try {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    const raw = fs.readFileSync(DB_FILE, 'utf8');
    const data = JSON.parse(raw);
    for (const [key, val] of Object.entries(data)) {
      rooms.set(key, { comments: val.comments || [], users: 0, nextId: val.nextId || 1 });
    }
  } catch (_) {}
}

function saveDB() {
  try {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    const obj = {};
    for (const [key, val] of rooms) {
      obj[key] = { nextId: val.nextId, comments: val.comments };
    }
    fs.writeFileSync(DB_FILE, JSON.stringify(obj, null, 2), 'utf8');
  } catch (_) {}
}

loadDB();

function ensureRoom(key) {
  if (!rooms.has(key)) rooms.set(key, { comments: [], users: 0, nextId: 1 });
  return rooms.get(key);
}

const subscribers = new Set();

function broadcast(roomKey, event) {
  const payload = `data: ${JSON.stringify(event)}\n\n`;
  let sent = 0;
  for (const sub of subscribers) {
    if (sub.roomKey === roomKey) {
      try { sub.res.write(payload); sent++; } catch (_) {}
    }
  }
  return sent;
}

function genId() { return Math.random().toString(36).slice(2, 12); }

function hashColor(seed) {
  const palette = [
    '#C2442B', '#3F6B5E', '#3B5BA0', '#C97A18',
    '#7C3F8A', '#1E7A8C', '#B23E76', '#5C8A3F'
  ];
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) | 0;
  return palette[Math.abs(h) % palette.length];
}

function countInRoom(roomKey) {
  let n = 0;
  for (const s of subscribers) if (s.roomKey === roomKey) n++;
  return n;
}

function writeJSON(res, code, data) {
  const j = JSON.stringify(data);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*'
  });
  res.end(j);
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js':   'application/javascript; charset=utf-8',
  '.css':  'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg':  'image/svg+xml'
};

const server = http.createServer((req, res) => {
  const parsed = url.parse(req.url, true);
  const { pathname } = parsed;

  if (pathname === '/health') {
    writeJSON(res, 200, { ok: true, uptime: process.uptime() });
    return;
  }

  if (pathname === '/events') {
    const roomKey = parsed.query.room || 'default';
    ensureRoom(roomKey);

    res.writeHead(200, {
      'Content-Type':  'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection':    'keep-alive',
      'Access-Control-Allow-Origin': '*'
    });
    res.write('retry: 3000\n\n');

    const sub = { res, roomKey };
    subscribers.add(sub);
    req.on('close', () => {
      subscribers.delete(sub);
      broadcast(roomKey, { type: 'presence', count: countInRoom(roomKey) });
    });
    broadcast(roomKey, { type: 'presence', count: countInRoom(roomKey) });
    return;
  }

  if (pathname === '/api/comments' && req.method === 'GET') {
    const roomKey = parsed.query.room || 'default';
    writeJSON(res, 200, ensureRoom(roomKey).comments);
    return;
  }

  if (pathname === '/api/comment' && req.method === 'POST') {
    let body = '';
    req.on('data', c => { body += c; if (body.length > 1e6) req.destroy(); });
    req.on('end', () => {
      try {
        const data = JSON.parse(body);
        const roomKey = data.room || 'default';
        const room = ensureRoom(roomKey);
        const comment = {
          id:        room.nextId++,
          user:      data.user  || 'anonymous',
          color:     data.color || hashColor(data.user || 'anonymous'),
          anchor:    data.anchor || null,
          quote:     data.quote || '',
          body:      data.body  || '',
          addType:   data.addType || 'comment',
          createdAt: Date.now()
        };
        room.comments.push(comment);
        saveDB();
        const eventType = comment.addType === 'note' ? 'note:new' : 'comment:new';
        broadcast(roomKey, { type: eventType, [comment.addType === 'note' ? 'note' : 'comment']: comment });
        writeJSON(res, 200, { ok: true, comment });
      } catch (e) {
        writeJSON(res, 400, { error: e.message });
      }
    });
    return;
  }

  if (pathname === '/api/presence' && req.method === 'POST') {
    let body = '';
    req.on('data', c => { body += c; if (body.length > 1e5) req.destroy(); });
    req.on('end', () => {
      try {
        const data = JSON.parse(body);
        const roomKey = data.room || 'default';
        broadcast(roomKey, {
          type:  'presence:join',
          user:  data.user  || 'anonymous',
          color: data.color || hashColor(data.user || 'anonymous'),
          uid:   data.uid   || genId()
        });
        writeJSON(res, 200, { ok: true });
      } catch (_) { writeJSON(res, 400, {}); }
    });
    return;
  }

  if (pathname === '/api/comment' && req.method === 'DELETE') {
    const roomKey = parsed.query.room || 'default';
    const id = Number(parsed.query.id);
    const room = ensureRoom(roomKey);
    room.comments = room.comments.filter(c => c.id !== id);
    saveDB();
    broadcast(roomKey, { type: 'comment:delete', id });
    writeJSON(res, 200, { ok: true });
    return;
  }

  if (pathname === '/prd') {
    try {
      const html = fs.readFileSync(PRD_PATH, 'utf8');
      const slimmer = html.match(/<style[^>]*>([\s\S]*?)<\/style>/i);
      let css = slimmer ? slimmer[1] : '';
      css = scopePRDCSS(css);
      const bodyHtml = html
        .replace(/<!DOCTYPE[^>]*>[\s\S]*?<body[^>]*>/i, '')
        .replace(/<\/body>[\s\S]*$/i, '')
        .replace(/<style[^>]*>[\s\S]*?<\/style>/i, '');
      const out = `<style>${css}</style>${bodyHtml}`;
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Access-Control-Allow-Origin': '*'
      });
      res.end(out);
    } catch (e) {
      res.writeHead(500);
      res.end('PRD not found. Copy prd.html to the collab/ directory.');
    }
    return;
  }

  if (pathname === '/favicon.ico') {
    res.writeHead(204); res.end();
    return;
  }

  let filePath = path.join(PUB_DIR, pathname === '/' ? 'index.html' : pathname);
  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('not found: ' + pathname);
      return;
    }
    const ext = path.extname(filePath);
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Access-Control-Allow-Origin': '*'
    });
    res.end(data);
  });
});

function scopePRDCSS(css) {
  const SCOPE = '#remote-host';
  let result = '';
  let i = 0;

  function skipWS() {
    while (i < css.length && /\s/.test(css[i])) i++;
  }

  function skipComment() {
    if (css[i] === '/' && css[i + 1] === '*') {
      i += 2;
      while (i < css.length && !(css[i] === '*' && css[i + 1] === '/')) i++;
      if (i < css.length) i += 2;
      return true;
    }
    return false;
  }

  function skipAll() {
    while (i < css.length) {
      skipWS();
      if (!skipComment()) break;
    }
  }

  function readUntil(stopAt) {
    const start = i;
    while (i < css.length) {
      if (css[i] === stopAt) break;
      if (css[i] === '/' && css[i + 1] === '*') { skipComment(); continue; }
      i++;
    }
    return css.slice(start, i);
  }

  function scopeSelectors(selStr) {
    return selStr.split(',')
      .map(s => s.trim())
      .filter(s => s)
      .map(s => {
        if (s === ':root' || s === 'body' || s === 'html') return SCOPE;
        if (s.startsWith('body.') || s.startsWith('html.'))
          return s.replace(/^(body|html)\./, SCOPE + '.');
        if (s.startsWith('body#') || s.startsWith('html#'))
          return s.replace(/^(body|html)#/, SCOPE + '#');
        if (s === 'body *' || s === 'html *')
          return SCOPE + ' *';
        return SCOPE + ' ' + s;
      })
      .join(', ');
  }

  while (i < css.length) {
    skipAll();
    if (i >= css.length) break;

    if (css[i] === '@') {
      const atStart = i;
      if (css.slice(i).startsWith('@import')) {
        let scan = i + 8;
        let parenDepth = 0;
        let inStr = null;
        while (scan < css.length) {
          const ch = css[scan];
          if (inStr) {
            if (ch === inStr && css[scan - 1] !== '\\') inStr = null;
          } else if (ch === "'" || ch === '"') {
            inStr = ch;
          } else if (ch === '(') {
            parenDepth++;
          } else if (ch === ')') {
            parenDepth--;
          } else if (ch === ';' && parenDepth === 0) {
            result += css.slice(i, scan + 1);
            i = scan + 1;
            break;
          }
          scan++;
        }
        if (scan >= css.length) { result += css.slice(i); i = css.length; }
        continue;
      }
      if (css.slice(i).startsWith('@font-face') || css.slice(i).startsWith('@keyframes') || css.slice(i).startsWith('@charset') || css.slice(i).startsWith('@namespace')) {
        const bracePos = css.indexOf('{', i);
        if (bracePos >= 0) {
          i = bracePos + 1;
          let depth = 1;
          while (i < css.length && depth > 0) {
            if (css[i] === '{') depth++;
            if (css[i] === '}') { depth--; if (depth === 0) break; }
            i++;
          }
          result += css.slice(atStart, i + 1);
          i++;
        } else { i = css.length; }
        continue;
      }
      const rest = css.slice(i + 1);
      const braceAt = rest.indexOf('{');
      if (braceAt < 0) { i = css.length; continue; }
      const atRule = css.slice(atStart, atStart + 1 + braceAt).trim();
      i = atStart + 1 + braceAt + 1;
      let depth = 1;
      const blockStart = i;
      while (i < css.length && depth > 0) {
        if (css[i] === '{') depth++;
        if (css[i] === '}') { depth--; if (depth === 0) break; }
        i++;
      }
      const inner = css.slice(blockStart, i);
      const scopeInner = atRule.startsWith('@media') || atRule.startsWith('@supports') || atRule.startsWith('@container');
      result += atRule + '{' + (scopeInner ? scopePRDCSS(inner) : inner) + '}';
      i++;
      continue;
    }

    if (css[i] === '}') { i++; continue; }

    const selStart = i;
    readUntil('{');
    const selectors = css.slice(selStart, i).trim();
    if (css[i] === '{') {
      i++; // skip {
      let depth = 1;
      const propStart = i;
      while (i < css.length && depth > 0) {
        if (css[i] === '{') depth++;
        if (css[i] === '}') { depth--; if (depth === 0) break; }
        i++;
      }
      const props = css.slice(propStart, i);
      if (selectors) {
        result += scopeSelectors(selectors) + '{' + props + '}';
      }
      if (css[i] === '}') i++; // skip closing }
    }
  }
  return result;
}

server.listen(PORT, () => {
  const url = `http://localhost:${PORT}`;
  console.log(`\n  ┌──────────────────────────────────────────`);
  console.log(`  │  ✦ Collaborate`);
  console.log(`  │  mvp daddy initiative`);
  console.log(`  │`);
  console.log(`  │  ${url}`);
  console.log(`  │  Share this link for live collaborative review`);
  console.log(`  └──────────────────────────────────────────\n`);
});
