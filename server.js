import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { Game, DURATIONS } from './game.js';
import { openTunnel } from './tunnel.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;
const HOSTED = Boolean(process.env.NO_TUNNEL || process.env.RENDER || process.env.PUBLIC_URL);

// Адрес, который попадает в QR-код. На хостинге страница берёт свой собственный.
let publicUrl = (process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || '').replace(/\/+$/, '');
let tunnelState = HOSTED ? 'off' : 'starting'; // off | starting | ready | failed

/* ---------- статика ---------- */

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.webp': 'image/webp', '.woff2': 'font/woff2', '.woff': 'font/woff',
};
const MOUNTS = [
  ['/lib/qr/', 'node_modules/qrcode-generator/dist/'],
  ['/lib/russo/', 'node_modules/@fontsource/russo-one/'],
  ['/lib/rubik/', 'node_modules/@fontsource/rubik/'],
  ['/', 'public/'],
];
const PAGES = { '/': '/screen.html', '/play': '/play.html' };

const server = http.createServer((req, res) => {
  let url;
  try { url = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { res.writeHead(400).end(); return; }
  if (url === '/health') { res.writeHead(200, { 'content-type': 'text/plain' }).end('or-ralli'); return; }
  url = PAGES[url] || url;
  const [prefix, dir] = MOUNTS.find(([p]) => url.startsWith(p));
  const base = path.join(ROOT, dir);
  const file = path.join(base, url.slice(prefix.length));
  if (!file.startsWith(base)) { res.writeHead(403).end(); return; }
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('Не найдено'); return; }
    res.writeHead(200, {
      'content-type': MIME[path.extname(file)] || 'application/octet-stream',
      'content-length': st.size,
      'cache-control': prefix === '/' && !file.endsWith('.webp') ? 'no-cache' : 'public, max-age=86400',
      'x-robots-tag': 'noindex, nofollow, noimageindex', // фото людей не для поисковиков
      'permissions-policy': 'microphone=(self)',
    });
    if (req.method === 'HEAD') res.end();
    else fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
  });
});

/* ---------- комнаты ---------- */

const rooms = new Map();
const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ'; // без I, L, O: их путают с цифрами

function createRoom(code, key) {
  // Экран помнит свой код: после перезапуска сервера комната оживает с тем же QR-кодом.
  if (typeof code !== 'string' || !/^[A-HJKMNP-Z]{4}$/.test(code) || typeof key !== 'string' || key.length < 30 || key.length > 40 || rooms.has(code)) {
    do code = Array.from({ length: 4 }, () => LETTERS[crypto.randomInt(LETTERS.length)]).join('');
    while (rooms.has(code));
    key = crypto.randomUUID();
  }
  const room = { code, key, game: new Game(), screens: new Set(), phones: new Map(), cleared: new Set(), idleAt: Date.now(), dirty: true };
  rooms.set(code, room);
  return room;
}

const send = (ws, msg) => { if (ws.readyState === 1) ws.send(JSON.stringify(msg)); };
const netInfo = () => ({ t: 'net', url: publicUrl, tunnel: tunnelState });

/* ---------- сокеты ---------- */

const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 1024, perMessageDeflate: false });

wss.on('connection', (ws) => {
  ws.alive = true;
  ws.on('pong', () => { ws.alive = true; });
  ws.on('error', () => {});
  ws.on('message', (raw) => {
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    if (!m || typeof m !== 'object') return;
    if (m.t === 'host') return onHost(ws, m);
    if (m.t === 'join') return onJoin(ws, m);
    if (ws.role === 'screen') onScreen(ws.room, m);
    else if (ws.role === 'phone') onPhone(ws, m);
  });
  ws.on('close', () => onClose(ws));
});

function onHost(ws, m) {
  if (ws.role) return;
  const old = rooms.get(m.code);
  const room = old && old.key === m.key ? old : createRoom(m.code, m.key);
  Object.assign(ws, { role: 'screen', room });
  room.screens.add(ws);
  send(ws, { t: 'room', code: room.code, key: room.key });
  send(ws, netInfo());
  send(ws, room.game.roster());
  send(ws, room.game.frame());
  if (room.game.phase === 'results') send(ws, room.game.results());
}

