import test from 'node:test';
import assert from 'node:assert/strict';
import { Game, TUNE } from './game.js';

const DT = 1 / 20;
function race(voices) {
  const g = new Game();
  for (const id of Object.keys(voices)) g.add(id, id);
  g.start();
  let now = 1e6;
  for (let t = 0; t < 100 && g.phase !== 'results'; t += DT) {
    now += DT * 1000;
    for (const [id, f] of Object.entries(voices)) g.setLevel(id, f(t), now);
    g.tick(DT, now);
  }
  return g;
}
const get = (g, id) => g.players.get(id);

test('громче значит быстрее', () => {
  assert.equal(get(race({ quiet: () => 0.4, loud: () => 0.9 }), 'loud').place, 1);
});
test('при равной громкости выигрывает крик без пауз', () => {
  const g = race({ gasps: (t) => (t % 1 < 0.7 ? 0.8 : 0), long: () => 0.8 });
  assert.equal(get(g, 'long').place, 1);
  assert.equal(g.results().long.name, 'long');
});
test('молчащая голова стоит, заезд кончается по таймеру', () => {
  const g = race({ mute: () => 0.03, loud: () => 1 });
  assert.equal(get(g, 'mute').dist, 0);
  assert.equal(g.phase, 'results');
  assert.ok(g.time <= g.duration + DT);
});
test('крик с передышками доезжает почти до финиша, непрерывный успевает', () => {
  const g = race({ normal: (t) => (t % 4 < 3 ? 0.75 : 0), super: () => 0.95 });
  assert.ok(get(g, 'super').finish !== null);
  assert.ok(get(g, 'normal').dist / g.track > 0.6, String(get(g, 'normal').dist / g.track));
});
test('крик на красных огнях не даёт форы', () => {
  const g = new Game();
  g.add('a', 'a'); g.start();
  for (let i = 0; i < 80; i++) { g.setLevel('a', 1, i * 50); g.tick(DT, i * 50); }
  assert.equal(g.phase, 'countdown');
  assert.equal(get(g, 'a').dist + get(g, 'a').hold, 0);
});
test('пропала связь: громкость не залипает', () => {
  const g = new Game();
  g.add('a', 'a'); g.setLevel('a', 1, 1000); g.tick(DT, 1000 + TUNE.staleMs + 1);
  assert.equal(get(g, 'a').level, 0);
});
test('одинаковые имена нумеруются, лишние и мусор отбрасываются', () => {
  const g = new Game();
  for (const id of ['a', 'b', 'c']) g.add(id, 'Саша');
  assert.deepEqual([...g.players.values()].map((p) => p.name), ['Саша', 'Саша 2', 'Саша 3']);
  for (const v of ['1', NaN, Infinity, null, {}]) g.setLevel('a', v, 0);
  assert.equal(get(g, 'a').level, 0);
  for (let i = 0; i < 400; i++) g.add(`p${i}`, 'x');
  assert.equal(g.players.size, TUNE.maxPlayers);
});
test('кто отключился до старта, в заезд не попадает', () => {
  const g = new Game();
  g.add('a', 'a'); g.add('b', 'b'); get(g, 'b').online = false;
  g.start();
  assert.equal(g.racers().length, 1);
});
