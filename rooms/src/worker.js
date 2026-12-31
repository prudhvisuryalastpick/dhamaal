// The whole "server": one small room per code. It only passes messages between the phones in that room.
// Private rooms: nothing is saved. Public games (all players tapped Allow): the names are on the list while they play,
// and a report keeps the game and player names. Questions, answers and calls are never saved.
import { DurableObject } from 'cloudflare:workers';

const MAX_PEOPLE = 24, MAX_SIZE = 8192, PER_10S = 120, SITES = ['dhamaal.playdhamaal.workers.dev'];
// watching: a game is public only while every player in it allows it
const MAX_WATCH = 20, MAX_SHOW = 60000, OLD = 150000, REPORTS_KEY = 'c1fc29a4d16cf26ceb2bc60d6fc4b23ace04b0a1b733c31c4696440ab102c5d9';
const BAD = /fuck|bitch|nigg|\bcunt|\bslut|whore|porn|\brape|bhosd|madar|behen?chod|\bchut|\brandi\b|gaandu|\bgandu|lanja|\bdengu|\bmodda|\bpuku|punda|thevidi|\bmyre|\bkunna\b|\bsule\b/i;
const tidy = x => { const n = String(x ?? '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 16); return !n || BAD.test(n) ? 'Guest' : n; };

export default {
  async fetch(req, env) {
    const url = new URL(req.url), m = url.pathname.match(/^\/room\/([a-z]{4,8})$/), sh = url.pathname.match(/^\/(show|watch)\/([a-z0-9]{12,20})$/);
    const hall = () => env.ROOM.get(env.ROOM.idFromName('hall'));
    if (url.pathname === '/shows') return Response.json(url.searchParams.get('v') === '2' ? await hall().list2() : (await hall().list2()).l.slice(0, 30), { headers: { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' } });
    if (url.pathname === '/reports') {
      const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(url.searchParams.get('k') || ''));
      if ([...new Uint8Array(d)].map(b => b.toString(16).padStart(2, '0')).join('') !== REPORTS_KEY) return new Response('No.', { status: 403 });
      const L = await hall().reports();
      return new Response('Dhamaal reports, newest first\n\n' + (L.map(x => new Date(x.t + 19800000).toISOString().slice(0, 16).replace('T', ' ') + ' | ' + x.g + ' | players: ' + x.n.join(', ')).join('\n') || 'No reports.'), { headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });
    }
    if (sh && req.headers.get('Upgrade') === 'websocket') {
      let o = ''; try { o = new URL(req.headers.get('Origin')).host; } catch {}
      if (o !== url.host && !SITES.includes(o)) return new Response('No.', { status: 403 });
      return env.ROOM.get(env.ROOM.idFromName('show:' + sh[2])).fetch(req);
    }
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
  async fetch(req) {
    const url = new URL(req.url), sh = url.pathname.match(/^\/(show|watch)\/(\w+)$/);
    if (sh) return this.joinShow(sh[1], sh[2], url.searchParams);
    if (this.ctx.getWebSockets().length >= MAX_PEOPLE) return new Response('Full', { status: 409 });
    const [client, server] = Object.values(new WebSocketPair()), id = crypto.randomUUID().slice(0, 12);
    this.ctx.acceptWebSocket(server, [id]);
    server.serializeAttachment({ id });
    server.send(JSON.stringify({ you: id, ask: this.others(server).length > 0 }));
    // the phones already here send their latest state to the new one
    this.tell(server, JSON.stringify({ hello: id }));
    this.ctx.waitUntil(this.count());
    return new Response(null, { status: 101, webSocket: client });
  }
  async count(but) {
    const n = this.ctx.getWebSockets().filter(w => w !== but && w.readyState === 1 && !w.deserializeAttachment()?.k).length;
    try { await this.hall().cnt(this.ctx.id.toString().slice(0, 20), n); } catch {}
  }
  others(ws) { return this.ctx.getWebSockets().filter(w => w !== ws && w.readyState === 1); }
  tell(ws, text, to) {
    for (const w of this.others(ws)) {
      if (to && w.deserializeAttachment()?.id !== to) continue;
      try { w.send(text); } catch {}
    }
  }
  webSocketMessage(ws, msg) {
    if (ws.deserializeAttachment()?.k) return this.showMessage(ws, msg);
    if (typeof msg !== 'string' || msg.length > MAX_SIZE) return ws.close(1009, 'too big');
    const { id } = ws.deserializeAttachment(), now = Date.now(), r = this.rate.get(id);
    if (!r || now - r.t > 10000) this.rate.set(id, { t: now, n: 1 });
    else if (++r.n > PER_10S) return ws.close(1008, 'too fast');
    let m; try { m = JSON.parse(msg); } catch { return; }
    if (!m || typeof m.p !== 'object' || !m.p) return;
    this.tell(ws, JSON.stringify({ from: id, p: m.p, all: !!m.all }), typeof m.to === 'string' ? m.to : '');
  }
  webSocketClose(ws) { return this.gone(ws); }
  webSocketError(ws) { return this.gone(ws); }
  gone(ws) {
    const at = ws.deserializeAttachment(), id = at?.id; this.rate.delete(id);
    if (at?.k) { try { ws.close(1000, 'bye'); } catch {} return this.showGone(ws, at); }
    this.tell(ws, JSON.stringify({ bye: id }));
    try { ws.close(1000, 'bye'); } catch {}
    return this.count(ws);
  }

  // ---- one public game: the host's phone sends what the screen needs, watchers can only send a reaction ----
  hall() { return this.env.ROOM.get(this.env.ROOM.idFromName('hall')); }
  who(k) { return this.ctx.getWebSockets().filter(w => w.readyState === 1 && w.deserializeAttachment()?.k === k); }
  async joinShow(kind, sid, q) {
    const id = crypto.randomUUID().slice(0, 8), key = (q.get(kind === 'show' ? 'k' : 'w') || '').slice(0, 40);
    if (!/^\w{8,40}$/.test(key)) return new Response('No.', { status: 400 });
    if (kind === 'show') {
      const own = await this.ctx.storage.get('own');
      if (own && own !== key) return new Response('No.', { status: 403 });
      if (!own) await this.ctx.storage.put('own', key);
      await this.ctx.storage.deleteAlarm();
      for (const w of this.who('h')) try { w.close(1000, 'new'); } catch {}
    } else {
      if (!this.who('h').length) return new Response('Over', { status: 404 });
      if (await this.ctx.storage.get('ban:' + key)) return new Response('Removed', { status: 403 });
      for (const w of this.who('w')) if (w.deserializeAttachment().w === key) try { w.close(1000, 'new'); } catch {}
      if (this.who('w').length >= MAX_WATCH) return new Response('Full', { status: 409 });
    }
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment(kind === 'show' ? { k: 'h', id, sid } : { k: 'w', id, sid, w: key, n: tidy(q.get('n')) });
    this.list1();
    return new Response(null, { status: 101, webSocket: client });
  }
  // the host always knows who is watching
  list1() { const L = this.who('w').map(w => { const a = w.deserializeAttachment(); return [a.id, a.n]; }); for (const h of this.who('h')) try { h.send(JSON.stringify({ w: L })); } catch {} }
  async showMessage(ws, msg) {
    const a = ws.deserializeAttachment(), now = Date.now(), r = this.rate.get(a.id), max = a.k === 'h' ? 150 : 25;
    if (typeof msg !== 'string' || msg.length > (a.k === 'h' ? MAX_SHOW : 200)) return ws.close(1009, 'too big');
    if (!r || now - r.t > 10000) this.rate.set(a.id, { t: now, n: 1 }); else if (++r.n > max) return ws.close(1008, 'too fast');
    let m; try { m = JSON.parse(msg); } catch { return; }
    if (!m || typeof m !== 'object') return;
    if (a.k === 'w') {
      if (typeof m.x === 'string' && /^[a-z0-9]{1,8}$/.test(m.x)) for (const h of this.who('h')) try { h.send(JSON.stringify({ x: m.x, n: a.n })); } catch {}
      if (m.rep) { if (await this.hall().report(a.sid, a.w)) { for (const h of this.who('h')) try { h.send('{"stop":1}'); } catch {} await this.finish(a.sid); } }
      return;
    }
    if (m.i) { a.i = { g: String(m.i.g).slice(0, 10), n: (Array.isArray(m.i.n) ? m.i.n : []).slice(0, 20).map(tidy) }; ws.serializeAttachment(a); }
    if ((m.i || m.b) && a.i) await this.hall().put(a.sid, { ...a.i, c: this.who('w').length });
    if (m.s) { const t = JSON.stringify({ s: m.s }); for (const w of this.who('w')) try { w.send(t); } catch {} }
    if (typeof m.kick === 'string') for (const w of this.who('w')) { const b = w.deserializeAttachment(); if (b.id === m.kick) { await this.ctx.storage.put('ban:' + b.w, 1); try { w.send('{"out":1}'); w.close(1000, 'removed'); } catch {} } }
    if (m.kick) this.list1();
    if (m.end) await this.finish(a.sid);
  }
  async showGone(ws, a) {
    if (a.k === 'w') return this.list1();
    // a phone can lose its network for a moment, so wait a little
    if (!this.who('h').length && await this.ctx.storage.get('own')) { await this.ctx.storage.put('sid', a.sid); await this.ctx.storage.setAlarm(Date.now() + 15000); }
  }
  async alarm() { const sid = await this.ctx.storage.get('sid'); if (this.who('h').length) return; if (sid) await this.finish(sid); else await this.ctx.storage.deleteAll(); }
  async finish(sid) {
    for (const w of this.who('w')) try { w.send('{"end":1}'); w.close(1000, 'over'); } catch {}
    // removed people stay removed if the same room opens again; everything is deleted after 6 hours
    await this.hall().drop(sid); await this.ctx.storage.put('sid', ''); await this.ctx.storage.setAlarm(Date.now() + 21600000);
  }
  // ---- the list of public games ----
  // up to 100 games in the list (most watched first), and the real totals. The answer is kept for 5 seconds.
  async list2() {
    const now = Date.now(); if (this.lc && now - this.lc.t < 5000) return this.lc.v;
    const L = []; let people = 0;
    for (const [k, x] of await this.ctx.storage.list({ prefix: 'S:' })) if (now - x.t > OLD) await this.ctx.storage.delete(k); else L.push({ s: k.slice(2), g: x.g, n: x.n, c: x.c, t: x.t });
    for (const [k, x] of await this.ctx.storage.list({ prefix: 'N:' })) if (now - x.t > 10800000) await this.ctx.storage.delete(k); else people += x.n;
    const v = { l: L.sort((a, b) => b.c - a.c || b.t - a.t).slice(0, 100).map(({ t, ...x }) => x), games: L.length, people };
    this.lc = { t: now, v }; return v;
  }
  // only a number for each room, never the code or the names
  async cnt(id, n) { if (n > 1) await this.ctx.storage.put('N:' + id, { n, t: Date.now() }); else await this.ctx.storage.delete('N:' + id); }
  async put(sid, x) { await this.ctx.storage.put('S:' + sid, { ...x, t: Date.now() }); }
  async drop(sid) { await this.ctx.storage.delete('S:' + sid); const v = [...(await this.ctx.storage.list({ prefix: 'V:' + sid + ':' })).keys()]; if (v.length) await this.ctx.storage.delete(v); }
  // three different people report a game: it closes by itself
  async report(sid, w) {
    const x = await this.ctx.storage.get('S:' + sid), v = 'V:' + sid + ':' + w; if (!x || await this.ctx.storage.get(v)) return false;
    await this.ctx.storage.put(v, 1); await this.ctx.storage.put('R:' + String(Date.now()).padStart(15, '0') + w.slice(0, 4), { t: Date.now(), g: x.g, n: x.n });
    const all = [...(await this.ctx.storage.list({ prefix: 'R:' })).keys()]; if (all.length > 300) await this.ctx.storage.delete(all.slice(0, 100));
    return (await this.ctx.storage.list({ prefix: 'V:' + sid + ':' })).size >= 3;
  }
  async reports() { return [...(await this.ctx.storage.list({ prefix: 'R:' })).values()].reverse(); }
}
