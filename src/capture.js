'use strict';
// Ponte para o módulo nativo "MicoCapture" (som que toca no celular). Se ele não estiver no APK
// (ex.: o build com o módulo falhou e o CI gerou a versão só-microfone), tudo aqui vira "indisponível".

let mod = null;
try {
  // eslint-disable-next-line global-require
  const { requireOptionalNativeModule } = require('expo-modules-core');
  mod = requireOptionalNativeModule('MicoCapture');
} catch (e) {
  mod = null;
}

function available() {
  try {
    return !!mod && !!mod.isSupported();
  } catch (e) {
    return false;
  }
}

/** Pede a permissão do Android e começa a capturar. onAudio(base64), onStopped(motivo). Retorna função que para. */
async function start(onAudio, onStopped) {
  if (!available()) throw new Error('Som do celular indisponível neste aparelho/versão do app.');
  const subs = [
    mod.addListener('onAudio', (e) => onAudio(e.data)),
    mod.addListener('onStopped', (e) => onStopped(e.reason)),
  ];
  const cleanup = () => subs.forEach((s) => s && s.remove && s.remove());
  try {
    await mod.start();
  } catch (e) {
    cleanup();
    throw new Error(e && e.code === 'E_DENIED' ? 'Permissão de captura negada.' : (e && e.message) || 'Falha ao capturar.');
  }
  return () => {
    cleanup();
    try {
      mod.stop();
    } catch (e) {
      // ignore
    }
  };
}

module.exports = { available, start };
