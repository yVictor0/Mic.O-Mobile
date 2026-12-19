'use strict';
// Descoberta e diagnóstico de rede (sem módulos nativos: só fetch e WebSocket).

const { friendlyError, validateTarget } = require('./protocol');
const { testHandshake } = require('./connection');

/** GET http://host:port/ — o mic.o responde "mic.o: receptor ativo...". */
async function probeHttp(host, port, { timeoutMs = 2500, fetchImpl } = {}) {
  const doFetch = fetchImpl || globalThis.fetch;
  const ctl = new AbortController();
  const started = Date.now();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await doFetch(`http://${host}:${port}/`, { signal: ctl.signal });
    const text = await res.text();
    if (/mic\.o/i.test(text)) return { ok: true, kind: 'ok', ms: Date.now() - started };
    return { ok: false, kind: 'not-mico', detail: text.slice(0, 60) };
  } catch (e) {
    // No Android, "Network request failed" vale para recusada, bloqueada e inalcançável:
    // o tempo ajuda a distinguir (timeout = ninguém respondeu; falha rápida = recusada).
    if (ctl.signal.aborted) return { ok: false, kind: 'timeout', ms: Date.now() - started };
    return { ok: false, kind: 'refused', ms: Date.now() - started };
  } finally {
    clearTimeout(timer);
  }
}

/** Prefixos /24 para varrer, a partir do que foi digitado. */
function subnetPrefixes(hostText) {
  const m = /^\s*(\d{1,3}\.\d{1,3}\.\d{1,3})\./.exec(hostText || '');
  if (m) return [`${m[1]}.`];
  return ['192.168.0.', '192.168.1.', '192.168.15.']; // as mais comuns em roteadores domésticos
}

/** Procura PCs com o mic.o ligado. Retorna a lista de IPs encontrados. */
async function scanSubnets(prefixes, port, { concurrency = 48, timeoutMs = 700, fetchImpl, onProgress, shouldStop, first = false } = {}) {
  const targets = [];
  for (const p of prefixes) for (let i = 1; i <= 254; i++) targets.push(p + i);
  const found = [];
  let next = 0;
  let done = 0;
  async function worker() {
    while (next < targets.length && !(shouldStop && shouldStop()) && !(first && found.length)) {
      const host = targets[next++];
      const r = await probeHttp(host, port, { timeoutMs, fetchImpl });
      done++;
      if (r.ok) found.push(host);
      if (onProgress) onProgress(done, targets.length);
    }
  }
  await Promise.all(Array.from({ length: concurrency }, worker));
  return found;
}

const HINTS = {
  timeout: (port) =>
    'Ninguém respondeu. Causas comuns: IP errado, celular em outra rede (ou em dados móveis), ou firewall do PC ' +
    `bloqueando a porta ${port} (no PC: sudo ufw allow ${port}/tcp).`,
  refused: (port) =>
    `Recusado na hora. Ligue o receptor no PC (mic.o → aba App → Ativar receptor), confira a porta (${port}) ` +
    'e se o endereço é o do PC.',
  'not-mico': () => 'Algo respondeu, mas não é o mic.o. Confira a porta (padrão 8765) e o IP.',
};

/**
 * Teste de conexão em 3 etapas. Retorna [{ name, status: 'ok'|'fail'|'skip', detail? }].
 */
async function diagnose({ host, port, pin, fetchImpl, WebSocketImpl, timeoutMs = 2500 }) {
  const steps = [];
  const err = validateTarget(host, port, pin);
  steps.push({ name: 'Dados digitados', status: err ? 'fail' : 'ok', detail: err || undefined });
  if (err) {
    steps.push({ name: 'Alcançar o PC', status: 'skip' }, { name: 'Entrar com o PIN', status: 'skip' });
    return steps;
  }
  const h = host.trim();
  const p = port.trim();
  const http = await probeHttp(h, p, { timeoutMs, fetchImpl });
  if (http.ok) {
    steps.push({ name: 'Alcançar o PC', status: 'ok', detail: `respondeu em ${http.ms} ms` });
  } else {
    const hint = (HINTS[http.kind] || HINTS.timeout)(p);
    steps.push({ name: 'Alcançar o PC', status: 'fail', detail: hint });
    steps.push({ name: 'Entrar com o PIN', status: 'skip' });
    return steps;
  }
  const hs = await testHandshake({ host: h, port: p, pin, WebSocketImpl, timeoutMs: 4000 });
  if (hs.ok) {
    steps.push({ name: 'Entrar com o PIN', status: 'ok', detail: hs.server ? `PC: ${hs.server}` : 'autenticado' });
  } else if (hs.kind === 'rejected') {
    steps.push({ name: 'Entrar com o PIN', status: 'fail', detail: friendlyError(hs.reason) });
  } else {
    steps.push({
      name: 'Entrar com o PIN',
      status: 'fail',
      detail: 'O PC respondeu no HTTP, mas a conexão em tempo real (WebSocket) falhou. Atualize o mic.o no PC e o app.',
    });
  }
  return steps;
}

module.exports = { probeHttp, subnetPrefixes, scanSubnets, diagnose };
