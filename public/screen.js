import { Track } from './track.js';
import { sound } from './sound.js';
import { HEADS } from './heads.js';

const $ = (id) => document.getElementById(id);
const store = {
  get(k) { try { return localStorage.getItem(`or-${k}`); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(`or-${k}`, v); } catch { /* не критично */ } },
};
const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};
const shot = (pr) => { const i = el('img'); i.src = `/heads/${HEADS[pr].id}.webp`; i.alt = ''; return i; };
const plural = (n, a, b, c) => (n % 10 === 1 && n % 100 !== 11 ? a : n % 10 > 1 && n % 10 < 5 && (n % 100 < 10 || n % 100 > 20) ? b : c);

const track = new Track($('cv'));
let room = null;
let net = { url: '', tunnel: 'starting' };
let players = [];
let byNum = new Map();
let frame = null;

/* ---------- связь ---------- */

let ws;
const send = (m) => { if (ws?.readyState === 1) ws.send(JSON.stringify(m)); };
function connect() {
  ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
  ws.onopen = () => { $('off').hidden = true; send({ t: 'host', code: store.get('code'), key: store.get('key') }); };
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.t === 'room') { room = m.code; store.set('code', m.code); store.set('key', m.key); drawJoin(); }
    else if (m.t === 'net') { net = m; drawJoin(); }
    else if (m.t === 'roster') setRoster(m);
    else if (m.t === 'frame') setFrame(m);
    else if (m.t === 'results') drawResults(m);
  };
  ws.onclose = () => { $('off').hidden = false; setTimeout(connect, 1000); };
}

/* ---------- лобби ---------- */

const isLocal = /^(localhost|127\.|\[::1\])/.test(location.hostname);
let drawn = '';
function drawJoin() {
  if (!room) return;
  const base = net.url || (isLocal || location.protocol !== 'https:' ? '' : location.origin);
  const failed = !base && net.tunnel !== 'starting';
  $('warn').hidden = !failed;
  if (failed) $('warn').textContent = 'Нет https-ссылки, без неё телефоны не дают доступ к микрофону. Проверь интернет и VPN, потом перезапусти игру. Другие способы есть в README.';
  $('url').replaceChildren(...(base ? [`${base.replace('https://', '')}/play, код `, el('b', '', room)] : []));
  if (!base) { drawn = ''; $('qr').textContent = failed ? 'Ссылки нет' : 'Готовлю ссылку для телефонов…'; return; }
  const link = `${base}/play?r=${room}`;
  if (link === drawn) return;
  drawn = link;
  const qr = window.qrcode(0, 'M');
  qr.addData(link);
  qr.make();
  $('qr').innerHTML = qr.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
}

const chips = new Map(); // id → кнопка с именем
function setRoster(m) {
  players = m.players;
  byNum = new Map(players.map((p) => [p.num, p]));
  track.setRoster(players);
  const n = players.filter((p) => p.online).length;
  $('n').textContent = n;
  $('nw').textContent = n >= m.max ? 'мест больше нет' : plural(n, 'игрок в гонке', 'игрока в гонке', 'игроков в гонке');
  $('start').disabled = !n;
  $('clear').disabled = !players.length;
  $('nobots').disabled = !players.some((p) => p.bot);
  for (const [id, b] of chips) if (!players.some((p) => p.id === id)) { b.remove(); chips.delete(id); }
  for (const p of players) {
    let b = chips.get(p.id);
    if (!b) {
      b = el('button');
      b.append(shot(p.pr), p.name);
      b.style.setProperty('--c', p.color);
      b.title = 'Нажмите дважды, чтобы убрать из гонки';
      b.onclick = () => {
        if (b.classList.contains('sure')) { send({ t: 'kick', id: p.id }); return; }
        b.classList.add('sure'); b.textContent = `Убрать ${p.name}?`;
        setTimeout(() => { b.classList.remove('sure'); b.replaceChildren(shot(p.pr), p.name); }, 2500);
      };
      chips.set(p.id, b);
      $('wall').prepend(b); // новые сверху: гость сразу видит своё имя
    }
    b.classList.toggle('wait', !p.ready || !p.online);
  }
  fitWall(n);
}
// Чем больше людей, тем мельче имена, но не мельче читаемого: дальше видны самые новые.
function fitWall(n) {
  let size = n > 60 ? 1.3 : n > 30 ? 1.6 : 2;
  const wall = $('wall');
  const set = () => { wall.style.fontSize = `calc(var(--u)*${size})`; };
  set();
  while (wall.scrollHeight > wall.clientHeight + 2 && size > 1.15) { size -= 0.08; set(); }
}

/* ---------- гонка ---------- */

const CELLS = 20;
$('cells').append(...Array.from({ length: CELLS }, (_, i) => {
  const c = el('i');
  c.style.setProperty('--c', `hsl(${160 - (i / CELLS) * 175} 100% 60%)`);
  return c;
}));

