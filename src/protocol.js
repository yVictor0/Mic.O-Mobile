'use strict';
// Protocolo app <-> mic.o (PC). Especificação: PROTOCOL.md (idêntica nos dois repositórios).

const PROTOCOL = 2; // v2 = campo "mode" (mic | playback); o PC aceita clientes v1 como mic
const DEFAULT_PORT = '8765';
const DEFAULT_HOST = '192.168.'; // IP padrão: já vem preenchido; o usuário completa ou troca
const RATE = 16000;
const MODES = {
  mic: { rate: 16000, channels: 1 }, // microfone do celular -> Microfone_Celular
  playback: { rate: 48000, channels: 2 }, // som que toca no celular -> saída de áudio do PC
};

const ERRORS = {
  pin: 'PIN incorreto. Confira o PIN na aba App do mic.o no PC.',
  locked: 'Muitas tentativas erradas. Aguarde 30 segundos.',
  bad_hello: 'O PC não entendeu a conexão. Atualize o mic.o no PC.',
  sink: 'O PC está sem o microfone virtual. Ative-o no mic.o.',
  proto: 'O mic.o do PC está desatualizado. Atualize o programa no PC.',
};

function friendlyError(reason) {
  return ERRORS[reason] || `Erro do PC: ${reason}`;
}

function buildHello({ pin, name, mode = 'mic', rate, channels }) {
  const m = MODES[mode] || MODES.mic;
  return JSON.stringify({
    type: 'hello',
    proto: PROTOCOL,
    pin: String(pin).trim(),
    rate: rate || m.rate,
    channels: channels || m.channels,
    name,
    mode: MODES[mode] ? mode : 'mic',
  });
}

/** Texto do servidor -> objeto ({type:'ok'|'error', ...}) ou null se inválido. */
function parseServerMessage(text) {
  if (typeof text !== 'string') return null;
  try {
    const m = JSON.parse(text);
    return m && typeof m === 'object' && typeof m.type === 'string' ? m : null;
  } catch (e) {
    return null;
  }
}

/** Valida IP/host, porta e PIN digitados. Retorna mensagem de erro ou null. */
function validateTarget(host, port, pin) {
  const h = (host || '').trim();
  if (!h || h === DEFAULT_HOST) return 'Complete o endereço do PC (ex.: 192.168.0.12). Ele aparece na aba App do mic.o.';
  if (!/^[A-Za-z0-9.\-]+$/.test(h)) return 'Endereço inválido. Use só o IP, por exemplo 192.168.0.12.';
  if (/^\d+(\.\d+){0,2}\.?$/.test(h) && h.split('.').filter(Boolean).length < 4) {
    return 'Endereço incompleto. Faltam números (ex.: 192.168.0.12).';
  }
  const p = Number((port || '').trim());
  if (!Number.isInteger(p) || p < 1 || p > 65535) return 'Porta inválida.';
  if (!/^\d{6}$/.test((pin || '').trim())) return 'O PIN tem 6 dígitos.';
  return null;
}

/** Se o usuário colar "192.168.0.12:8765", separa host e porta. */
function splitHostPort(text) {
  const m = /^\s*([A-Za-z0-9.\-]+):(\d{1,5})\s*$/.exec(text || '');
  return m ? { host: m[1], port: m[2] } : null;
}

module.exports = {
  PROTOCOL,
  DEFAULT_PORT,
  DEFAULT_HOST,
  RATE,
  MODES,
  friendlyError,
  buildHello,
  parseServerMessage,
  validateTarget,
  splitHostPort,
};
