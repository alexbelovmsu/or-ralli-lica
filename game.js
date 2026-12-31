// Правила гонки. Здесь нет сети: только состояние комнаты и физика.
// Все цифры, которые хочется подкрутить, собраны в TUNE.

import { HEADS } from './public/heads.js';

// Цвета следов и рамок: у каждого игрока свой, даже если головы одинаковые.
export const COLORS = [
  '#ff3d7f', '#33d6ff', '#ffb52e', '#4dff9d', '#b06bff', '#ff6a3d',
  '#3d8bff', '#e6ff4d', '#ff6be8', '#2effe0', '#ff4d4d', '#f3f0ff',
];

export const TUNE = {
  maxPlayers: 250,
  baseSpeed: 22, // м/с при крике на максимум
  turboBonus: 0.5, // +50% к скорости, если крик не прерывается
  turboTime: 3, // за сколько секунд непрерывного крика набирается полное турбо
  turboDrop: 2.5, // во сколько раз быстрее турбо теряется в тишине
  catchup: 0.15, // отставшие едут до +15% быстрее, чтобы была борьба; 0 = выключить
  catchupGap: 80, // при каком отставании в метрах подмога максимальная
  accel: 2.2, // как резко голова разгоняется
  brake: 1.1, // как резко тормозит, когда замолчал
  threshold: 0.08, // тише этого уровня крик не считается
  curve: 0.8, // меньше 1 = тихим игрокам чуть легче
  staleMs: 1500, // телефон молчит дольше: считаем уровень нулём
  lightEvery: 0.8, // пауза между пятью красными огнями перед стартом
  trackFactor: 0.95, // длина трассы: меньше = больше игроков успеет доехать до финиша
};

export const DURATIONS = [30, 45, 60]; // секунд на заезд
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

export class Game {
  constructor() {
    this.phase = 'lobby'; // lobby → countdown → race → results
    this.duration = 30;
    this.players = new Map();
    this.banned = new Set();
    this.time = 0;
    this.lights = 0;
    this.hall = 0; // средняя громкость зала 0..1
    this.hallMax = 0;
  }

  get track() { return Math.round(TUNE.baseSpeed * this.duration * TUNE.trackFactor); }
  get left() { return Math.max(0, this.duration - this.time); }

  add(id, name, { bot = false, head } = {}) {
    if (this.players.size >= TUNE.maxPlayers) return null;
    const nums = new Set();
    const names = new Set();
    for (const p of this.players.values()) { nums.add(p.num); names.add(p.name.toLowerCase()); }
    let num = 1;
    while (nums.has(num)) num++;
    // В зале обязательно найдутся три Саши: второй станет «Саша 2»
    const base = cleanName(name) || `Игрок ${num}`;
    let unique = base;
    for (let i = 2; names.has(unique.toLowerCase()); i++) unique = `${base} ${i}`;
    const p = {
      id, bot, num, name: unique, pr: this.pickHead(head),
      color: COLORS[(num - 1) % COLORS.length],
      online: true, ready: bot, racing: false, level: 0, levelAt: 0,
    };
    resetRun(p);
    if (bot) p.lungs = { power: 0.45 + Math.random() * 0.45, on: true, left: Math.random() * 3 };
    this.players.set(id, p);
    return p;
  }

  // Гость выбрал голову сам или получает ту, которой сейчас меньше всего.
  pickHead(head) {
    if (Number.isInteger(head) && head >= 0 && head < HEADS.length) return head;
    const used = HEADS.map(() => 0);
    for (const p of this.players.values()) used[p.pr]++;
    return used.indexOf(Math.min(...used));
  }

  remove(id) { this.players.delete(id); }

  setLevel(id, v, now) {
    const p = this.players.get(id);
    if (!p || typeof v !== 'number' || !Number.isFinite(v)) return;
    p.level = clamp(v, 0, 1);
    p.levelAt = now;
  }

  start() {
    if (this.phase === 'countdown' || this.phase === 'race') return false;
    if (![...this.players.values()].some((p) => p.online)) return false;
    for (const p of this.players.values()) { resetRun(p); p.racing = p.online; }
    this.time = 0;
    this.hallMax = 0;
    this.lights = 0;
    this.wait = 0;
    // огни гаснут не сразу и каждый раз по-разному, как в «Формуле-1»
    this.goAt = TUNE.lightEvery * 5 + 0.6 + Math.random() * 1.2;
    this.phase = 'countdown';
    this.rank();
    return true;
  }

  toLobby() {
    this.phase = 'lobby';
    for (const p of this.players.values()) { resetRun(p); p.racing = false; }
  }