function setFrame(f) {
  const was = frame?.phase;
  const wasLights = frame?.lights || 0;
  const wasLeft = Math.ceil(frame?.left ?? 0);
  frame = f;
  track.setFrame(f);
  const on = Math.round(Math.min(1, f.hall / 85) * CELLS);
  [...$('cells').children].forEach((c, i) => c.classList.toggle('on', i < on));

  if (f.phase !== was) {
    document.body.dataset.phase = f.phase;
    $('shout').className = 'd';
    $('shout').textContent = f.phase === 'countdown' ? 'Приготовились…' : '';
    if (f.phase === 'race' && was === 'countdown') {
      $('shout').textContent = 'ОРИ!';
      $('shout').classList.add('go');
      sound.beep(880, 0.7);
    }
    if (f.phase === 'results') { track.party(); if (was) sound.fanfare(); }
    if (f.phase === 'lobby') fitWall(players.length);
  }
  if (f.phase === 'countdown') {
    [...$('lights').children].forEach((l, i) => l.classList.toggle('on', i < f.lights));
    if (f.lights > wasLights) sound.beep(330, 0.2);
  }
  const left = Math.ceil(f.left);
  $('clock').textContent = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
  const last = f.phase === 'race' && left <= 5;
  $('clock').classList.toggle('last', last);
  if (last && left > 0 && left !== wasLeft) sound.beep(550, 0.1);
  for (const b of $('dur').children) b.setAttribute('aria-pressed', Number(b.dataset.v) === f.duration);
  if (f.phase === 'race' || f.phase === 'countdown') drawBoard(f);
}

const rows = new Map();
function drawBoard(f) {
  $('total').textContent = `${f.p.length} в гонке`;
  const top = f.p.filter((r) => r[5] <= 8).sort((a, b) => a[5] - b[5]);
  for (const [num, r] of rows) if (!top.some((t) => t[0] === num)) { r.row.remove(); rows.delete(num); }
  for (const [num, d, , , , place, finish] of top) {
    const p = byNum.get(num);
    if (!p) continue;
    let r = rows.get(num);
    if (!r) {
      const row = el('div', 'row');
      const b = el('b');
      const box = el('div');
      const name = el('span');
      const bar = el('i');
      box.append(name, bar);
      row.append(b, shot(p.pr), box);
      $('board').append(row);
      r = { row, b, bar, name };
      rows.set(num, r);
    }
    r.row.style.setProperty('--c', p.color);
    r.name.textContent = finish === null ? p.name : `${p.name}, ${finish.toFixed(1)} с`;
    r.b.textContent = place;
    r.row.className = `row p${place}`;
    r.row.style.transform = `translateY(${(place - 1) * 107}%)`;
    r.bar.style.transform = `scaleX(${d / f.track})`;
  }
}

/* ---------- итоги ---------- */

function drawResults(m) {
  const [a, b, c, ...rest] = m.top;
  const how = (p) => (p.finish === null ? `${p.dist} из ${m.track} м` : `${p.finish.toFixed(2)} с`);
  $('pod').replaceChildren(...[[b, 8.4, '#d9def0'], [a, 10.8, '#ffc93d'], [c, 7.2, '#e58a4e']].map(([p, h, color]) => {
    const box = el('div');
    if (!p) return box;
    box.style.setProperty('--c', p.color);
    const step = el('u', '', p.place);
    step.append(el('small', '', how(p)));
    step.style.cssText = `height:calc(var(--u)*${h});background:${color}`;
    box.append(el('strong', '', p.name), shot(p.pr), step);
    return box;
  }));
  $('rest').replaceChildren(...rest.map((p) => { const s = el('span'); s.append(el('b', '', `${p.place}. `), p.name); return s; }));
  const award = (t, name, extra) => { const s = el('span', '', `${t}: `); s.append(el('b', '', name), extra); return s; };
  $('awards').replaceChildren(
    ...(m.loud ? [award('Больше всех кричал', m.loud, '')] : []),
    ...(m.long ? [award('Самый длинный крик', m.long.name, `, ${m.long.s} с`)] : []),
    award('Рекорд зала', `${m.hall}%`, ''),
  );
}

/* ---------- кнопки ---------- */

const start = () => { sound.unlock(); send({ t: 'start' }); };
$('start').onclick = start;
$('again').onclick = start;
$('back').onclick = () => send({ t: 'lobby' });
$('stop').onclick = () => send({ t: 'lobby' });
$('bots').onclick = () => send({ t: 'bots', v: 10 });
// Два нажатия, чтобы не выгнать весь зал случайно.
let sureTimer;
const calmClear = () => { clearTimeout(sureTimer); $('clear').classList.remove('sure'); $('clear').textContent = 'Сбросить всех'; };
$('clear').onclick = () => {
  if ($('clear').classList.contains('sure')) { calmClear(); send({ t: 'clear' }); return; }
  $('clear').classList.add('sure');
  $('clear').textContent = 'Точно сбросить?';
  sureTimer = setTimeout(calmClear, 3000);
};
$('nobots').onclick = () => send({ t: 'nobots' });
$('dur').onclick = (e) => { if (e.target.dataset.v) send({ t: 'duration', v: Number(e.target.dataset.v) }); };
$('full').onclick = () => {
  if (document.fullscreenElement) document.exitFullscreen();
  else document.documentElement.requestFullscreen?.().catch(() => {});
};
$('mute').onclick = () => {
  sound.on = !sound.on;
  $('mute').textContent = sound.on ? 'Звук вкл' : 'Звук выкл';
  $('mute').setAttribute('aria-pressed', !sound.on);
};
const title = $('title');
title.value = store.get('title') || 'Ори, Егорьевец';
title.onchange = () => { title.value = title.value.trim() || 'Ори, Егорьевец'; store.set('title', title.value); };
title.onkeydown = (e) => { if (e.key === 'Enter') title.blur(); };
new ResizeObserver(() => fitWall(players.length)).observe($('wall'));
connect();
