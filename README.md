# Universal Cloud Tunnel Bridge

A universal, lightweight **HTTP + WebSocket reverse-tunnel server** that runs on **any cloud platform or VPS** (Railway, Render, Fly.io, Koyeb, Heroku, DigitalOcean, Docker, etc.) to securely expose any local HTTP/WebSocket service over HTTPS/WSS.

## Features
- **Works Everywhere**: Standard Node.js + `Dockerfile` (`PORT` env var) — deployable on Railway, Render, Fly.io, Koyeb, or any Linux VPS.
- **Universal**: Tunnels any local HTTP + WebSocket server (REST APIs, WebSockets, P2P nodes, etc.).
- **Zero-Trust Auth**: Requires `BRIDGE_TOKEN` (`Authorization: Bearer <token>`) with constant-time verification before a client can bind the tunnel.
- **Free-Tier Sleep Friendly**:
  - `GET /health` wakes a sleeping free-tier container (Render/Railway/Koyeb) and reports `{ ok: true, bridge_connected }`.
  - Clients can enable **Keep Awake Ping** or use a free external uptime monitor (like UptimeRobot) to keep it live 24/7.
- **Full HTTP + WebSocket Multiplexing**: Forwards HTTP methods, headers, bodies, and live bidirectional WebSocket upgrades (`Upgrade: websocket`).

---

## Step-by-Step Deploy on Render (Free Tier)

1. Push this repo to GitHub (public or private).
2. In Render Dashboard → **New +** → **Web Service** → select your repo.
3. **Language / Runtime**: `Docker` (auto-detected from `./Dockerfile`).
4. **Compute**: `$0 / month` (Free — 0.1 CPU, 512 MB RAM).
5. **Environment Variables** → click **Add Environment Variable**:
   - **Key**: `BRIDGE_TOKEN`
   - **Value**: click **Generate** (or paste a strong secret) — **copy this value** so you can paste it into your local client.
6. **Advanced** → **Health Check Path**:
   - Set to `/health`
7. Leave **Docker Build Context**, **Dockerfile Path**, and **Docker Command** blank (defaults use `./Dockerfile`) and click **Deploy web service**.
8. Once **Live**, copy your public URL (e.g. `https://your-app.onrender.com`) and `BRIDGE_TOKEN` into your local client (e.g. Zero-Channel → **Network → Tunnel Provider & Custom Cloud Bridge → Save & Connect**).

---

## Keep It Live 24/7 (Prevent Free-Tier Sleep with Uptime Monitor)

Render's free tier spins down after **15 minutes** without inbound HTTP traffic. To keep your tunnel bridge awake 24/7:

1. Create a free account on **[UptimeRobot](https://uptimerobot.com/)** (or **cron-job.org** / **Better Stack**).
2. Click **+ Add New Monitor**:
   - **Monitor Type**: `HTTP(s)`
   - **Friendly Name**: `Tunnel Bridge Keep-Alive`
   - **URL**: `https://your-app.onrender.com/health`
   - **Monitoring Interval**: `5 minutes`
3. Save the monitor. It will ping `/health` every 5 minutes (well under Render's 15-minute idle timeout), keeping your bridge warm and ready 24/7.

---

## Deploy on Railway / Fly.io / Koyeb / VPS
- **Railway / Koyeb / Fly.io**: Deploy from GitHub (`Dockerfile`), set `BRIDGE_TOKEN` in environment variables, and copy the public `https://` URL.
- **Docker / VPS**:
  ```bash
  docker build -t tunnel-bridge .
  docker run -d -p 8080:8080 -e BRIDGE_TOKEN="your-secret-token" tunnel-bridge
  ```

## Endpoints
- `GET /health` — Health & wake endpoint (`200 OK` `{ ok: true, bridge_connected }`).
- `WS /_bridge/connect` — Outbound tunnel control & multiplexed stream endpoint (requires `Authorization: Bearer <BRIDGE_TOKEN>`).
- `ANY /*` — Forwarded to the connected local server.
