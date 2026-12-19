import { DurableObject } from "cloudflare:workers";

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/ws") {
      if (request.headers.get("Upgrade") !== "websocket") {
        return new Response("需要 WebSocket", { status: 426 });
      }
      const room = url.searchParams.get("room") ?? "";
      if (!/^\d{2}$/.test(room)) {
        return new Response("房间号必须是两位数字 00-99", { status: 400 });
      }
      // 每个两位数对应一个独立的 Durable Object
      return env.ROOM.get(env.ROOM.idFromName(room)).fetch(request);
    }
    return new Response("ok");
  },
};

export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    // 心跳：客户端发 "ping"，自动回 "pong"，不唤醒对象
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  fetch(request) {
    const [client, server] = Object.values(new WebSocketPair());

    // 房间已满：接受连接后立刻用 4001 关闭，前端据此提示
    if (this.ctx.getWebSockets().length >= 2) {
      server.accept();
      server.close(4001, "room full");
      return new Response(null, { status: 101, webSocket: client });
    }

    this.ctx.acceptWebSocket(server);
    this.broadcastPresence();
    return new Response(null, { status: 101, webSocket: client });
  }

  broadcastPresence(except) {
    const alive = this.ctx.getWebSockets().filter((s) => s !== except);
    const msg = JSON.stringify({ type: "presence", count: alive.length });
    for (const s of alive) {
      try { s.send(msg); } catch {}
    }
  }

  webSocketMessage(ws, message) {
    if (typeof message !== "string") return;
    const text = message.slice(0, 1000);
    if (!text.trim()) return;
    const out = JSON.stringify({ type: "msg", text });
    for (const s of this.ctx.getWebSockets()) {
      if (s !== ws) {
        try { s.send(out); } catch {}
      }
    }
  }

  webSocketClose(ws) {
    try { ws.close(1000); } catch {}
    this.broadcastPresence(ws);
  }

  webSocketError(ws) {
    try { ws.close(1011); } catch {}
    this.broadcastPresence(ws);
  }
}
