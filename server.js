const http = require("http");
const crypto = require("crypto");
const { WebSocketServer } = require("ws");

const PORT = parseInt(process.env.PORT || "8080", 10);
const BRIDGE_TOKEN = (process.env.BRIDGE_TOKEN || "").trim();
const MAX_BODY_BYTES = 25 * 1024 * 1024; // 25 MiB
const MAX_WS_PAYLOAD_BYTES = 2 * 1024 * 1024; // 2 MiB
const MAX_ACTIVE_WS = 256;
const REQUEST_TIMEOUT_MS = 30000;

if (!BRIDGE_TOKEN) {
  console.warn("[railway-tunnel-bridge] WARNING: BRIDGE_TOKEN is not set! Set BRIDGE_TOKEN in Railway env vars.");
}

let activeBridge = null;
const pendingHttp = new Map(); // id -> { res, timer }
const activeWs = new Map();    // streamId -> WebSocket (external client)

function safeTokenEqual(a, b) {
  if (!a || !b) return false;
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function sendBridge(obj) {
  if (activeBridge && activeBridge.readyState === 1) {
    activeBridge.send(JSON.stringify(obj));
    return true;
  }
  return false;
}

const server = http.createServer((req, res) => {
  if (req.url === "/health" && req.method === "GET") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        ok: true,
        bridge_connected: Boolean(activeBridge && activeBridge.readyState === 1),
        uptime_sec: Math.floor(process.uptime()),
      })
    );
    return;
  }

  if (!activeBridge || activeBridge.readyState !== 1) {
    res.writeHead(503, {
      "Content-Type": "application/json",
      "Retry-After": "2",
    });
    res.end(
      JSON.stringify({
        error: "Tunnel bridge offline (waiting for local node connection)",
      })
    );
    return;
  }

  const chunks = [];
  let total = 0;
  let aborted = false;

  req.on("data", (chunk) => {
    total += chunk.length;
    if (total > MAX_BODY_BYTES) {
      aborted = true;
      res.writeHead(413, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Payload too large" }));
      req.destroy();
      return;
    }
    chunks.push(chunk);
  });

  req.on("end", () => {
    if (aborted) return;
    const id = crypto.randomUUID();
    const bodyBuf = Buffer.concat(chunks);

    const headers = {};
    for (const [k, v] of Object.entries(req.headers)) {
      const kl = k.toLowerCase();
      if (
        kl === "host" ||
        kl === "connection" ||
        kl === "content-length" ||
        kl === "x-zc-bridge-secret" ||
        kl === "x-forwarded-for" ||
        kl === "x-real-ip"
      ) {
        continue;
      }
      if (typeof v === "string") headers[k] = v;
      else if (Array.isArray(v)) headers[k] = v.join(", ");
    }
    const clientIp = req.socket && req.socket.remoteAddress ? req.socket.remoteAddress : "";
    if (clientIp) {
      headers["x-forwarded-for"] = clientIp;
    }

    const timer = setTimeout(() => {
      const entry = pendingHttp.get(id);
      if (entry) {
        pendingHttp.delete(id);
        if (!entry.res.headersSent) {
          entry.res.writeHead(504, { "Content-Type": "application/json" });
          entry.res.end(JSON.stringify({ error: "Bridge request timeout" }));
        }
      }
    }, REQUEST_TIMEOUT_MS);

    pendingHttp.set(id, { res, timer });

    const sent = sendBridge({
      type: "http_req",
      id,
      method: req.method || "GET",
      path: req.url || "/",
      headers,
      body_b64: bodyBuf.toString("base64"),
    });

    if (!sent) {
      clearTimeout(timer);
      pendingHttp.delete(id);
      res.writeHead(503, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Bridge disconnected" }));
    }
  });
});

const wssControl = new WebSocketServer({ noServer: true });
const wssProxy = new WebSocketServer({ noServer: true, maxPayload: MAX_WS_PAYLOAD_BYTES });

