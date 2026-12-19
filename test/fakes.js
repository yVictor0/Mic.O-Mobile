'use strict';
// WebSocket falso controlável pelos testes.
class FakeWS {
  constructor(url) {
    this.url = url;
    this.readyState = 0;
    this.sent = [];
    this.closed = false;
    FakeWS.instances.push(this);
  }
  send(d) {
    this.sent.push(d);
  }
  close() {
    this.closed = true;
    this.readyState = 3;
    if (this.onclose) this.onclose({});
  }
  // --- ações do "servidor"
  open() {
    this.readyState = 1;
    this.onopen && this.onopen({});
  }
  reply(obj) {
    this.onmessage && this.onmessage({ data: JSON.stringify(obj) });
  }
  fail() {
    this.onerror && this.onerror({});
    this.readyState = 3;
    this.onclose && this.onclose({});
  }
}
FakeWS.instances = [];
FakeWS.reset = () => {
  FakeWS.instances = [];
};
FakeWS.last = () => FakeWS.instances[FakeWS.instances.length - 1];
module.exports = { FakeWS };
