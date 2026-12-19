'use strict';
// Conexão com o mic.o no PC. Sem React Native: o WebSocket é injetável, então roda igual no celular e nos testes.

const { buildHello, parseServerMessage, friendlyError } = require('./protocol');

const NETWORK_HINT = 'Não consegui falar com o PC. Confira o endereço, o Wi-Fi e o firewall (use "Testar conexão").';

class MicConnection {
  /**
   * @param {{host:string, port:string|number, pin:string, name?:string, WebSocketImpl?:any,
   *          retryMs?:number, autoRetry?:boolean, onStatus?:(status:string, info:object)=>void}} opts
   * status: 'idle' | 'connecting' | 'live'. info: { error?, reason?, server? }
   */
  constructor(opts) {
    this.host = String(opts.host).trim();
    this.port = String(opts.port).trim();
    this.pin = opts.pin;
    this.name = opts.name || 'celular';
    this.mode = opts.mode || 'mic'; // 'mic' | 'playback'
    this.WS = opts.WebSocketImpl || globalThis.WebSocket;
    this.retryMs = opts.retryMs == null ? 2000 : opts.retryMs;
    this.autoRetry = opts.autoRetry !== false;
    this.onStatus = opts.onStatus || (() => {});
    this.status = 'idle';
    this.server = null;
    this._want = false;
    this._live = false;
    this._ws = null;
    this._timer = null;
  }

  get live() {
    return this._live;
  }

  _set(status, info) {
    this.status = status;
    this.onStatus(status, info || {});
  }

  start() {
    if (this._want) return;
    this._want = true;
    this._open();
  }

  stop() {
    this._want = false;
    this._live = false;
    clearTimeout(this._timer);
    const ws = this._ws;
    this._ws = null;
    if (ws) {
      ws._micClosed = true;
      try {
        ws.close();
      } catch (e) {
        // ignore
      }
    }
    this._set('idle', {});
  }

  /** Envia um bloco PCM (ArrayBuffer). Retorna false se não está transmitindo. */
  sendAudio(buf) {
    const ws = this._ws;
    if (!this._live || !ws || ws.readyState !== 1) return false;
    ws.send(buf);
    return true;
  }

  _open() {
    clearTimeout(this._timer);
    this._set('connecting', {});
    let ws;
    try {
      ws = new this.WS(`ws://${this.host}:${this.port}`);
    } catch (e) {
      this._want = false;
      this._set('idle', { error: 'Endereço inválido.' });
      return;
    }
    ws.binaryType = 'arraybuffer';
    this._ws = ws;
    let fatal = false;
    let error = null;
    let reason = null;

    ws.onopen = () => ws.send(buildHello({ pin: this.pin, name: this.name, mode: this.mode }));
    ws.onmessage = (e) => {
      const m = parseServerMessage(e.data);
      if (!m) return;
      if (m.type === 'ok') {
        this._live = true;
        this.server = m.server || null;
        error = null;
        this._set('live', { server: this.server });
      } else if (m.type === 'error') {
        fatal = true;
        this._want = false;
        reason = m.reason;
        error = friendlyError(m.reason);
      }
    };
    ws.onerror = () => {
      if (!fatal) error = NETWORK_HINT;
    };
    ws.onclose = () => {
      if (ws._micClosed) return;
      if (this._ws === ws) this._ws = null;
      this._live = false;
      if (this._want && !fatal && this.autoRetry) {
        this._set('connecting', { error });
        this._timer = setTimeout(() => this._open(), this.retryMs);
      } else {
        this._want = false;
        this._set('idle', { error, reason });
      }
    };
  }
}

/**
 * Teste de uma etapa: abre, autentica com o PIN e fecha (não manda áudio).
 * Resolve { ok:true, server } ou { ok:false, kind:'timeout'|'network'|'rejected'|'closed'|'invalid', reason? }.
 */
function testHandshake({ host, port, pin, name = 'teste', WebSocketImpl, timeoutMs = 4000 }) {
  const WS = WebSocketImpl || globalThis.WebSocket;
  return new Promise((resolve) => {
    let done = false;
    let ws = null;
    let timer = null;
    const finish = (r) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (ws) {
        ws._micClosed = true;
        try {
          ws.close();
        } catch (e) {
          // ignore
        }
      }
      resolve(r);
    };
    timer = setTimeout(() => finish({ ok: false, kind: 'timeout' }), timeoutMs);
    try {
      ws = new WS(`ws://${String(host).trim()}:${String(port).trim()}`);
    } catch (e) {
      finish({ ok: false, kind: 'invalid' });
      return;
    }
    ws.onopen = () => ws.send(buildHello({ pin, name }));
    ws.onmessage = (e) => {
      const m = parseServerMessage(e.data);
      if (!m) return;
      if (m.type === 'ok') finish({ ok: true, server: m.server || null });
      else finish({ ok: false, kind: 'rejected', reason: m.reason });
    };
    ws.onerror = () => finish({ ok: false, kind: 'network' });
    ws.onclose = () => finish({ ok: false, kind: 'closed' });
  });
}

module.exports = { MicConnection, testHandshake, NETWORK_HINT };
