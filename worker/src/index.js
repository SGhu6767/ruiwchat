import { DurableObject } from "cloudflare:workers";

const ROOM_RE = /^\d{2}$/;
const MAX_PEOPLE = 2;
const MAX_TEXT = 1000;
const HB_PING = "__hb__";
const HB_PONG = "__ok__";

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/ws") {
      if (request.headers.get("Upgrade") !== "websocket") {
        return new Response("需要 WebSocket", { status: 426 });
      }
      const room = url.searchParams.get("room") ?? "";
      if (!ROOM_RE.test(room)) {
        return new Response("房间号必须是两位数字 00-99", { status: 400 });
      }
      return env.ROOM.get(env.ROOM.idFromName(room)).fetch(request);
    }

    if (url.pathname === "/health") {
      return Response.json({ ok: true, at: new Date().toISOString() });
    }

    // 页面本体（public 目录）
    return env.ASSETS.fetch(request);
  },
};

export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    // 心跳由平台自动应答，不唤醒 Durable Object
    ctx.setWebSocketAutoResponse(
      new WebSocketRequestResponsePair(HB_PING, HB_PONG)
    );
  }

  async fetch(request) {
    const [client, server] = Object.values(new WebSocketPair());

    if (this.ctx.getWebSockets().length >= MAX_PEOPLE) {
      // 刷新 / 切网时旧连接可能还没被回收，等一小会儿再判定，避免自己挡自己
      await new Promise((r) => setTimeout(r, 1200));
      if (this.ctx.getWebSockets().length >= MAX_PEOPLE) {
        // 握手刚完成时立刻 close 会丢帧，客户端收不到关闭事件。
        // 所以先握手、先发一条 full 通知，让客户端自己关；1s 后仍未关再强制关闭。
        this.ctx.acceptWebSocket(server);
        try {
          server.send(JSON.stringify({ type: "full", max: MAX_PEOPLE }));
        } catch {}
        setTimeout(() => {
          try {
            server.close(4001, "room full");
          } catch {}
        }, 1000);
        return new Response(null, { status: 101, webSocket: client });
      }
    }

    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ t: 0, n: 0 });
    this.broadcastPresence();
    return new Response(null, { status: 101, webSocket: client });
  }

  broadcastPresence(except) {
    const list = this.ctx
      .getWebSockets()
      .filter((s) => s !== except && s.readyState === WebSocket.OPEN);
    if (!list.length) return;
    const msg = JSON.stringify({ type: "presence", count: list.length });
    for (const s of list) {
      try {
        s.send(msg);
      } catch {}
    }
  }

  webSocketMessage(ws, message) {
    if (typeof message !== "string") return;

    // 限速：每连接每秒最多 5 条
    const now = Date.now();
    const st = ws.deserializeAttachment() || { t: 0, n: 0 };
    if (now - st.t > 1000) {
      st.t = now;
      st.n = 1;
    } else if (++st.n > 5) {
      ws.serializeAttachment(st);
      ws.close(4008, "too fast");
      return;
    }
    ws.serializeAttachment(st);

    const text = message.slice(0, MAX_TEXT);
    if (!text.trim()) return;

    const out = JSON.stringify({ type: "msg", text, at: now });
    for (const s of this.ctx.getWebSockets()) {
      if (s !== ws) {
        try {
          s.send(out);
        } catch {}
      }
    }
  }

  webSocketClose(ws, code) {
    try {
      ws.close(code === 1006 ? 1000 : code, "closing");
    } catch {}
    this.broadcastPresence(ws);
  }

  webSocketError(ws) {
    try {
      ws.close(1011, "error");
    } catch {}
    this.broadcastPresence(ws);
  }
}
