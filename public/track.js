// Трасса на canvas: до 250 голов одновременно. Каждая заранее уменьшена, в кадре остаётся только копировать картинки.
import { HEADS } from './heads.js';

const calm = matchMedia('(prefers-reduced-motion:reduce)').matches;
const damp = (a, b, k, dt) => a + (b - a) * (1 - Math.exp(-k * dt));
const rnd = (a, b) => a + Math.random() * (b - a);

export class Track {
  constructor(canvas) {
    this.cv = canvas;
    this.g = canvas.getContext('2d', { alpha: false });
    this.cars = new Map(); // номер → голова
    this.frameData = null;
    this.sprites = new Map();
    this.shots = HEADS.map((p) => {
      const img = new Image();
      img.onload = () => this.sprites.clear();
      img.src = `/heads/${p.id}.webp`;
      return img;
    });
    this.snow = Array.from({ length: 90 }, () => ({ x: Math.random(), y: Math.random(), r: rnd(0.6, 2), v: rnd(0.02, 0.06), s: rnd(0, 6) }));
    this.bits = [];
    new ResizeObserver(() => this.resize()).observe(canvas);
    this.resize();
    this.t = 0;
    this.last = performance.now();
    const loop = (now) => {
      const dt = Math.min(Math.max((now - this.last) / 1000, 0), 0.1);
      this.last = now;
      this.t += dt;
      this.draw(dt);
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  resize() {
    const k = Math.min(devicePixelRatio || 1, 1.5);
    this.w = this.cv.width = Math.round(this.cv.clientWidth * k) || 1280;
    this.h = this.cv.height = Math.round(this.cv.clientHeight * k) || 720;
    this.u = Math.min(this.w / 100, this.h / 56.2);
    this.sprites.clear();
    this.paintBack();
  }

  // Ночное небо и ёлочная гряда внизу: рисуется один раз.
  paintBack() {
    const c = this.back = document.createElement('canvas');
    c.width = this.w; c.height = this.h;
    const g = c.getContext('2d');
    const sky = g.createLinearGradient(0, 0, 0, this.h);
    sky.addColorStop(0, '#0b0620'); sky.addColorStop(0.6, '#1c0f45'); sky.addColorStop(1, '#3b1452');
    g.fillStyle = sky; g.fillRect(0, 0, this.w, this.h);
    // рядом с логотипом чисто: ни звёзд, ни снега
    for (let i = 0; i < 160; i++) { g.fillStyle = `rgba(243,240,255,${rnd(0.1, 0.6)})`; g.fillRect(rnd(0, this.w), rnd(this.u * 7.2, this.h * 0.8), 2, 2); }
    for (const [base, size, color] of [[0.98, 9, '#1d0d3f'], [1.02, 7, '#120828']]) {
      g.fillStyle = color;
      for (let x = -20; x < this.w + 20; x += this.u * rnd(1.6, 3.2)) {
        const h = this.u * size * rnd(0.6, 1.2);
        const y = this.h * base;
        for (let k = 0; k < 3; k++) {
          const w = h * (0.16 + k * 0.08);
          const top = y - h + k * h * 0.24;
          g.beginPath(); g.moveTo(x, top); g.lineTo(x + w, top + h * 0.42); g.lineTo(x - w, top + h * 0.42); g.fill();
        }
        g.fillRect(x - h * 0.03, y - h * 0.2, h * 0.06, h);
      }
    }
  }

  setRoster(players) {
    this.info = new Map(players.map((p) => [p.num, p]));
    for (const n of this.cars.keys()) if (!this.info.has(n)) this.cars.delete(n);
  }

  setFrame(f) {
    if (f.phase === 'countdown' && this.frameData?.phase !== 'countdown') this.cars.clear();
    this.frameData = f;
    const seen = new Set();
    f.p.forEach(([num, d, s, lvl, turbo, place, finish], i) => {
      seen.add(num);
      let c = this.cars.get(num);
      if (!c) { c = { d, lvl: 0, turbo: 0, x: 0, ph: Math.random() * 9 }; this.cars.set(num, c); }
      Object.assign(c, { td: d, s, tl: lvl / 100, tt: turbo / 100, place, finish, i });
    });
    for (const n of this.cars.keys()) if (!seen.has(n)) this.cars.delete(n);
  }

  sprite(pr, h, color) {
    const key = `${pr}/${h}/${color}`;
    let s = this.sprites.get(key);
    if (s) return s;
    const { ratio } = HEADS[pr];
    const img = this.shots[pr];
    // Площадь у всех одинаковая: широкий стик короче, узкая сыворотка длиннее, никто не теряется.
    // Голова летит прямо, лицом к залу: высота по дорожке, длина по пропорциям.
    const wide = Math.round(h * 1.15);
    const long = Math.round(wide * ratio);
    const pad = Math.ceil(h * 0.45);
    const car = document.createElement('canvas');
    car.width = long + pad * 2; car.height = wide + pad * 2;
    const g = car.getContext('2d');
    g.imageSmoothingQuality = 'high';
    g.translate(car.width / 2, car.height / 2);
    g.shadowColor = color; g.shadowBlur = pad * 0.6;
    if (img.complete && img.naturalWidth) {
      // Уменьшаем ступенями: за один шаг мелкий текст на этикетке рассыпается в рябь.
      let src = img; let sw = img.naturalWidth; let sh = img.naturalHeight;
      while (Math.max(sw, sh) > long * 2) {
        const c = document.createElement('canvas');
        c.width = Math.max(1, sw >> 1); c.height = Math.max(1, sh >> 1);
        c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
        src = c; sw = c.width; sh = c.height;
      }
      g.drawImage(src, -long / 2, -wide / 2, long, wide);
      g.drawImage(src, -long / 2, -wide / 2, long, wide);
    } else {
      g.fillStyle = color; g.fillRect(-long / 2, -wide / 2, long, wide);
    }
    // след: полоска, растягивается на нужную длину
    const trail = document.createElement('canvas');
    trail.width = 256; trail.height = 16;
    const t = trail.getContext('2d');
    const gr = t.createLinearGradient(0, 0, 256, 0);
    gr.addColorStop(0, `${color}00`); gr.addColorStop(0.7, `${color}80`); gr.addColorStop(1, color);
    t.fillStyle = gr; t.fillRect(0, 4, 256, 8);
    t.fillStyle = 'rgba(255,255,255,.55)'; t.fillRect(150, 7, 106, 2);
    s = { car, trail, pad, long, wide };
    this.sprites.set(key, s);
    return s;
  }

  draw(dt) {
    const { g } = this;
    g.globalCompositeOperation = 'source-over';
    g.globalAlpha = 1;
    g.drawImage(this.back, 0, 0);
    const f = this.frameData;
    const live = f && (f.phase === 'race' || f.phase === 'countdown');
    if (live) this.drawRace(f, dt);
    this.drawSnow(dt);
    this.drawBits(dt);
  }

  drawRace(f, dt) {
    const { g, w, h, u } = this;
    const top = u * 7.6;
    const bottom = h - u * 6.6;
    const left = u * 1.5;
    const finish = w - u * 28.5;
    const n = Math.max(f.p.length, 1);
    const lane = Math.min((bottom - top) / n, u * 9);
    const y0 = (top + bottom) / 2 - (lane * n) / 2;
    const carH = Math.round(Math.min(Math.max(lane * 0.88, u * 1.6), u * 4.4));
    const carW = carH * 1.5; // место под самую широкую голову

    g.fillStyle = 'rgba(11,6,32,.72)';
    g.fillRect(0, top - u * 0.4, finish + u * 1.6, bottom - top + u * 0.8);
    g.fillStyle = 'rgba(243,240,255,.07)';
    if (lane > u * 0.6) for (let i = 1; i < n; i++) g.fillRect(0, y0 + lane * i, finish, 1);
    for (let i = 1; i < 10; i++) g.fillRect(left + carW + ((finish - left - carW) * i) / 10, top, i === 5 ? 3 : 1, bottom - top);

    // финишная шахматка
    const q = u * 0.55;
    for (let y = top - u * 0.4, r = 0; y < bottom + u * 0.4; y += q, r++) {
      for (let c = 0; c < 3; c++) { g.fillStyle = (r + c) % 2 ? '#f3f0ff' : '#0b0620'; g.fillRect(finish + c * q, y, q, Math.min(q, bottom + u * 0.4 - y)); }
    }

    const cars = [...this.cars.entries()].filter(([num]) => this.info?.has(num)).sort((a, b) => b[1].place - a[1].place);
    const crowd = n > 60;
    const bigH = Math.round(crowd ? u * 2.6 : carH);

    // Сначала все следы, потом все головы: иначе в толпе свет заливает лица.
    g.globalCompositeOperation = 'lighter';
    for (const [num, c] of cars) {
      const info = this.info.get(num);
      c.d = Math.min(f.track, damp(c.d + (f.phase === 'race' && c.finish === null ? c.s * dt : 0), c.td, 5, dt));
      c.lvl = damp(c.lvl, c.tl, 12, dt);
      c.turbo = damp(c.turbo, c.tt, 6, dt);
      // в толпе первая десятка крупнее, чтобы лица читались с последнего ряда
      c.size = damp(c.size ?? carH, crowd && f.phase === 'race' && c.place <= 10 ? bigH : carH, 5, dt);
      const s = this.sprite(info.pr, bigH, info.color);
      const shake = calm ? 0 : c.lvl * u * 0.12;
      c.k = c.size / bigH;
      c.long = s.long * c.k;
      c.wide = s.wide * c.k;
      c.nose = left + carW + ((finish - left - carW) * c.d) / f.track;
      c.x = c.nose; c.px = c.nose - c.long + rnd(-shake, shake);
      c.y = y0 + lane * (c.i + 0.5) + rnd(-shake, shake);
      c.color = info.color; c.name = info.name; c.s3 = s;
      const speed = Math.min(1, c.s / 33);
      const len = Math.min(c.nose - c.long * 0.8, u * (3 + speed * 34));
      if (c.d > 0.5 && len > 0) {
        g.globalAlpha = (0.35 + speed * 0.65) * (crowd ? 0.6 : 1);
        const th = Math.max(Math.min(c.wide * 0.7, lane * 1.3), 4);
        g.drawImage(s.trail, c.px + c.long * 0.12 - len, c.y - th / 2, len, th);
      }
    }
    g.globalCompositeOperation = 'source-over';
    for (const [, c] of cars) {
      const s = c.s3;
      if (c.turbo > 0.5 && c.finish === null) {
        g.globalAlpha = 0.9;
        const fl = c.long * (c.turbo * 0.5) * rnd(0.7, 1.2);
        g.fillStyle = '#ff8a2b';
        g.beginPath(); g.moveTo(c.px + 3, c.y - c.wide * 0.28); g.lineTo(c.px - fl, c.y); g.lineTo(c.px + 3, c.y + c.wide * 0.28); g.fill();
      }
      g.globalAlpha = 1;
      g.drawImage(s.car, c.px - s.pad * c.k, c.y - c.wide / 2 - s.pad * c.k, s.car.width * c.k, s.car.height * c.k);
      if (n <= 40 && c.lvl > 0.15 && c.finish === null) {
        g.strokeStyle = c.color; g.lineWidth = Math.max(2, u * 0.18);
        for (let i = 0; i < 3; i++) {
          const k = (this.t * 2 + i / 3 + c.ph) % 1;
          g.globalAlpha = (1 - k) * c.lvl;
          g.beginPath(); g.arc(c.nose, c.y, carH * (0.4 + k * 0.9), -0.6, 0.6); g.stroke();
        }
        g.globalAlpha = 1;
      }
    }
    if (f.phase === 'race' || n <= 24) this.drawNames(cars.reverse(), n, lane, finish);
  }

  // Подписи: всем, если дорожки широкие, иначе только первой десятке. Соседние раздвигаем.
  drawNames(cars, n, lane, finish) {
    const { g, u } = this;
    const all = n <= 24;
    const size = Math.round(Math.min(u * 1.75, Math.max(u * 1.35, lane * 0.5)));
    const boxH = size * 1.45;
    g.font = `700 ${size}px Rubik, sans-serif`;
    g.textBaseline = 'middle';
    const placed = [];
    for (const [, c] of cars.slice(0, all ? n : 10)) {
      if (c.x === undefined) continue;
      const text = c.finish !== null ? `${c.place}. ${c.name}` : c.name;
      const w = g.measureText(text).width + size;
      const right = c.x + u + w < finish - u * 0.3;
      const x = right ? c.x + u * 1.1 : c.x - c.long - u * 0.7 - w;
      let y = c.y;
      const hits = (yy) => placed.some((b) => Math.abs(b.y - yy) < boxH && x < b.x + b.w && b.x < x + w);
      for (let k = 1; hits(y) && k < 14; k++) y = c.y + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * boxH * 0.55;
      if (hits(y) || y < u * 7.4 || y > this.h - u * 6.4) continue;
      placed.push({ x, y, w });
      g.fillStyle = 'rgba(11,6,32,.88)';
      g.strokeStyle = c.color; g.lineWidth = Math.max(1.5, u * 0.14);
      g.beginPath(); g.roundRect(x, y - boxH / 2, w, boxH, size * 0.35); g.fill(); g.stroke();
      g.fillStyle = '#f3f0ff';
      g.fillText(text, x + size / 2, y + size * 0.05);
    }
  }

  drawSnow(dt) {
    const { g, w, h, u } = this;
    g.fillStyle = 'rgba(243,240,255,.55)';
    for (const s of this.snow) {
      if (!calm) { s.y += s.v * dt; s.x += Math.sin(this.t + s.s) * 0.0002; if (s.y > 1) { s.y = 0; s.x = Math.random(); } }
      if (s.y * h < u * 7.2 && s.x * w < u * 24) continue;
      const r = s.r * u * 0.13;
      g.beginPath(); g.arc(s.x * w, s.y * h, r, 0, 7); g.fill();
    }
  }

  party() {
    if (calm) return;
    const colors = ['#ff3d7f', '#33d6ff', '#ffc93d', '#2effc0', '#b06bff', '#ffffff'];
    this.bits = Array.from({ length: 320 }, (_, i) => ({
      x: i % 2 ? 0 : this.w, y: this.h * rnd(0.55, 0.9), vx: (i % 2 ? 1 : -1) * rnd(0.1, 0.75) * this.w, vy: -rnd(0.5, 1.35) * this.h,
      r: rnd(0, 6), vr: rnd(-9, 9), c: colors[i % 6], t: rnd(-0.8, 0),
    }));
  }

  drawBits(dt) {
    const { g, u } = this;
    for (const b of this.bits) {
      b.t += dt;
      if (b.t < 0) continue;
      b.vy += this.h * 0.9 * dt; b.vx *= 1 - dt * 1.2; b.vy = Math.min(b.vy, this.h * 0.22);
      b.x += b.vx * dt; b.y += b.vy * dt; b.r += b.vr * dt;
      g.save(); g.translate(b.x, b.y); g.rotate(b.r); g.scale(1, Math.sin(b.r * 1.7));
      g.fillStyle = b.c; g.fillRect(-u * 0.5, -u * 0.3, u, u * 0.6); g.restore();
    }
    if (this.bits.length) this.bits = this.bits.filter((b) => b.y < this.h + 30);
  }
}