function onJoin(ws, m) {
  if (ws.role) return;
  const room = rooms.get(String(m.code || '').toUpperCase());
  if (!room) return send(ws, { t: 'error', code: 'no-room' });
  const id = typeof m.id === 'string' && /^[\da-f]{16,40}$/.test(m.id) ? m.id : crypto.randomBytes(12).toString('hex');
  const g = room.game;
  if (g.banned.has(id)) return send(ws, { t: 'error', code: 'kicked' });
  // После «Сбросить всех» спящий телефон не должен вернуться сам: только если гость снова нажмёт кнопку входа.
  if (room.cleared.has(id)) {
    if (m.ready) return send(ws, { t: 'error', code: 'reset' });
    room.cleared.delete(id);
  }
  const p = g.players.get(id) || g.add(id, m.name, { head: m.head });
  if (!p) return send(ws, { t: 'error', code: 'full' });
  p.online = true;
  p.ready = Boolean(m.ready);

  const prev = room.phones.get(id);
  Object.assign(ws, { role: 'phone', room, id });
  room.phones.set(id, ws);
  if (prev && prev !== ws) prev.close(4000, 'replaced');
  send(ws, { t: 'joined', id, num: p.num, name: p.name, color: p.color, pr: p.pr });
  tellPhone(room, p);
  room.dirty = true;
}

function onScreen(room, m) {
  const g = room.game;
  if (m.t === 'start') g.start();
  else if (m.t === 'lobby') g.toLobby();
  else if (m.t === 'clear' && (g.phase === 'lobby' || g.phase === 'results')) clearRoom(room);
  else if (g.phase !== 'lobby') return;
  else if (m.t === 'duration' && DURATIONS.includes(m.v)) g.duration = m.v;
  else if (m.t === 'bots') for (let i = 0; i < Math.min(50, m.v | 0); i++) g.add(`bot-${crypto.randomUUID()}`, BOTS[crypto.randomInt(BOTS.length)], { bot: true });
  else if (m.t === 'nobots') { for (const p of [...g.players.values()]) if (p.bot) g.remove(p.id); }
  else if (m.t === 'kick' && typeof m.id === 'string') {
    g.remove(m.id);
    const phone = room.phones.get(m.id);
    if (phone) { g.banned.add(m.id); send(phone, { t: 'error', code: 'kicked' }); phone.close(4001, 'kicked'); }
  }
  room.dirty = true;
}

function clearRoom(room) {
  const g = room.game;
  for (const p of [...g.players.values()]) { if (!p.bot) room.cleared.add(p.id); g.remove(p.id); }
  for (const phone of [...room.phones.values()]) { send(phone, { t: 'error', code: 'reset' }); phone.close(4002, 'reset'); }
  room.phones.clear();
  g.toLobby();
}

function onPhone(ws, m) {
  const g = ws.room.game;
  if (m.t === 'lvl') g.setLevel(ws.id, m.v, Date.now());
  else if (m.t === 'ready') {
    const p = g.players.get(ws.id);
    if (p) { p.ready = Boolean(m.v); ws.room.dirty = true; }
  }
}

function onClose(ws) {
  const { room } = ws;
  if (!room) return;
  room.screens.delete(ws);
  if (ws.role === 'phone' && room.phones.get(ws.id) === ws) {
    room.phones.delete(ws.id);
    const p = room.game.players.get(ws.id);
    if (p) { p.online = false; p.level = 0; p.offAt = Date.now(); }
    room.dirty = true;
  }
  room.idleAt = Date.now();
}

const BOTS = ['Саша', 'Марина', 'Игорь', 'Лена', 'Дима', 'Ольга', 'Тимур', 'Настя', 'Горлопан', 'Сирена', 'Мегафон', 'Будильник', 'Гудок', 'Склад', 'Дизайнеры', 'Юристы'];

/* ---------- игровой цикл ---------- */

