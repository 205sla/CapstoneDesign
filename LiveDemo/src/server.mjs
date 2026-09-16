import express from 'express';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { WebSocketServer } from 'ws';
import { PrintBroker } from './print-broker.mjs';
import { LiveSession, validateApiKey } from './live-session.mjs';

export function createDemoServer({ port = 3000, timeoutMs = 5000, env = process.env,
  sessionFactory = (options) => new LiveSession(options) } = {}) {
  const configuration = { LIVE_MODEL: env.LIVE_MODEL, RESPONSES_MODEL: env.RESPONSES_MODEL };
  const app = express();
  const server = createServer(app);
  const broker = new PrintBroker({ timeoutMs });
  const wss = new WebSocketServer({ noServer: true, maxPayload: 16384 });
  const observers = new Set();
  let live = null;
  let actualPort = port;
  const allowedHosts = () => new Set([`localhost:${actualPort}`, `127.0.0.1:${actualPort}`]);
  const allowedOrigins = () => new Set([`http://localhost:${actualPort}`, `http://127.0.0.1:${actualPort}`]);
  const snapshot = () => ({ unreal: broker.connected ? 'connected' : 'disconnected',
    key_mode: 'per_session_input', live: live?.snapshot() ?? { state: 'idle' }, recent: broker.recent });
  const publish = () => {
    const data = `data: ${JSON.stringify(snapshot())}\n\n`;
    for (const response of observers) response.write(data);
  };
  broker.on('change', publish);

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
    let apiKey;
    try { apiKey = validateApiKey(req.body?.api_key); }
    catch (error) { return res.status(error.status).json({ error: error.message }); }
    finally {
      // Never retain credentials in the parsed request, status events, or request logging.
      if (req.body && typeof req.body === 'object') delete req.body.api_key;
    }
    if (typeof req.body?.sdp !== 'string' || !req.body.sdp.trim()) return res.status(400).json({ error: 'missing_sdp' });
    if (live && ['connecting', 'connected', 'closing'].includes(live.state)) return res.status(409).json({ error: 'session_already_active' });
    const session = sessionFactory({ broker, onChange: publish, env: configuration });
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
  app.post('/api/session/close', async (_req, res) => {
    const target = live;
    await target?.creation?.catch(() => {});
    res.json(target ? await target.close() : { state: 'idle', finalized: true });
  });
  app.post('/api/session/ready', (req, res) => {
    if (!live || req.body?.id !== live.id) return res.status(409).json({ error: 'session_mismatch' });
    // Readiness only; frontend messages never enter the tool executor.
    live.markStarted();
    res.json({ ok: true });
  });
  app.use(express.static(fileURLToPath(new URL('../public', import.meta.url)), { etag: false }));
  app.use((error, _req, res, _next) => res.status(error.status || 500).json({ error: 'invalid_request' }));

  server.on('upgrade', (req, socket, head) => {
    // UE/libwebsockets adds an Origin itself. Require a native-only custom upgrade header:
    // a browser's WebSocket API cannot set it. This is not authentication of other local apps.
    if (req.url !== '/unreal' || req.headers['x-gptlive-bridge'] !== '1' || !allowedHosts().has(req.headers.host) ||
        req.socket.remoteAddress !== '127.0.0.1' || broker.connected) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n'); return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      const helloTimeout = setTimeout(() => ws.close(1008, 'hello required'), 3000);
      ws.on('error', () => {});
      ws.once('close', () => clearTimeout(helloTimeout));
      ws.once('message', (data) => {
        clearTimeout(helloTimeout);
        let hello;
        try { hello = JSON.parse(data.toString()); } catch { ws.close(1008); return; }
        if (hello.type !== 'hello' || hello.protocol !== 1 || !broker.attach(ws)) ws.close(1008, 'invalid hello');
      });
      ws.alive = true;
      ws.on('pong', () => { ws.alive = true; });
    });
  });
  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.alive) { ws.terminate(); continue; }
      ws.alive = false;
      ws.ping();
    }
    for (const res of observers) res.write(': heartbeat\n\n');
  }, 10000);
  heartbeat.unref();

  return { server, broker, snapshot,
    async listen() {
      await new Promise((done, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', done); });
      actualPort = server.address().port;
      return actualPort;
    },
    async close() {
      clearInterval(heartbeat);
      await live?.creation?.catch(() => {});
      await live?.close();
      broker.close();
      for (const res of observers) res.end();
      for (const ws of wss.clients) ws.terminate();
      wss.close();
      server.closeAllConnections();
      await new Promise((done) => server.close(done));
    },
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 3000);
  const timeoutMs = Number(process.env.UNREAL_TIMEOUT_MS || 5000);
  if (!Number.isInteger(port) || port < 1024 || port > 65535 || !Number.isInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 30000)
    throw new Error('Invalid PORT or UNREAL_TIMEOUT_MS');
  const demo = createDemoServer({ port, timeoutMs });
  await demo.listen();
  console.log(`GPT-Live demo: http://localhost:${port} (loopback only)`);
  console.log(`Enter an API key in the local page for each voice connection (not saved). Unreal: ws://127.0.0.1:${port}/unreal`);
  let stopping = false;
  const stop = async () => { if (stopping) return; stopping = true; await demo.close(); process.exitCode = 0; };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}
