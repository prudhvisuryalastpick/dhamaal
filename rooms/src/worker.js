// The whole "server": one small room per code. It only passes messages between the phones in that room.
// Nothing is saved. No names, answers or calls are stored anywhere.
import { DurableObject } from 'cloudflare:workers';

const MAX_PEOPLE = 24, MAX_SIZE = 8192, PER_10S = 120, SITES = ['dhamaal.playdhamaal.workers.dev'];

export default {
  async fetch(req, env) {
    const url = new URL(req.url), m = url.pathname.match(/^\/room\/([a-z]{4,8})$/);
    if (!m || req.headers.get('Upgrade') !== 'websocket') return new Response('This address is only for the game.', { status: m ? 426 : 404 });
    // only our own page may open a room
    let from = ''; try { from = new URL(req.headers.get('Origin')).host; } catch {}
    if (from !== url.host && !SITES.includes(from)) return new Response('No.', { status: 403 });
    return env.ROOM.get(env.ROOM.idFromName(m[1])).fetch(req);
  }
};

export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    // answers "are you there?" without waking the room, so quiet rooms cost nothing
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
    this.rate = new Map();
  }
  async fetch() {
    if (this.ctx.getWebSockets().length >= MAX_PEOPLE) return new Response('Full', { status: 409 });
    const [client, server] = Object.values(new WebSocketPair()), id = crypto.randomUUID().slice(0, 12);
    this.ctx.acceptWebSocket(server, [id]);
    server.serializeAttachment({ id });
    server.send(JSON.stringify({ you: id, ask: this.others(server).length > 0 }));
    // the phones already here send their latest state to the new one
    this.tell(server, JSON.stringify({ hello: id }));
    return new Response(null, { status: 101, webSocket: client });
  }
  others(ws) { return this.ctx.getWebSockets().filter(w => w !== ws && w.readyState === 1); }
  tell(ws, text, to) {
    for (const w of this.others(ws)) {
      if (to && w.deserializeAttachment()?.id !== to) continue;
      try { w.send(text); } catch {}
    }
  }
  webSocketMessage(ws, msg) {
    if (typeof msg !== 'string' || msg.length > MAX_SIZE) return ws.close(1009, 'too big');
    const { id } = ws.deserializeAttachment(), now = Date.now(), r = this.rate.get(id);
    if (!r || now - r.t > 10000) this.rate.set(id, { t: now, n: 1 });
    else if (++r.n > PER_10S) return ws.close(1008, 'too fast');
    let m; try { m = JSON.parse(msg); } catch { return; }
    if (!m || typeof m.p !== 'object' || !m.p) return;
    this.tell(ws, JSON.stringify({ from: id, p: m.p, all: !!m.all }), typeof m.to === 'string' ? m.to : '');
  }
  webSocketClose(ws) { this.gone(ws); }
  webSocketError(ws) { this.gone(ws); }
  gone(ws) {
    const id = ws.deserializeAttachment()?.id; this.rate.delete(id);
    this.tell(ws, JSON.stringify({ bye: id }));
    try { ws.close(1000, 'bye'); } catch {}
  }
}
