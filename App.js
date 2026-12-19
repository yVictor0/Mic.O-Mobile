import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  KeyboardAvoidingView,
  PermissionsAndroid,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
  useColorScheme,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import AsyncStorage from '@react-native-async-storage/async-storage';
import LiveAudioStream from 'react-native-live-audio-stream';

import { b64ToBytes, levelOf } from './src/audio';
import { DEFAULT_HOST, DEFAULT_PORT, splitHostPort, validateTarget } from './src/protocol';
import { MicConnection } from './src/connection';
import * as capture from './src/capture';
import { diagnose, scanSubnets, subnetPrefixes } from './src/net';

const GREEN = '#22c55e';
const RED = '#ef4444';
const BLUE = '#3b82f6';
const AMBER = '#f59e0b';
const DARK = { bg: '#0f1215', card: '#181c21', border: '#262c33', text: '#e8eaed', muted: '#8b929c', input: '#101419' };
const LIGHT = { bg: '#f3f5f7', card: '#ffffff', border: '#e1e5ea', text: '#16191d', muted: '#6a737d', input: '#f3f5f7' };

const STORE_KEY = 'mic-o-settings-v2';
const DEVICE = (Platform.constants && Platform.constants.Model) || 'Android';
const KEEP_AWAKE_TAG = 'mic-o';

