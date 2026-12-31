// Телефон даёт доступ к микрофону только странице с https, а http://192.168.x.x не подходит.
// Поэтому локальная игра на время вечеринки получает публичный https-адрес.
// Сначала Cloudflare Quick Tunnel, если не вышло: localhost.run через обычный ssh. Аккаунты не нужны.
import { spawn } from 'node:child_process';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let child = null;
let onLost = () => {};

export async function openTunnel(port, lost) {
  const order = process.env.TUNNEL ? [process.env.TUNNEL] : ['cloudflare', 'ssh'];
  for (const name of order) {
    try {
      const url = await (name === 'ssh' ? viaSsh(port) : viaCloudflare(port));
      if (await reachable(url)) { onLost = lost; return url; }
      console.log(`  ${name}: адрес получен, но не отвечает, пробую другой способ`);
    } catch (e) {
      console.log(`  ${name}: не получилось (${e.message})`);
    }
    child?.kill();
  }
  return null;
}

async function viaCloudflare(port) {
  const { bin, install } = await import('cloudflared');
  await limit(install(bin, {}), 90e3, 'не скачался cloudflared');
  return run(bin, ['tunnel', '--no-autoupdate', '--url', `http://localhost:${port}`],
    /https:\/\/(?!api\.)[a-z0-9-]+\.trycloudflare\.com/);
}

function viaSsh(port) {
  return run('ssh', [
    '-T', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=accept-new', '-o', 'ServerAliveInterval=20',
    '-o', 'ExitOnForwardFailure=yes', '-R', `80:localhost:${port}`, 'nokey@localhost.run',
  ], /https:\/\/[a-z0-9-]+\.(?:lhr\.life|localhost\.run|lhr\.rocks)/);
}

function run(cmd, args, re) {
  const proc = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
  child = proc;
  return limit(new Promise((resolve, reject) => {
    let tail = '';
    const read = (chunk) => {
      tail = (tail + chunk).slice(-4000);
      const m = tail.match(re);
      if (m) resolve(m[0]);
    };
    proc.stdout.on('data', read);
    proc.stderr.on('data', read);
    proc.on('error', reject);
    proc.on('exit', (code) => {
      reject(new Error(`процесс завершился, код ${code}`));
      if (proc === child) onLost(`код ${code}`);
    });
  }), 30e3, 'нет ответа за 30 секунд');
}

// Свежему адресу нужно несколько секунд, чтобы разойтись по DNS.
async function reachable(url) {
  await wait(4000);
  for (let i = 0; i < 12; i++) {
    try {
      const r = await fetch(`${url}/health`, { signal: AbortSignal.timeout(5000) });
      if (r.ok && (await r.text()) === 'or-ralli') return true;
    } catch { /* ещё не поднялся */ }
    await wait(2000);
  }
  return false;
}

function limit(promise, ms, text) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(text)), ms); }),
  ]).finally(() => clearTimeout(timer));
}

const stop = () => { onLost = () => {}; child?.kill(); };
process.on('exit', stop);
for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, () => { stop(); process.exit(0); });
