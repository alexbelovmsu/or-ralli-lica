import { HEADS } from './heads.js';

const $ = (id) => document.getElementById(id);
const view = (v) => { document.body.dataset.view = v; };
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const store = {
  get(k) { try { return sessionStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { sessionStorage.setItem(k, v); } catch { /* приватный режим */ } },
};

const urlCode = (new URLSearchParams(location.search).get('r') || '').toUpperCase();
if (urlCode) { $('code').value = urlCode; $('codebox').style.display = 'none'; }
$('name').value = store.get('name') || '';

const myId = store.get('id') || Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');
store.set('id', myId);

/* ---------- выбор головы ---------- */

let head = null; // не выбрал: сервер даст ту, которой меньше
$('heads').append(...HEADS.map((h, i) => {
  const b = document.createElement('button');
  b.type = 'button';
  b.setAttribute('aria-label', `Голова ${i + 1}`);
  b.setAttribute('aria-pressed', 'false');
  b.innerHTML = `<img src="/heads/${h.id}.webp" alt="">`;
  b.onclick = () => {
    head = head === i ? null : i;
    [...$('heads').children].forEach((x, k) => x.setAttribute('aria-pressed', k === head));
  };
  return b;
}));

/* ---------- ошибки ---------- */

const ERRORS = {
  'no-room': ['Комната не найдена', 'Проверь код на большом экране или отсканируй QR-код ещё раз.'],
  full: ['Все места заняты', 'В этой гонке уже максимум игроков. Дождись, пока кто-нибудь выйдет.'],
  kicked: ['Тебя убрали из гонки', 'Если это ошибка, нажми кнопку и зайди снова.'],
  reset: ['Заезд окончен!', 'Спасибо за игру! Хочешь ещё? Нажми кнопку и зайди снова.'],
  denied: ['Нет доступа к микрофону', 'Без него голова не полетит. Разреши микрофон для этого сайта в настройках браузера и попробуй снова.'],
  nomic: ['Микрофон не найден', 'Открой ссылку в Safari или Chrome. Внутри Telegram и Instagram микрофон часто не работает.'],
  replaced: ['Игра открыта в другой вкладке', 'Вернись туда или нажми кнопку, чтобы играть здесь.'],
};
let stopped = false; // показан экран ошибки: не переподключаемся
function fail(code) {
  stopped = true;
  $('off').hidden = true;
  [$('etitle').textContent, $('etext').textContent] = ERRORS[code];
  if (code === 'no-room') $('codebox').style.display = '';
  $('retry').textContent = code === 'reset' ? 'Сыграть ещё' : 'Попробовать ещё раз';
  view('error');
}
$('retry').onclick = () => { stopped = false; $('go').disabled = false; view('join'); };

/* ---------- микрофон ---------- */

let ctx, analyser, buf, stream;
let floorDb = -50; // ниже этого: тишина
let topDb = -12; // выше этого: полный газ
let level = 0;

async function openMic() {
  if (stream?.getAudioTracks()[0]?.readyState === 'live' && ctx?.state === 'running') return;
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('nomic');
  // Контекст создаём прямо в обработчике нажатия, иначе iOS оставит его на паузе.
  ctx ||= new (window.AudioContext || window.webkitAudioContext)();
  const resumed = ctx.resume();
  stream = await navigator.mediaDevices.getUserMedia({
    // Все «улучшайзеры» выключены: они прижимают крик и выравнивают громкость.
    audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
  });
  await resumed;
  if (ctx.state !== 'running') await ctx.resume();
  const src = ctx.createMediaStreamSource(stream);
  const cut = new BiquadFilterNode(ctx, { type: 'highpass', frequency: 180 }); // дуть в микрофон бесполезно
  analyser = new AnalyserNode(ctx, { fftSize: 2048 });
  src.connect(cut).connect(analyser);
  buf = new Float32Array(analyser.fftSize);
}

function readDb() {
  if (!analyser) return -100;
  analyser.getFloatTimeDomainData(buf);
  let sum = 0;
  for (const x of buf) sum += x * x;
  return 10 * Math.log10(sum / buf.length + 1e-10);
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let calibrating = false;
let loud = []; // громкие замеры из лобби: по ним узнаём максимум этого телефона

async function calibrate() {
  calibrating = true;
  view('calm');
  await wait(300);
  const calm = [];
  for (let i = 0; i < 24; i++) { calm.push(readDb()); await wait(50); }
  calm.sort((a, b) => a - b);
  // Потолок нужен для шумного зала: даже там голова полетит от крика.
  floorDb = clamp(calm[calm.length >> 1] + 10, -58, -24);
  topDb = Math.max(-14, floorDb + 12);
  loud = [];
  calibrating = false;
}

// Отдельной проверки нет: 200 человек не будут кричать по очереди. Кто покричит в лобби,
// у того телефон подстроится точнее. Границы не дают схитрить шёпотом.
function learn() {
  if (calibrating || phase !== 'lobby') return;
  const db = readDb();
  if (db < floorDb + 8) return;
  loud.push(db);
  if (loud.length > 80) loud.shift();
  if (loud.length < 20) return;
  const sorted = [...loud].sort((a, b) => a - b);
  topDb = Math.max(clamp(sorted[Math.floor(sorted.length * 0.8)], -22, -5), floorDb + 12);
}
setInterval(learn, 50);

setInterval(() => {
  const raw = clamp((readDb() - floorDb) / (topDb - floorDb), 0, 1);
  level += (raw - level) * (raw > level ? 0.7 : 0.3);
  if (level < 0.01) level = 0;
  for (const el of document.querySelectorAll('.lv')) el.style.transform = `scaleX(${level})`;
  $('fill').style.transform = `scaleY(${level})`;
}, 33);
// Шлём, только когда громкость изменилась, и раз в полсекунды для пульса: так сервер тянет весь зал.
let sentV = -1;
let sentAt = 0;
setInterval(() => {
  if (!joined) return;
  const v = calibrating ? 0 : Math.round(level * 100) / 100;
  const now = performance.now();
  const step = phase === 'race' ? 0.04 : 0.15;
  if (Math.abs(v - sentV) < step && now - sentAt < (v ? 500 : 5000)) return;
  sentV = v;
  sentAt = now;
  send({ t: 'lvl', v });
}, 125);

/* ---------- связь ---------- */

let ws;
let joined = false;
let ready = false;
let phase = 'lobby';
let lost = 0; // сколько раз подряд не нашли комнату
const send = (m) => { if (ws?.readyState === 1) ws.send(JSON.stringify(m)); };

function connect() {
  const sock = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
  ws = sock;
  sock.onopen = () => send({ t: 'join', code: $('code').value.trim(), name: $('name').value, id: myId, head, ready });
  sock.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.t === 'joined') {
      joined = true;
      $('off').hidden = true;
      lost = 0;
      $('who').textContent = m.name;
      $('shot').src = `/heads/${HEADS[m.pr].id}.webp`;
      document.documentElement.style.setProperty('--car', m.color);
    } else if (m.t === 'me') show(m);
    else if (m.t === 'error') {
      // Сервер мог перезапуститься: ждём, пока большой экран вернёт комнату.
      if (m.code === 'no-room' && ready && ++lost < 15) sock.close();
      else fail(m.code);
    }
  };
  sock.onclose = (e) => {
    if (ws !== sock) return;
    joined = false;
    if (e.code === 4000) fail('replaced');
    if (stopped) return;
    $('off').hidden = false;
    setTimeout(() => { if (!stopped) connect(); }, 800 + Math.random() * 1500);
  };
}
$('form').onsubmit = async (e) => {
  e.preventDefault();
  if ($('code').value.trim().length !== 4) { $('codebox').style.display = ''; $('code').focus(); return; }
  $('go').disabled = true;
  store.set('name', $('name').value);
  document.activeElement?.blur();
  try {
    await openMic();
  } catch (err) {
    fail(err.name === 'NotAllowedError' || err.name === 'SecurityError' ? 'denied' : 'nomic');
    return;
  }
  keepAwake();
  stopped = false;
  ready = false;
  if (ws) { const old = ws; ws = null; old.close(); }
  connect();
  await tune();
  $('go').disabled = false;
};

