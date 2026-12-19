# Protocolo app ⇄ mic.o (versão 2)

Este documento é idêntico nos dois repositórios: [Mic.O](https://github.com/yVictor0/Mic.O) (PC) e
[Mic.O-Mobile](https://github.com/yVictor0/Mic.O-Mobile) (app). Mudou o protocolo? Aumente `PROTOCOL_VERSION`
(desktop, `core/constants.py`) e `PROTOCOL` (app, `src/protocol.js`) e atualize os dois arquivos.

## Transporte
WebSocket em texto + binário, sobre TCP, porta padrão **8765**, sem TLS (rede local). O app **não usa ADB nem
depuração Wi-Fi**: só precisa alcançar o IP do PC na mesma rede.

`GET /` (HTTP simples) responde `mic.o: receptor ativo...` — o app usa isso em "Procurar PC" e "Testar conexão".

## Handshake
1. Cliente → servidor (texto JSON):
   `{"type":"hello","proto":2,"pin":"123456","rate":16000,"channels":1,"name":"Pixel 7","mode":"mic"}`
   - `mode`: `"mic"` (padrão se ausente) → o áudio vai ao microfone virtual `Microfone_Celular`;
     `"playback"` → o áudio (som que toca no celular, normalmente 48000 Hz estéreo) toca na saída padrão do PC.
2. Servidor → cliente:
   - sucesso: `{"type":"ok","proto":2,"server":"mic.o 1.4.0","mode":"mic"}`
   - falha (e fecha): `{"type":"error","reason":"..."}` com `reason` em:
     `pin` (PIN errado) · `locked` (5 erros → 30 s de bloqueio) · `bad_hello` · `sink` (microfone virtual ausente) ·
     `proto` (o cliente pede um protocolo mais novo que o servidor suporta)
3. Depois do `ok`, o cliente envia **quadros binários** PCM `s16le` no formato anunciado (padrão 16 kHz mono).

## Regras
- Um cliente por vez; um novo cliente substitui o anterior.
- O servidor fecha conexões sem dados por 15 s.
- O cliente reconecta sozinho após queda de rede, mas **não** após `error` (PIN etc.).
- `proto` ausente ou 1 = cliente antigo: aceito, sempre em modo `mic`.
- v2 só acrescentou `mode`; trocar de modo = reconectar com outro `mode`.

## Testes de conexão entre os repositórios
- Desktop → `python -m mic_o.tools.echo_receiver --pin P --port 0` (receptor que só conta bytes).
- App → `node scripts/interop-client.js --host H --port P --pin PIN` (mesmo código de conexão do app).
- Cada repositório roda os dois lados: `tests/test_interop_mobile.py` (desktop) e `test/interop.test.js` (app).