export default function App() {
  const scheme = useColorScheme();
  const c = scheme === 'light' ? LIGHT : DARK;
  const s = makeStyles(c);

  // O IP já começa com o padrão de rede doméstica ("192.168."); dá para editar e o último usado fica salvo.
  const [host, setHost] = useState(DEFAULT_HOST);
  const [port, setPort] = useState(DEFAULT_PORT);
  const [pin, setPin] = useState('');
  const [denoise, setDenoise] = useState(false);
  const [mode, setMode] = useState('mic'); // 'mic' = microfone | 'playback' = som do celular
  const canPlayback = capture.available();
  const [muted, setMuted] = useState(false);
  const [status, setStatus] = useState('idle'); // idle | connecting | live
  const [msg, setMsg] = useState('');
  const [server, setServer] = useState('');
  const [level, setLevel] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(''); // '' | 'scan' | 'test'
  const [scanInfo, setScanInfo] = useState('');
  const [steps, setSteps] = useState([]);

  const connRef = useRef(null);
  const micOnRef = useRef(false);
  const stopCaptureRef = useRef(null);
  const mutedRef = useRef(false);
  const stopScanRef = useRef(false);
  const lastLevelAt = useRef(0);
  const cfgRef = useRef({});
  cfgRef.current = { host, port, pin, denoise, mode };
  mutedRef.current = muted;

  // ---- configurações salvas -------------------------------------------------
  useEffect(() => {
    (async () => {
      try {
        const raw = await AsyncStorage.getItem(STORE_KEY);
        if (raw) {
          const v = JSON.parse(raw);
          if (v.host) setHost(v.host);
          if (v.port) setPort(String(v.port));
          if (v.pin) setPin(v.pin);
          if (typeof v.denoise === 'boolean') setDenoise(v.denoise);
          if (v.mode === 'playback') setMode('playback');
        }
      } catch (e) {
        // sem configuração salva: usa os padrões
      }
      setLoaded(true);
    })();
  }, []);

  useEffect(() => {
    if (!loaded) return;
    AsyncStorage.setItem(STORE_KEY, JSON.stringify({ host, port, pin, denoise, mode })).catch(() => {});
  }, [loaded, host, port, pin, denoise, mode]);

  // ---- áudio (microfone ou som do celular) ---------------------------------------
  const pushAudio = (b64) => {
    const conn = connRef.current;
    if (!conn || !conn.live) return;
    const bytes = b64ToBytes(b64);
    const now = Date.now();
    if (now - lastLevelAt.current > 100) {
      lastLevelAt.current = now;
      setLevel(mutedRef.current ? 0 : levelOf(bytes));
    }
    if (mutedRef.current) bytes.fill(0); // mudo = silêncio (mantém o fluxo vivo)
    conn.sendAudio(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  };
  const pushAudioRef = useRef(pushAudio);
  pushAudioRef.current = pushAudio;

  useEffect(() => {
    // ouvinte registrado uma única vez; só envia enquanto a conexão está "live"
    const sub = LiveAudioStream.on('data', (b64) => pushAudioRef.current(b64));
    return () => {
      try {
        if (sub && sub.remove) sub.remove();
      } catch (e) {
        // ignore
      }
    };
  }, []);

  const startMic = useCallback(() => {
    if (micOnRef.current || cfgRef.current.mode === 'playback') return; // no modo "som do celular" quem captura é o módulo nativo
    LiveAudioStream.init({
      sampleRate: 16000,
      channels: 1,
      bitsPerSample: 16,
      audioSource: cfgRef.current.denoise ? 7 : 6, // 7 = comunicação (cancela ruído/eco), 6 = voz crua
      bufferSize: 2048,
    });
    LiveAudioStream.start();
    micOnRef.current = true;
    activateKeepAwakeAsync(KEEP_AWAKE_TAG).catch(() => {});
  }, []);

  const stopMic = useCallback(() => {
    if (stopCaptureRef.current) {
      stopCaptureRef.current();
      stopCaptureRef.current = null;
      deactivateKeepAwake(KEEP_AWAKE_TAG);
      setLevel(0);
    }
    if (!micOnRef.current) return;
    try {
      LiveAudioStream.stop();
    } catch (e) {
      // ignore
    }
    micOnRef.current = false;
    deactivateKeepAwake(KEEP_AWAKE_TAG);
    setLevel(0);
  }, []);

  // ---- conexão ---------------------------------------------------------------
  const disconnect = useCallback(() => {
    if (connRef.current) connRef.current.stop();
    connRef.current = null;
    stopMic();
    setStatus('idle');
    setServer('');
  }, [stopMic]);

  useEffect(
    () => () => {
      stopScanRef.current = true;
      disconnect();
    },
    [disconnect]
  );

  const ensureMicPermission = async () => {
    if (Platform.OS !== 'android') return true;
    const res = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO, {
      title: 'Microfone',
      message: 'O mic.o precisa do microfone para enviar sua voz ao PC.',
      buttonPositive: 'Permitir',
      buttonNegative: 'Negar',
    });
    return res === PermissionsAndroid.RESULTS.GRANTED;
  };

  const onPress = async () => {
    if (connRef.current) {
      disconnect();
      setMsg('');
      return;
    }
    const err = validateTarget(host, port, pin);
    if (err) {
      setMsg(err);
      return;
    }
    if (!(await ensureMicPermission())) {
      setMsg('Sem permissão do microfone. Libere em Configurações → Apps → mic.o.');
      return;
    }
    setMsg('');
    setSteps([]);
    if (mode === 'playback') {
      try {
        // o Android mostra o pedido "começar a transmitir?"; sem ele não há como ouvir o som do celular
        stopCaptureRef.current = await capture.start(
          (b64) => pushAudioRef.current(b64),
          (reason) => {
            disconnect();
            setMsg(reason || 'A captura do som foi encerrada.');
          }
        );
        activateKeepAwakeAsync(KEEP_AWAKE_TAG).catch(() => {});
      } catch (e) {
        setMsg(e.message);
        return;
      }
    }
    const conn = new MicConnection({
      host,
      port,
      pin,
      mode,
      name: DEVICE,
      onStatus: (st, info) => {
        if (connRef.current !== conn) return;
        setStatus(st);
        if (st === 'live') {
          setMsg('');
          setServer(info.server || '');
          startMic();
        } else {
          setServer('');
          stopMic();
          if (info.error) setMsg(info.error);
          if (st === 'idle') connRef.current = null;
        }
      },
    });
    connRef.current = conn;
    conn.start();
  };

  // ---- achar o PC / testar -----------------------------------------------------
  const onScan = async () => {
    if (busy === 'scan') {
      stopScanRef.current = true;
      return;
    }
    stopScanRef.current = false;
    setBusy('scan');
    setMsg('');
    setSteps([]);
    setScanInfo('Procurando…');
    try {
      const found = await scanSubnets(subnetPrefixes(host), port.trim() || DEFAULT_PORT, {
        first: true,
        shouldStop: () => stopScanRef.current,
        onProgress: (d, t) => setScanInfo(`Procurando… ${Math.round((d / t) * 100)}%`),
      });
      if (found.length) {
        setHost(found[0]);
        setScanInfo(`Encontrei o mic.o em ${found[0]}`);
      } else if (stopScanRef.current) {
        setScanInfo('Busca cancelada.');
      } else {
        setScanInfo('Não achei. Ative o receptor no PC, confira o Wi-Fi e o firewall (use “Testar conexão”).');
      }
    } catch (e) {
      setScanInfo('Falha na busca.');
    }
    setBusy('');
  };

  const onTest = async () => {
    if (busy) return;
    setBusy('test');
    setMsg('');
    setScanInfo('');
    setSteps([]);
    try {
      setSteps(await diagnose({ host, port, pin }));
    } catch (e) {
      setMsg('O teste falhou de forma inesperada.');
    }
    setBusy('');
  };

  const onHostChange = (t) => {
    const hp = splitHostPort(t); // aceita colar "192.168.0.12:8765"
    if (hp) {
      setHost(hp.host);
      setPort(hp.port);
    } else {
      setHost(t);
    }
  };

  const onHostBlur = () => {
    if (!host.trim()) setHost(DEFAULT_HOST); // campo vazio volta ao padrão
  };

  const active = status !== 'idle';
  const statusText =
    status === 'live' ? (muted ? 'Conectado — mudo' : mode === 'playback' ? 'Enviando o som do celular' : 'Transmitindo para o PC') : status === 'connecting' ? 'Conectando…' : 'Desconectado';
  const statusColor = status === 'live' ? (muted ? BLUE : GREEN) : status === 'connecting' ? AMBER : c.muted;

  return (
    <KeyboardAvoidingView style={s.root} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <StatusBar style={scheme === 'light' ? 'dark' : 'light'} />
      <ScrollView contentContainerStyle={s.scroll} keyboardShouldPersistTaps="handled">
        <View style={s.header}>
          <View style={s.logo}>
            <Text style={s.logoText}>🎙</Text>
          </View>
          <View>
            <Text style={s.title}>mic.o</Text>
            <Text style={s.muted}>Seu celular como microfone do PC</Text>
          </View>
        </View>

        <View style={s.card}>
          <Text style={s.cardTitle}>CONEXÃO</Text>
          <Text style={s.label}>Endereço do PC</Text>
          <TextInput
            style={s.input}
            value={host}
            onChangeText={onHostChange}
            onBlur={onHostBlur}
            placeholder={DEFAULT_HOST + '0.12'}
            placeholderTextColor={c.muted}
            keyboardType="numbers-and-punctuation"
            autoCapitalize="none"
            autoCorrect={false}
            editable={!active}
          />
          <View style={s.row}>
            <View style={{ flex: 1 }}>
              <Text style={s.label}>Porta</Text>
              <TextInput
                style={s.input}
                value={port}
                onChangeText={setPort}
                keyboardType="number-pad"
                maxLength={5}
                placeholderTextColor={c.muted}
                editable={!active}
              />
            </View>
            <View style={{ width: 12 }} />
            <View style={{ flex: 1 }}>
              <Text style={s.label}>PIN</Text>
              <TextInput
                style={s.input}
                value={pin}
                onChangeText={(t) => setPin(t.replace(/\D/g, ''))}
                keyboardType="number-pad"
                maxLength={6}
                placeholder="000000"
                placeholderTextColor={c.muted}
                editable={!active}
              />
            </View>
          </View>
          <Text style={s.hint}>No PC: abra o mic.o → aba App → “Ativar receptor”. Só precisa do mesmo Wi-Fi; não usa depuração USB/Wi-Fi.</Text>

          <Text style={s.label}>O que enviar ao PC</Text>
          <View style={s.segment}>
            {[
              ['mic', 'Microfone'],
              ['playback', 'Som do celular'],
            ].map(([key, label]) => {
              const disabled = key === 'playback' && !canPlayback;
              const on = mode === key;
              return (
                <Pressable
                  key={key}
                  disabled={active || disabled}
                  onPress={() => setMode(key)}
                  style={[s.segBtn, on && { backgroundColor: key === 'mic' ? GREEN : BLUE }, disabled && { opacity: 0.4 }]}
                >
                  <Text style={[s.segText, on && { color: '#fff' }]}>{label}</Text>
                </Pressable>
              );
            })}
          </View>
          <Text style={s.hint}>
            {mode === 'mic'
              ? 'Sua voz vai para o microfone virtual do PC (Microfone_Celular).'
              : 'O som que toca no celular sai na caixa/fone do PC. O Android vai pedir uma permissão ao conectar.'}
            {!canPlayback ? ' (“Som do celular” precisa do Android 10+ e do APK com o módulo de captura.)' : ''}
          </Text>

          <View style={s.btnRow}>
            <Pressable style={s.btnSecondary} onPress={onScan} disabled={active || busy === 'test'}>
              <Text style={s.btnSecondaryText}>{busy === 'scan' ? 'Parar busca' : 'Procurar PC'}</Text>
            </Pressable>
            <Pressable style={s.btnSecondary} onPress={onTest} disabled={active || busy !== ''}>
              <Text style={s.btnSecondaryText}>{busy === 'test' ? 'Testando…' : 'Testar conexão'}</Text>
            </Pressable>
          </View>
          {!!scanInfo && <Text style={s.hint}>{scanInfo}</Text>}
          {steps.map((st) => (
            <View key={st.name} style={s.stepRow}>
              <Text style={[s.stepIcon, { color: st.status === 'ok' ? GREEN : st.status === 'fail' ? RED : c.muted }]}>
                {st.status === 'ok' ? '✔' : st.status === 'fail' ? '✘' : '–'}
              </Text>
              <View style={{ flex: 1 }}>
                <Text style={s.stepName}>{st.name}</Text>
                {!!st.detail && <Text style={s.stepDetail}>{st.detail}</Text>}
              </View>
            </View>
          ))}
        </View>

        <View style={s.card}>
          <Text style={s.cardTitle}>ESTADO</Text>
          <View style={s.statusRow}>
            <View style={[s.dot, { backgroundColor: statusColor }]} />
            <Text style={s.status}>{statusText}</Text>
          </View>
          {!!server && <Text style={s.hint}>PC: {server}</Text>}
          <View style={s.meter}>
            <View style={[s.meterFill, { width: `${Math.round(level * 100)}%`, backgroundColor: GREEN }]} />
          </View>
          {!!msg && <Text style={s.error}>{msg}</Text>}

          <Pressable
            onPress={onPress}
            style={({ pressed }) => [s.button, { backgroundColor: active ? RED : GREEN, opacity: pressed ? 0.85 : 1 }]}
          >
            <Text style={s.buttonText}>{active ? 'Desconectar' : 'Conectar'}</Text>
          </Pressable>

          <View style={s.switchRow}>
            <Text style={s.switchLabel}>Mudo</Text>
            <Switch value={muted} onValueChange={setMuted} trackColor={{ true: BLUE }} />
          </View>
          <View style={s.switchRow}>
            <View style={{ flex: 1, paddingRight: 12 }}>
              <Text style={s.switchLabel}>Reduzir ruído</Text>
              <Text style={s.hint}>Só no modo Microfone; vale na próxima conexão.</Text>
            </View>
            <Switch value={denoise} onValueChange={setDenoise} trackColor={{ true: GREEN }} disabled={active || mode === 'playback'} />
          </View>
        </View>

        <Text style={[s.hint, { textAlign: 'center', marginTop: 4 }]}>
          Mantenha o app aberto e a tela ligada enquanto estiver usando o microfone.
        </Text>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function makeStyles(c) {
  return StyleSheet.create({
    root: { flex: 1, backgroundColor: c.bg },
    scroll: { padding: 18, paddingTop: 54, gap: 14 },
    header: { flexDirection: 'row', alignItems: 'center', gap: 14, marginBottom: 4 },
    logo: { width: 52, height: 52, borderRadius: 14, backgroundColor: '#1bb851', alignItems: 'center', justifyContent: 'center' },
    logoText: { fontSize: 26 },
    title: { fontSize: 26, fontWeight: '800', color: c.text },
    muted: { color: c.muted, fontSize: 13 },
    card: { backgroundColor: c.card, borderColor: c.border, borderWidth: 1, borderRadius: 18, padding: 18, gap: 8 },
    cardTitle: { color: c.muted, fontSize: 12, fontWeight: '700', letterSpacing: 0.8, marginBottom: 2 },
    label: { color: c.muted, fontSize: 13, marginTop: 4 },
    input: {
      backgroundColor: c.input,
      borderColor: c.border,
      borderWidth: 1,
      borderRadius: 12,
      paddingHorizontal: 14,
      paddingVertical: 12,
      fontSize: 17,
      color: c.text,
    },
    row: { flexDirection: 'row' },
    hint: { color: c.muted, fontSize: 12.5, marginTop: 2 },
    statusRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    dot: { width: 12, height: 12, borderRadius: 6 },
    status: { color: c.text, fontSize: 19, fontWeight: '700' },
    meter: { height: 8, borderRadius: 4, backgroundColor: c.input, overflow: 'hidden', marginTop: 4 },
    meterFill: { height: 8, borderRadius: 4 },
    error: { color: RED, fontSize: 14, marginTop: 2 },
    button: { borderRadius: 14, paddingVertical: 16, alignItems: 'center', marginTop: 10 },
    buttonText: { color: '#fff', fontSize: 18, fontWeight: '800' },
    switchRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 8 },
    switchLabel: { color: c.text, fontSize: 16 },
    btnRow: { flexDirection: 'row', gap: 10, marginTop: 6 },
    btnSecondary: { flex: 1, borderRadius: 12, paddingVertical: 12, alignItems: 'center', borderWidth: 1, borderColor: c.border, backgroundColor: c.input },
    btnSecondaryText: { color: c.text, fontSize: 15, fontWeight: '700' },
    stepRow: { flexDirection: 'row', gap: 8, marginTop: 4 },
    stepIcon: { width: 20, fontSize: 15, fontWeight: '800' },
    stepName: { color: c.text, fontSize: 14.5, fontWeight: '600' },
    stepDetail: { color: c.muted, fontSize: 13, marginTop: 1 },
    segment: { flexDirection: 'row', backgroundColor: c.input, borderRadius: 12, borderWidth: 1, borderColor: c.border, padding: 3, marginTop: 2 },
    segBtn: { flex: 1, paddingVertical: 10, borderRadius: 9, alignItems: 'center' },
    segText: { color: c.muted, fontSize: 14.5, fontWeight: '700' },
    linkText: { color: BLUE, fontSize: 13, fontWeight: '600', marginTop: 4 },
  });
}