  tick(dt, now) {
    let sum = 0;
    let n = 0;
    for (const p of this.players.values()) {
      if (p.bot) botBreath(p, dt, now, this.phase);
      if (now - p.levelAt > TUNE.staleMs) p.level = 0;
      if (p.online) { sum += p.level; n++; }
    }
    this.hall += ((n ? sum / n : 0) - this.hall) * Math.min(1, dt * 5);

    if (this.phase === 'countdown') {
      this.wait += dt;
      this.lights = Math.min(5, Math.floor(this.wait / TUNE.lightEvery));
      if (this.wait >= this.goAt) { this.lights = 0; this.phase = 'race'; }
      return;
    }
    if (this.phase !== 'race') return;

    const step = Math.min(dt, this.left);
    this.time += dt;
    this.hallMax = Math.max(this.hallMax, this.hall);
    const racers = this.racers();
    const lead = racers.reduce((m, p) => Math.max(m, p.dist), 0);
    for (const p of racers) this.drive(p, step, lead);
    this.rank();
    if (this.left <= 0 || racers.every((p) => p.finish !== null)) this.phase = 'results';
  }

  drive(p, dt, lead) {
    const done = p.finish !== null;
    const loud = !done && p.level > TUNE.threshold;
    p.hold = clamp(p.hold + (loud ? dt : -dt * TUNE.turboDrop), 0, TUNE.turboTime);
    p.scream = loud ? p.scream + dt : 0;
    p.bestScream = Math.max(p.bestScream, p.scream);
    if (loud) p.loudSum += p.level * dt;

    const help = 1 + TUNE.catchup * clamp((lead - p.dist) / TUNE.catchupGap, 0, 1);
    const target = loud
      ? TUNE.baseSpeed * Math.pow(p.level, TUNE.curve) * (1 + TUNE.turboBonus * (p.hold / TUNE.turboTime)) * help
      : 0;
    p.speed += (target - p.speed) * (1 - Math.exp(-dt * (target > p.speed ? TUNE.accel : TUNE.brake)));
    if (p.speed < 0.05 || done) p.speed = 0;
    if (done) return;

    const before = p.dist;
    p.dist += p.speed * dt;
    if (p.dist >= this.track) {
      // точное время внутри тика, чтобы фотофиниш был честным
      p.finish = this.time - dt + dt * ((this.track - before) / (p.dist - before));
      p.dist = this.track;
    }
  }

  racers() { return [...this.players.values()].filter((p) => p.racing); }

  rank() {
    this.racers()
      .sort((a, b) => (a.finish ?? Infinity) - (b.finish ?? Infinity) || b.dist - a.dist || a.num - b.num)
      .forEach((p, i) => { p.place = i + 1; });
  }

  // Полный список: уходит на экран, только когда в составе что-то поменялось.
  roster() {
    return {
      t: 'roster', max: TUNE.maxPlayers,
      players: [...this.players.values()].map((p) => ({
        id: p.id, num: p.num, name: p.name, color: p.color, pr: p.pr, bot: p.bot, online: p.online, ready: p.ready, racing: p.racing,
      })),
    };
  }

  // Короткий кадр, 10 раз в секунду: [номер, метры, скорость, громкость %, турбо %, место, финиш]
  frame() {
    const race = this.phase !== 'lobby';
    return {
      t: 'frame', phase: this.phase, lights: this.lights, left: r1(this.left), duration: this.duration,
      track: this.track, hall: Math.round(this.hall * 100),
      p: (race ? this.racers() : []).map((p) => [
        p.num, r1(p.dist), r1(p.speed), Math.round(p.level * 100), Math.round((p.hold / TUNE.turboTime) * 100), p.place,
        p.finish === null ? null : Math.round(p.finish * 100) / 100,
      ]),
    };
  }

  results() {
    const list = this.racers().sort((a, b) => a.place - b.place);
    const top = (f) => list.reduce((a, b) => (f(b) > f(a) ? b : a), list[0]);
    const loud = list.length && top((p) => p.loudSum);
    const long = list.length && top((p) => p.bestScream);
    return {
      t: 'results', total: list.length, track: this.track, hall: Math.round(this.hallMax * 100),
      top: list.slice(0, 13).map((p) => ({ num: p.num, name: p.name, color: p.color, pr: p.pr, place: p.place, finish: p.finish, dist: Math.floor(p.dist) })),
      loud: loud ? loud.name : '', long: long ? { name: long.name, s: r1(long.bestScream) } : null,
    };
  }
}

function resetRun(p) {
  Object.assign(p, { dist: 0, speed: 0, hold: 0, place: 0, finish: null, scream: 0, bestScream: 0, loudSum: 0 });
}

function botBreath(p, dt, now, phase) {
  const b = p.lungs;
  b.left -= dt;
  if (b.left <= 0) {
    b.on = !b.on;
    b.left = b.on ? 1.5 + Math.random() * 3 : 0.4 + Math.random() * 0.8;
  }
  p.level = b.on && phase === 'race' ? clamp(b.power + (Math.random() - 0.5) * 0.2, 0, 1) : 0;
  p.levelAt = now;
}

export function cleanName(s) {
  return String(s ?? '').replace(/[\p{C}\s]+/gu, ' ').trim().slice(0, 18).trim();
}
const r1 = (v) => Math.round(v * 10) / 10;