const toScreens = (room, msg) => {
  if (!room.screens.size) return;
  const text = JSON.stringify(msg);
  // Если проектор не успевает принимать, кадр лучше пропустить, чем копить очередь.
  for (const ws of room.screens) if (ws.readyState === 1 && (msg.t !== 'frame' || ws.bufferedAmount < 2e5)) ws.send(text);
};

function tellPhone(room, p) {
  const ws = room.phones.get(p.id);
  if (!ws || ws.bufferedAmount > 2e4) return;
  const g = room.game;
  send(ws, {
    t: 'me', phase: g.phase, lights: g.lights, left: Math.ceil(g.left), track: g.track, total: room.total,
    racing: p.racing, place: p.place, d: Math.round(p.dist), kmh: Math.round(p.speed * 3.6),
    turbo: Math.round((p.hold / 3) * 100) / 100, best: Math.round(p.bestScream * 10) / 10,
    finish: p.finish === null ? null : Math.round(p.finish * 100) / 100,
  });
}

// 20 шагов физики в секунду, 10 кадров на экран. Телефоны получают своё место дважды в секунду,
// причём по очереди, чтобы 200 сообщений не уходили одной пачкой.
const HZ = 20;
let last = performance.now();
let tick = 0;
setInterval(() => {
  const t = performance.now();
  const dt = Math.min((t - last) / 1000, 0.25);
  last = t;
  tick++;
  const now = Date.now();
  for (const room of rooms.values()) {
    const g = room.game;
    if (!room.screens.size && !room.phones.size) {
      if (now - room.idleAt > 10 * 60e3) rooms.delete(room.code);
      continue;
    }
    if (g.phase === 'lobby') {
      for (const p of [...g.players.values()]) if (!p.online && now - p.offAt > 30e3) { g.remove(p.id); room.dirty = true; }
    }
    g.tick(dt, now);
    const changed = g.phase !== room.phase || g.lights !== room.lights;
    if (g.phase !== room.phase) room.dirty = true;
    room.lights = g.lights;
    if (room.dirty && (tick % 5 === 0 || g.phase !== room.phase)) { room.dirty = false; toScreens(room, g.roster()); }
    if (changed || tick % 2 === 0) toScreens(room, g.frame());
    if (g.phase !== room.phase && g.phase === 'results') toScreens(room, g.results());

    if (changed) room.total = g.racers().length;
    const slots = g.phase === 'race' ? HZ / 2 : HZ * 2;
    for (const p of g.players.values()) if (!p.bot && (changed || p.num % slots === tick % slots)) tellPhone(room, p);
    room.phase = g.phase;
  }
}, 1000 / HZ);

setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.alive) { ws.terminate(); continue; }
    ws.alive = false;
    ws.ping();
  }
}, 15e3);

/* ---------- запуск ---------- */

server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') console.error(`\nПорт ${PORT} занят. Возможно, игра уже запущена: http://localhost:${PORT}\n`);
  else console.error(e);
  process.exit(1);
});

server.listen(PORT, async () => {
  const local = `http://localhost:${PORT}`;
  console.log(`\n  Ори, Егорьевец! Игра запущена. Большой экран: ${local}\n`);
  if (HOSTED) return;
  if (!process.env.NO_OPEN) openBrowser(local);
  console.log('  Готовлю ссылку для телефонов, обычно это 10–30 секунд…');
  const url = await openTunnel(PORT, (lost) => {
    console.log('  Ссылка для телефонов оборвалась:', lost);
    publicUrl = ''; tunnelState = 'failed'; announce();
  });
  publicUrl = url || '';
  tunnelState = url ? 'ready' : 'failed';
  console.log(url ? `  Телефоны подключаются через: ${url}\n` : '  Не удалось получить ссылку. Что делать: README.md, раздел «Если QR-код не появился».\n');
  announce();
});

function announce() {
  for (const ws of wss.clients) if (ws.role === 'screen') send(ws, netInfo());
}

function openBrowser(url) {
  const [cmd, args] = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]]
    : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  spawn(cmd, args, { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
}
