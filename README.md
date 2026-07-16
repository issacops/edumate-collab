# Collaborate — live document review platform

MVP daddy initiative.

## Run locally

```bash
node server.js
# → http://localhost:8080
```

## Share publicly (no install, uses SSH)

```bash
ssh -R 80:localhost:8080 nokey@localhost.run
```

Leave that terminal window open. You'll get a `https://*.lhr.life` URL.

## Deploy to Railway (permanent, persistent storage)

### Step 1 — Push to GitHub

```bash
# From the collab/ directory:
git init
git add .
git commit -m "collaborate review platform"
gh repo create edumate-collab --public --push --source=.
# Or manually create a repo on github.com, then:
#   git remote add origin https://github.com/YOUR_USER/edumate-collab.git
#   git branch -M main && git push -u origin main
```

### Step 2 — Deploy on Railway

1. Go to https://railway.com → **New Project** → **Deploy from GitHub repo**
2. Select your repo (`edumate-collab`)
3. Railway auto-detects Node.js and runs `npm start` — no config files needed

### Step 3 — Add persistent volume (so comments survive restarts)

1. In your Railway project dashboard, click the deployed service
2. Go to the **Storage** tab
3. Click **Add Volume**
4. Set **Mount Path** to exactly: `/data`
5. Click **Add Volume**
6. Railway will redeploy automatically

The volume stores `comments.json` at `/data` and survives every restart/redeploy.

### Step 4 — Verify

- Open your `*.railway.app` URL
- Post a comment
- Go to Railway dashboard → Deployments → click **Redeploy**
- After restart, refresh the page — your comment should still be there

## Environment variables

| Variable | Default | Description |
|---|---|---|
| `PORT` | `8080` | HTTP server port (Railway sets this automatically) |
| `DATA_DIR` | `./data` | Path for persistent storage. Railway volume mounts here. |

## Architecture

| Route | Description |
|---|---|
| `/` | Viewer shell + PRD document |
| `/events?room=default` | SSE — real-time comment/presence stream |
| `/api/comment` | POST to create, DELETE to remove |
| `/api/comments?room=default` | GET all comments |
| `/api/presence` | POST identity + color for others |
| `/prd` | Raw PRD HTML (embedded in viewer) |
| `/health` | Health check |

## Files

```
collab/
├── server.js          — Node HTTP server (zero deps)
├── package.json       — Railway start script
├── prd.html           — The PRD document
├── README.md
└── public/
    ├── index.html     — Collaborate UI shell
    └── collab-client.js — Client-side collab logic
```