server.on("upgrade", (req, socket, head) => {
  const urlPath = (req.url || "").split("?")[0];

  if (urlPath === "/_bridge/connect") {
    const auth = req.headers["authorization"] || "";
    const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
    if (!BRIDGE_TOKEN || !safeTokenEqual(token, BRIDGE_TOKEN)) {
      socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
      socket.destroy();
      return;
    }
    wssControl.handleUpgrade(req, socket, head, (ws) => {
      if (activeBridge && activeBridge.readyState === 1) {
        try {
          activeBridge.close(4000, "Replaced by new bridge connection");
        } catch (_) {}
      }
      activeBridge = ws;
      console.log("[railway-tunnel-bridge] Local node connected to bridge.");

      ws.on("message", (raw) => {
        let msg;
        try {
          msg = JSON.parse(raw.toString("utf8"));
        } catch (_) {
          return;
        }
        if (msg.type === "ping") {
          sendBridge({ type: "pong", ts: Date.now() });
          return;
        }
        if (msg.type === "http_res") {
          const entry = pendingHttp.get(msg.id);
          if (!entry) return;
          clearTimeout(entry.timer);
          pendingHttp.delete(msg.id);
          const outHeaders = {};
          if (msg.headers && typeof msg.headers === "object") {
            for (const [k, v] of Object.entries(msg.headers)) {
              const kl = k.toLowerCase();
              if (kl === "transfer-encoding" || kl === "connection" || kl === "content-length") continue;
              outHeaders[k] = String(v);
            }
          }
          const body = msg.body_b64 ? Buffer.from(msg.body_b64, "base64") : Buffer.alloc(0);
          entry.res.writeHead(msg.status || 200, outHeaders);
          entry.res.end(body);
          return;
        }
        if (msg.type === "ws_frame") {
          const extWs = activeWs.get(msg.stream_id);
          if (extWs && extWs.readyState === 1) {
            const data = msg.is_binary
              ? Buffer.from(msg.data_b64 || "", "base64")
              : Buffer.from(msg.data_b64 || "", "base64").toString("utf8");
            extWs.send(data);
          }
          return;
        }
        if (msg.type === "ws_close") {
          const extWs = activeWs.get(msg.stream_id);
          if (extWs) {
            activeWs.delete(msg.stream_id);
            try {
              extWs.close();
            } catch (_) {}
          }
        }
      });

      ws.on("close", () => {
        if (activeBridge === ws) {
          activeBridge = null;
          for (const [id, entry] of pendingHttp.entries()) {
            clearTimeout(entry.timer);
            if (!entry.res.headersSent) {
              entry.res.writeHead(503, { "Content-Type": "application/json" });
              entry.res.end(JSON.stringify({ error: "Bridge closed" }));
            }
            pendingHttp.delete(id);
          }
          for (const [sid, extWs] of activeWs.entries()) {
            try {
              extWs.close();
            } catch (_) {}
            activeWs.delete(sid);
          }
          console.log("[railway-tunnel-bridge] Local node disconnected.");
        }
      });
    });
    return;
  }

  // External peer WebSocket upgrade -> forward over active bridge
  if (!activeBridge || activeBridge.readyState !== 1) {
    socket.write("HTTP/1.1 503 Service Unavailable\r\n\r\n");
    socket.destroy();
    return;
  }

  if (activeWs.size >= MAX_ACTIVE_WS) {
    socket.write("HTTP/1.1 503 Service Unavailable\r\n\r\n");
    socket.destroy();
    return;
  }

  wssProxy.handleUpgrade(req, socket, head, (extWs) => {
    const streamId = crypto.randomUUID();
    activeWs.set(streamId, extWs);

    sendBridge({
      type: "ws_open",
      stream_id: streamId,
      path: req.url || "/",
    });

    extWs.on("message", (data, isBinary) => {
      const buf = Buffer.isBuffer(data) ? data : Buffer.from(data);
      sendBridge({
        type: "ws_frame",
        stream_id: streamId,
        is_binary: Boolean(isBinary),
        data_b64: buf.toString("base64"),
      });
    });

    extWs.on("close", () => {
      activeWs.delete(streamId);
      sendBridge({ type: "ws_close", stream_id: streamId });
    });
  });
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`[railway-tunnel-bridge] Listening on 0.0.0.0:${PORT}`);
});
