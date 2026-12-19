'use strict';
// Integração REAL: sobe o receptor de teste do repositório desktop (Mic.O) e conecta com o código do app.
// Pula se o repositório desktop / python3 não estiver disponível (MICO_DESKTOP_DIR ou ../Mic.O).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { MicConnection } = require('../src/connection');
const { diagnose } = require('../src/net');

const desktop = path.resolve(process.env.MICO_DESKTOP_DIR || path.join(__dirname, '..', '..', 'Mic.O'));
const py = process.env.PYTHON || 'python3';
const hasDesktop = fs.existsSync(path.join(desktop, 'src', 'mic_o', 'tools', 'echo_receiver.py'));
const hasPy = !spawnSync(py, ['--version']).error;
const skip = !hasDesktop || !hasPy ? 'repositório desktop (Mic.O) ou python3 não encontrado' : false;

function startReceiver(pin) {
  return new Promise((resolve, reject) => {
    const p = spawn(py, ['-m', 'mic_o.tools.echo_receiver', '--pin', pin, '--port', '0'], {
      env: { ...process.env, PYTHONPATH: path.join(desktop, 'src') },
    });
    let buf = '';
    const events = [];
    const t = setTimeout(() => reject(new Error('receptor não iniciou')), 10000);
    p.stdout.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        try {
          const ev = JSON.parse(line);
          events.push(ev);
          if (ev.event === 'listening') {
            clearTimeout(t);
            resolve({ p, port: Number(ev.detail), events, getSummary: () => events.find((e) => e.event === 'summary') });
          }
        } catch (e) {
          // ignora linhas que não são JSON
        }
      }
    });
    p.on('error', reject);
  });
}

async function stopReceiver(rx) {
  rx.p.stdin.end();
  await new Promise((r) => rx.p.on('close', r));
  return rx.getSummary();
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('app -> mic.o real: PIN certo entrega áudio e mostra a versão do PC', { skip }, async () => {
  const rx = await startReceiver('123456');
  let server = null;
  const conn = new MicConnection({
    host: '127.0.0.1',
    port: rx.port,
    pin: '123456',
    autoRetry: false,
    onStatus: (s, i) => {
      if (s === 'live') server = i.server;
    },
  });
  conn.start();
  for (let i = 0; i < 100 && !conn.live; i++) await sleep(50);
  assert.ok(conn.live, 'deveria ficar live');
  assert.match(server, /^mic\.o \d/);
  for (let i = 0; i < 5; i++) conn.sendAudio(new Uint8Array(2048).fill(7).buffer);
  await sleep(300);
  conn.stop();
  await sleep(200);
  const sum = await stopReceiver(rx);
  assert.strictEqual(sum.bytes, 5 * 2048);
  assert.deepStrictEqual(sum.formats, [[16000, 1]]);
});

test('app -> mic.o real: PIN errado é recusado com motivo "pin"', { skip }, async () => {
  const rx = await startReceiver('123456');
  let last = null;
  const conn = new MicConnection({
    host: '127.0.0.1',
    port: rx.port,
    pin: '000000',
    autoRetry: false,
    onStatus: (s, i) => {
      if (s === 'idle') last = i;
    },
  });
  conn.start();
  for (let i = 0; i < 100 && !last; i++) await sleep(50);
  assert.strictEqual(last.reason, 'pin');
  await stopReceiver(rx);
});

test('"Testar conexão" contra o mic.o real: tudo ok / PIN errado / porta errada', { skip }, async () => {
  const rx = await startReceiver('654321');
  const ok = await diagnose({ host: '127.0.0.1', port: String(rx.port), pin: '654321' });
  assert.deepStrictEqual(ok.map((s) => s.status), ['ok', 'ok', 'ok']);
  assert.match(ok[2].detail, /mic\.o/);

  const bad = await diagnose({ host: '127.0.0.1', port: String(rx.port), pin: '111111' });
  assert.deepStrictEqual(bad.map((s) => s.status), ['ok', 'ok', 'fail']);
  assert.match(bad[2].detail, /PIN/);

  const wrong = await diagnose({ host: '127.0.0.1', port: String(rx.port + 1), pin: '654321' });
  assert.strictEqual(wrong[1].status, 'fail');
  await stopReceiver(rx);
});

test('app -> mic.o real: modo playback (som do celular) é aceito em 48 kHz estéreo', { skip }, async () => {
  const rx = await startReceiver('123456');
  let server = null;
  const conn = new MicConnection({
    host: '127.0.0.1',
    port: rx.port,
    pin: '123456',
    mode: 'playback',
    autoRetry: false,
    onStatus: (s, i) => {
      if (s === 'live') server = i.server;
    },
  });
  conn.start();
  for (let i = 0; i < 100 && !conn.live; i++) await sleep(50);
  assert.ok(conn.live);
  for (let i = 0; i < 4; i++) conn.sendAudio(new Uint8Array(4096).fill(3).buffer);
  await sleep(300);
  conn.stop();
  await sleep(200);
  const sum = await stopReceiver(rx);
  assert.strictEqual(sum.bytes, 4 * 4096);
  assert.deepStrictEqual(sum.formats, [[48000, 2]]);
  assert.ok(rx.events.some((e) => e.event === 'mode' && e.detail === 'playback'));
});