async function tune() {
  ready = false;
  send({ t: 'ready', v: false });
  await calibrate();
  if (stopped) return;
  ready = true;
  send({ t: 'ready', v: true });
  view('game');
}
$('recal').onclick = tune;

/* ---------- экран гонки ---------- */

const buzz = (p) => { try { navigator.vibrate?.(p); } catch { /* iOS не умеет */ } };

function show(m) {
  if (m.phase !== phase) {
    if (m.phase === 'race' && m.racing) buzz(300);
    phase = m.phase;
  }
  const live = m.racing && (phase === 'race' || phase === 'countdown');
  let main = 'Готов!';
  let sub = 'Жди старта. Покричи для пробы: телефон запомнит твою громкость.';
  if (phase !== 'lobby' && !m.racing) {
    main = 'Скоро'; sub = 'Гонка уже идёт. Поедешь в следующей.';
  } else if (phase === 'countdown') {
    main = m.lights || 'Вдох…'; sub = 'Кричи, когда красные огни погаснут';
  } else if (m.finish !== null) {
    main = `${m.place}-й!`; sub = `Финиш за ${m.finish.toFixed(1)} с. Место ${m.place} из ${m.total}`;
  } else if (phase === 'race') {
    main = m.turbo > 0.95 ? 'ТУРБО!' : level > 0.08 ? 'ЖМИ!' : 'ОРИ!'; sub = `Сейчас ${m.place}-й из ${m.total}`;
  } else if (phase === 'results') {
    main = `${m.place}-й`; sub = `Из ${m.total}. Самый длинный крик: ${m.best.toFixed(1)} с`;
  }
  $('main').textContent = main;
  $('sub').textContent = sub;
  $('right').textContent = phase === 'race' && m.racing ? `0:${String(m.left).padStart(2, '0')}`.replace('0:60', '1:00') : '';
  $('left').textContent = live ? `${Math.max(0, m.track - m.d)} м` : '';
  $('prog').style.transform = `scaleX(${m.track ? m.d / m.track : 0})`;
  $('turbo').style.transform = `scaleX(${m.turbo})`;
  $('recal').style.display = live ? 'none' : '';
  $('game').classList.toggle('live', live);
  $('game').classList.toggle('hot', phase === 'race' && m.turbo > 0.95);
}

/* ---------- чтобы телефон не засыпал ---------- */

let lock;
async function keepAwake() {
  try { lock = await navigator.wakeLock?.request('screen'); } catch { /* не критично */ }
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden || !stream) return;
  if (!lock || lock.released) keepAwake();
  ctx.resume();
});
// iOS может остановить звук после звонка: любое касание его возвращает.
document.addEventListener('pointerdown', () => {
  if (ctx && ctx.state !== 'running') ctx.resume();
  if (stream && stream.getAudioTracks()[0].readyState === 'ended' && joined) openMic().catch(() => fail('denied'));
});
