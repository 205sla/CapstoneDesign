import express from 'express';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { WebSocketServer } from 'ws';
import { PrintBroker } from './print-broker.mjs';
import { LiveSession, validateApiKey } from './live-session.mjs';
import { NativeLiveSession } from './native-live-session.mjs';
import { Test1016VoiceSession } from './test1016-voice-session.mjs';
import { attachNativeController } from './native-controller.mjs';
import { CoordinatorRuntime } from './coordinator/runtime.mjs';
import { GameplayDiagnostics, diagnosticEmitter, diagnosticCode, diagnosticSourceHashes } from './diagnostics.mjs';

export function createDemoServer({ port = 3000, timeoutMs = 5000, env = process.env,
  actionModel = null, diagnostics = null, typedVoiceFactory = undefined,
  sessionFactory = (options) => new LiveSession(options),
  nativeSessionFactory = options => options.env.COORD_TEST1016_TURNS === '1' && options.env.COORDINATOR_MODE === 'unreal' && options.env.COORD_COOPERATIVE_PLAY === '1'
    ? new Test1016VoiceSession(options) : new NativeLiveSession(options) } = {}) {
  const configuration = { LIVE_MODEL: env.LIVE_MODEL, RESPONSES_MODEL: env.RESPONSES_MODEL,
    COORDINATOR_MODE: env.COORDINATOR_MODE, COORD_TEST1016_TURNS:env.COORD_TEST1016_TURNS, COORD_COOPERATIVE_PLAY:env.COORD_COOPERATIVE_PLAY, COMMAND_TRANSCRIPTION_MODEL: env.COMMAND_TRANSCRIPTION_MODEL,
    COMMAND_TRANSCRIPTION_DELAY: env.COMMAND_TRANSCRIPTION_DELAY,
    ...Object.fromEntries(['COMMAND_TRANSCRIPTION_STREAM_AUDIO','COMMAND_TRANSCRIPTION_SILENCE_MS',
      'COMMAND_TRANSCRIPTION_BACKEND','COMMAND_LOCAL_ASR_PYTHON','COMMAND_LOCAL_ASR_MODEL_PATH',
      'COMMAND_LOCAL_ASR_RUNTIME_PATH','COMMAND_LOCAL_ASR_DLL_PATH','COMMAND_LOCAL_ASR_PARTIAL_MS'].map(key=>[key,env[key]])),
    TTS_PYTHON:env.TTS_PYTHON,TTS_FFMPEG:env.TTS_FFMPEG, TV_HEAD_EXPRESSIONS:env.TV_HEAD_EXPRESSIONS };
  const app = express();
  const server = createServer(app);
  const broker = new PrintBroker({ timeoutMs });
  const wss = new WebSocketServer({ noServer: true, maxPayload: 131072 });
  const observers = new Set();
  const nativeClients = new Map();
  let live = null;
  let game;
  let actualPort = port;
  const diagnose = diagnosticEmitter(diagnostics);
  let lastConnectionState;
  const allowedHosts = () => new Set([`localhost:${actualPort}`, `127.0.0.1:${actualPort}`]);
  const allowedOrigins = () => new Set([`http://localhost:${actualPort}`, `http://127.0.0.1:${actualPort}`]);
  const snapshot = () => ({ unreal: broker.connected ? 'connected' : 'disconnected',
    key_mode: 'per_session_input', native_protocol: 1, native_clients: nativeClients.size, typed_voice_supported:true,
    live: live?.snapshot() ?? { state: 'idle' }, recent: broker.recent, game: game?.snapshot() ?? null,
    diagnostics: diagnostics?.snapshot() ?? { enabled: false } });
  const publish = () => {
    const state = snapshot();
    const connection = { unreal: state.unreal, native_clients: state.native_clients, live_state: state.live.state,
      live_session_id: state.live.id ?? null, live_error: state.live.error ?? null, finalized: state.live.finalized ?? false };
    const signature = JSON.stringify(connection);
    if (signature !== lastConnectionState) {
      lastConnectionState = signature;
      diagnose('connection.state', { ...connection, input_bytes: state.live.input_bytes, output_bytes: state.live.output_bytes,
        output_timing: state.live.output_timing });
    }
    const data = `data: ${JSON.stringify(state)}\n\n`;
    for (const response of observers) response.write(data);
    for (const send of nativeClients.values()) send({ type: 'status', protocol: 1, ...state });
  };
  broker.on('change', publish);
  game = new CoordinatorRuntime({ env, actionModel, onChange: publish, diagnostics });

  app.disable('x-powered-by');
  app.use((req, res, next) => {
    if (!allowedHosts().has(req.headers.host)) return res.status(403).json({ error: 'unexpected_host' });
    if (req.method !== 'GET' && !allowedOrigins().has(req.headers.origin))
      return res.status(403).json({ error: 'unexpected_origin' });
    if (req.headers.origin && !allowedOrigins().has(req.headers.origin))
      return res.status(403).json({ error: 'unexpected_origin' });
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; media-src 'self' blob:; object-src 'none'; frame-ancestors 'none'");
    res.setHeader('Permissions-Policy', 'microphone=(self)');
    next();
  });
  app.use(express.json({ limit: '64kb', strict: true }));
  app.get('/api/status', (_req, res) => res.json(snapshot()));
  app.get('/api/game/status', (_req, res) => res.json(game.snapshot()));
  for (const [path, handler] of [
    ['request', (body) => game.submit(body)], ['cancel', () => game.cancel()],
    ['confirm', (body) => game.confirm(body)], ['restart', () => game.restart()],
    ['mock-event', (body) => game.advance(body.phase)],
  ]) app.post(`/api/game/${path}`, (req, res) => {
    diagnose('client.request', { transport: 'http', request_type: `game.${path}`, draft_id: req.body?.draft_id,
      command_id: req.body?.command_id });
    try { res.status(202).json(handler(req.body)); }
    catch (error) {
      diagnose('client.error', { transport: 'http', request_type: `game.${path}`, code: diagnosticCode(error) });
      res.status(400).json({ error: error.code || 'invalid_game_request' });
    }
  });
  app.get('/api/events', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();
    res.write(`data: ${JSON.stringify(snapshot())}\n\n`);
    observers.add(res);
    req.on('close', () => observers.delete(res));
  });
  app.post('/api/test-print', async (req, res) => {
    const body = req.body ?? {};
    if (typeof body.arguments !== 'string') return res.status(400).json({ error: 'arguments_must_be_json_string' });
    const result = await broker.execute({ name: body.name, arguments: body.arguments, jobId: body.job_id, source: 'manual' });
    res.json(result);
  });
  app.post('/api/session', async (req, res) => {
    diagnose('client.request', { transport: 'webrtc', request_type: 'voice.start' });
    let apiKey;
    try { apiKey = validateApiKey(req.body?.api_key); }
    catch (error) { return res.status(error.status).json({ error: error.message }); }
    finally {
      // Never retain credentials in the parsed request, status events, or request logging.
      if (req.body && typeof req.body === 'object') delete req.body.api_key;
    }
    if (typeof req.body?.sdp !== 'string' || !req.body.sdp.trim()) return res.status(400).json({ error: 'missing_sdp' });
    if (live && ['connecting', 'connected', 'closing'].includes(live.state)) return res.status(409).json({ error: 'session_already_active' });
    let voiceContext;
    try { voiceContext=game.preflightVoice(); }
    catch(error){apiKey='';return res.status(409).json({error:diagnosticCode(error)});}
    const session = sessionFactory({ broker, onChange: publish, env: configuration,
      dialogueFactory: (options) => game.createDialogue({...options,expectedContext:voiceContext}) });
    live = session;
    try {
      session.creation = session.create(req.body.sdp, apiKey);
      apiKey = '';
      const result = await session.creation;
      if (res.destroyed) { await session.close(); return; }
      res.status(201).json(result);
    } catch (error) { res.status(error.status || 502).json({ error: error.message }); }
    finally { apiKey = ''; }
  });
  app.post('/api/session/close', async (req, res) => {
    diagnose('client.request', { transport: 'webrtc', request_type: 'voice.stop' });
    const target = live;
    // A failed/stale browser attempt must not stop another tab or native voice.
    if (target && (target instanceof NativeLiveSession || typeof req.body?.id !== 'string' || req.body.id !== target.id))
      return res.status(409).json({ error: 'session_mismatch' });
    await target?.creation?.catch(() => {});
    res.json(target ? await target.close() : { state: 'idle', finalized: true });
  });
  app.post('/api/session/ready', (req, res) => {
    if (!live || live instanceof NativeLiveSession || req.body?.id !== live.id) return res.status(409).json({ error: 'session_mismatch' });
    // Readiness only; frontend messages never enter the tool executor.
    live.markStarted();
    res.json({ ok: true });
  });
  app.use(express.static(fileURLToPath(new URL('../public', import.meta.url)), { etag: false }));
  app.use((error, _req, res, _next) => res.status(error.status || 500).json({ error: 'invalid_request' }));

  server.on('upgrade', (req, socket, head) => {
    // UE/libwebsockets adds an Origin itself. Require a native-only custom upgrade header:
    // a browser's WebSocket API cannot set it. This is not authentication of other local apps.
    const native = req.url === '/native' && req.headers['x-gptlive-native'] === '1' && nativeClients.size === 0;
    const executor = req.url === '/unreal' && req.headers['x-gptlive-bridge'] === '1' && !broker.connected;
    const allowedHost=allowedHosts().has(req.headers.host),loopback=req.socket.remoteAddress==='127.0.0.1';
    diagnose('connection.upgrade',{route:['/native','/unreal'].includes(req.url)?req.url:'other',native,executor,
      allowed_host:allowedHost,loopback,broker_connected:broker.connected,native_clients:nativeClients.size});
    if ((!native && !executor) || !allowedHosts().has(req.headers.host) || req.socket.remoteAddress !== '127.0.0.1') {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n'); return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      ws.on('error', () => {});
      ws.alive = true;
      ws.on('pong', () => { ws.alive = true; });
      if (native) {
        const send = attachNativeController(ws, { broker, snapshot, publish, env: configuration, game, diagnostics, typedVoiceFactory,
          getLive: () => live, setLive: (session) => { live = session; }, sessionFactory: nativeSessionFactory });
        nativeClients.set(ws, send);
        ws.once('close', () => { nativeClients.delete(ws); publish(); });
        publish();
        return;
      }
      const helloTimeout = setTimeout(() => {diagnose('connection.hello_timeout');ws.close(1008, 'hello required');}, 3000);
      ws.once('close', () => clearTimeout(helloTimeout));
      ws.once('message', (data) => {
        clearTimeout(helloTimeout);
        let hello;
        try { hello = JSON.parse(data.toString()); } catch { diagnose('connection.invalid_hello',{reason:'json'});ws.close(1008); return; }
        if (hello?.type !== 'hello' || hello.protocol !== 1 || !broker.attach(ws)) {diagnose('connection.invalid_hello',{reason:'contract_or_occupied'});ws.close(1008, 'invalid hello');}
        else {
          diagnose('connection.hello',{attempt:Number.isSafeInteger(hello.attempt)?hello.attempt:null,map_instance_id:hello.game?.map_instance_id??null});
          try { game.attachUnreal(ws, hello); }
          catch (error) { diagnose('game.attach_rejected', { code: diagnosticCode(error) }); ws.close(1013, 'game session cannot start'); }
        }
      });
    });
  });
  const heartbeat = setInterval(() => {
    const current = snapshot();
    diagnose('session.heartbeat', { unreal: current.unreal, live_state: current.live.state,
      live_session_id: current.live.id ?? null, input_bytes: current.live.input_bytes,
      output_bytes: current.live.output_bytes, output_timing: current.live.output_timing,
      task_id: current.game?.state?.task?.task_id ?? null,
      task_state: current.game?.state?.task?.state ?? null, draft_id: current.game?.dialogue?.draft?.draft_id ?? null,
      cooperative_queue: game.coordinator?.cooperation?.diagnosticState()??null,
      admission: current.game?.state?.proposed_request?{task_id:current.game.state.proposed_request.task_id,state:current.game.state.proposed_request.state}:null,
      diagnostics: diagnostics?.snapshot()??null });
    for (const ws of wss.clients) {
      if (!ws.alive) { ws.terminate(); continue; }
      ws.alive = false;
      ws.ping();
    }
    for (const res of observers) res.write(': heartbeat\n\n');
  }, 10000);
  heartbeat.unref();

  return { server, broker, game, snapshot,
    async listen() {
      await new Promise((done, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', done); });
      actualPort = server.address().port;
      game.startModelStatus();
      diagnose('server.listening', { port: actualPort, coordinator_mode: game.config.mode });
      return actualPort;
    },
    async close() {
      diagnose('server.stopping');
      clearInterval(heartbeat);
      if (live instanceof NativeLiveSession) await live.close();
      await live?.creation?.catch(() => {});
      await live?.close();
      game.close();
      broker.close();
      for (const res of observers) res.end();
      for (const ws of wss.clients) ws.terminate();
      wss.close();
      server.closeAllConnections();
      await new Promise((done) => server.close(done));
      diagnostics?.close();
    },
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.argv.find((arg) => arg.startsWith('--port='))?.split('=')[1] || process.env.PORT || 3000);
  const timeoutMs = Number(process.env.UNREAL_TIMEOUT_MS || 5000);
  if (!Number.isInteger(port) || port < 1024 || port > 65535 || !Number.isInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 30000)
    throw new Error('Invalid PORT or UNREAL_TIMEOUT_MS');
  const diagnostics = new GameplayDiagnostics({ enabled: process.env.COORD_DIAGNOSTICS !== '0',
    metadata: { source_sha256: diagnosticSourceHashes(), diagnostic_profile:'cooperation_trace_v2',parent_pid:process.ppid,
      test_session_id:/^[A-Za-z0-9_-]{1,120}$/.test(process.env.COORD_DIAGNOSTIC_SESSION_ID??'')?process.env.COORD_DIAGNOSTIC_SESSION_ID:null,
      launch_seed:/^[0-9]{1,10}$/.test(process.env.COORD_DIAGNOSTIC_SEED??'')?Number(process.env.COORD_DIAGNOSTIC_SEED):null,
      selected_action_model:process.env.ACTION_MODEL_ID??null,selected_action_backend:process.env.COORD_ACTION_BACKEND??null } });
  // A game adapter explicitly opts its owned relay into real-engine mode, even
  // when the project was opened normally and the template .env still says off.
  const coordinatorMode = process.argv.includes('--coordinator-unreal') ? 'unreal' : process.env.COORDINATOR_MODE;
  const env = { ...process.env, COORDINATOR_MODE:coordinatorMode,
    TV_HEAD_EXPRESSIONS:process.env.TV_HEAD_EXPRESSIONS ?? (coordinatorMode === 'unreal' ? '1' : '0') };
  const demo = createDemoServer({ port, timeoutMs, diagnostics, env });
  await demo.listen();
  console.log(`GPT-Live demo: http://localhost:${port} (loopback only)`);
  console.log(`Enter an API key in Unreal or the local page for each voice connection (not saved).`);
  console.log(diagnostics.enabled ? `Gameplay diagnostics: ${diagnostics.directory}` : 'Gameplay diagnostics disabled.');
  let stopping = false;
  let ownedWatchdog;
  const stop = async () => { if (stopping) return; stopping = true; clearInterval(ownedWatchdog); await demo.close(); process.exitCode = 0; };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  if (process.argv.includes('--native-owned')) {
    // Only engine-launched servers exit with their client. Manually launched shared
    // servers are never terminated by the game. No API credentials enter argv.
    let deadline = Date.now() + 60000;
    ownedWatchdog = setInterval(() => {
      if (demo.snapshot().native_clients) deadline = Date.now() + 5000;
      else if (Date.now() >= deadline) void stop();
    }, 1000);
    ownedWatchdog.unref();
  }
}
