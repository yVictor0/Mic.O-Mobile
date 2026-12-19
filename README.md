# mic.o Mobile (Android)

App do celular do [mic.o](https://github.com/yVictor0/Mic.O): envia o microfone, pelo Wi-Fi, para o PC Linux.
**Não precisa de depuração USB/Wi-Fi, `adb` nem `scrcpy`** — só de estar no mesmo Wi-Fi do PC.

O PC roda o repositório [Mic.O](https://github.com/yVictor0/Mic.O) (desktop). Os dois falam o protocolo de
[PROTOCOL.md](PROTOCOL.md) e se testam mutuamente no CI.

## Instalar (sem Android Studio)

1. **Actions → Build APK → Run workflow** (leva ~5–10 min). Se aparecer "Enable Actions" (ou erro 500), tente de novo
   em alguns minutos; também confira **Settings → Actions → General → Allow all actions**.
2. Baixe **mic-o-apk** em *Artifacts* da execução e extraia o `mic-o.apk`. O tamanho aparece no resumo da execução.
   - Com uma tag (`git tag v2.0.0 && git push --tags`) o APK também vai para **Releases**.
3. Passe o APK ao celular, toque nele e permita instalar de fontes desconhecidas.

## Microfone ou som do celular
No app, escolha **O que enviar ao PC**:
- **Microfone**: sua voz vai para `Microfone_Celular` (Discord, OBS...).
- **Som do celular**: o que toca no celular (música, vídeos, jogos) sai na caixa/fone do PC. Precisa do **Android 10+**;
  o Android pede a permissão "começar a transmitir" a cada conexão e mostra uma notificação enquanto captura.
  Alguns apps bloqueiam a captura do próprio som (ligações, vídeos com DRM): nesses o PC recebe silêncio.
Para trocar de modo, desconecte, escolha o outro e conecte de novo.

> O módulo de captura é código nativo (`modules/mico-capture`, Kotlin). Se ele falhar ao compilar, o workflow gera
> automaticamente o APK só-microfone (o app esconde a opção) e avisa no resumo da execução.

## Usar

1. No PC: mic.o → aba **App** → **Ativar receptor** (mostra IP e PIN).
2. No app: o endereço já começa com **`192.168.`** — complete (ex.: `192.168.0.12`) ou toque em **Procurar PC**.
   O último IP usado fica salvo; pode editar sempre que quiser. Digite o **PIN** e toque em **Conectar**.
3. No Discord/OBS/Zoom, escolha a entrada **Microfone_Celular**.

### Não conecta?
Toque em **Testar conexão**: ele mostra em qual etapa falhou (dados → alcançar o PC → PIN) e o que fazer.
- *Ninguém respondeu*: IP errado, celular em outra rede/dados móveis, ou firewall do PC → `sudo ufw allow 8765/tcp`.
- *Recusado*: receptor desligado no PC ou porta diferente.
- Teste manual: abra `http://IP-DO-PC:8765` no navegador do celular; deve aparecer "mic.o: receptor ativo".

## Tamanho do APK
O workflow compila só **arm64-v8a** (celulares atuais) com **minify + shrink**, o que costuma cortar o APK a menos da
metade dos ~51 MB anteriores (estimativa: ~20–25 MB; o real aparece no resumo da execução). Se o APK minificado não abrir,
rode o workflow com "Reduzir o tamanho" desmarcado. React Native tem um piso de ~15–20 MB; abaixo disso só reescrevendo em Kotlin nativo.
Se o Android mostrar ~1 GB para o app, é cache/dados: *Configurações → Apps → mic.o → Armazenamento → Limpar cache*.

## Desenvolvimento
```bash
npm install --legacy-peer-deps && npx expo install --fix
npm test        # unitários + integração com o PC (usa ../Mic.O ou $MICO_DESKTOP_DIR; pula se não achar)
npx expo prebuild --platform android && cd android && ./gradlew assembleRelease   # JDK 17 + Android SDK
```
Estrutura: `src/protocol.js` (protocolo), `src/connection.js` (conexão/reconexão), `src/net.js` (busca e diagnóstico),
`src/audio.js`, `src/capture.js` (ponte para o módulo nativo), `scripts/interop-client.js` (usado pelos testes do repositório desktop). Não roda no Expo Go (módulo nativo de áudio).
