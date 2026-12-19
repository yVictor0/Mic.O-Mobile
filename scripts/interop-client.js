#!/usr/bin/env node
'use strict';
// Cliente de integração: usa o MESMO código de conexão do app (src/connection.js) contra um receptor real.
// Usado pelos testes do repositório desktop (Mic.O) e pelos testes deste repositório.
//
//   node scripts/interop-client.js --host 127.0.0.1 --port 8765 --pin 123456 [--frames 5] [--chunk 2048]
//
// Imprime uma linha JSON: {"status":"sent","frames":N,"bytes":B,"server":"mic.o 1.3.0"}
//                      ou {"status":"error","reason":"pin","message":"..."}

const { MicConnection } = require('../src/connection');

function arg(name, def) {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : def;
}

const host = arg('host', '127.0.0.1');
const port = arg('port', '8765');
const pin = arg('pin', '123456');
const frames = Number(arg('frames', '5'));
const chunk = Number(arg('chunk', '2048'));
const mode = arg('mode', 'mic');

let finished = false;
function out(obj, code) {
  if (finished) return;
  finished = true;
  console.log(JSON.stringify(obj));
  setTimeout(() => process.exit(code), 50);
}

const timeout = setTimeout(() => out({ status: 'error', reason: 'timeout', message: 'sem resposta' }, 2), 10000);

const conn = new MicConnection({
  host,
  port,
  pin,
  name: 'interop',
  mode,
  autoRetry: false,
  onStatus: async (status, info) => {
    if (status === 'live') {
      let bytes = 0;
      for (let i = 0; i < frames; i++) {
        const buf = new Uint8Array(chunk).fill((i % 250) + 1).buffer;
        if (conn.sendAudio(buf)) bytes += chunk;
        await new Promise((r) => setTimeout(r, 20));
      }
      await new Promise((r) => setTimeout(r, 300));
      clearTimeout(timeout);
      conn.stop();
      out({ status: 'sent', frames, bytes, server: info.server }, 0);
    } else if (status === 'idle' && info.error) {
      clearTimeout(timeout);
      out({ status: 'error', reason: info.reason || 'network', message: info.error }, 1);
    }
  },
});
conn.start();
