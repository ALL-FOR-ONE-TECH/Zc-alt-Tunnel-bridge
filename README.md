# Universal Cloud Tunnel Bridge

A universal, lightweight **HTTP + WebSocket reverse-tunnel server** that runs on **any cloud platform or VPS** (Railway, Render, Fly.io, Koyeb, Heroku, DigitalOcean, Docker, etc.) to securely expose any local HTTP/WebSocket service over HTTPS/WSS.

## Features
- **Works Everywhere**: Standard Node.js + `Dockerfile` (`PORT` env var) — deployable on Railway, Render, Fly.io, Koyeb, or any Linux VPS.
- **Universal**: Tunnels any local HTTP + WebSocket server (REST APIs, WebSockets, P2P nodes, etc.).
- **Zero-Trust Auth**: Requires `BRIDGE_TOKEN` (`Authorization: Bearer <token>`) with constant-time verification before a client can bind the tunnel.
- **Free-Tier Sleep Friendly**:
  - `GET /health` wakes a sleeping free-tier container (Railway/Render/Koyeb) and reports `{ ok: true, bridge_connected }`.
  - Clients can enable an optional keep-alive ping or automatically reconnect on wake.
- **Full HTTP + WebSocket Multiplexing**: Forwards HTTP methods, headers, bodies, and live bidirectional WebSocket upgrades (`Upgrade: websocket`).

## Deploy to Any Host (Railway / Render / Fly.io / Koyeb / VPS)
1. Push this repo to GitHub (public or private).
2. Deploy from GitHub (or `docker build` / `npm start`) on your chosen host.
3. Set Environment Variable on the host:
   - `BRIDGE_TOKEN` = `<your-strong-random-secret>`
4. Copy your public HTTPS URL (e.g. `https://your-app.up.railway.app`, `https://your-app.onrender.com`, or `https://tunnel.yourdomain.com`) and `BRIDGE_TOKEN` into your local client.

## Endpoints
- `GET /health` — Health & wake endpoint.
- `WS /_bridge/connect` — Outbound tunnel control & multiplexed stream endpoint (requires `Authorization: Bearer <BRIDGE_TOKEN>`).
- `ANY /*` — Forwarded to the connected local server.
