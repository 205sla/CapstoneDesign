import WebSocket from 'ws';
import { validateApiKey } from './live-session.mjs';
import { diagnosticEmitter } from './diagnostics.mjs';

// A deliberately small local protocol. Clients cannot inject Responses events,
// tool outputs, console commands, or arbitrary Live commands through this socket.
export function attachNativeController(ws, { broker, snapshot, publish, getLive, setLive, sessionFactory, env, game, diagnostics }) {
  let ownedSession = null;
  let disposed = false;
  const diagnose = diagnosticEmitter(diagnostics, () => ({ transport: 'native' }));
  const send = (event) => {
    if (disposed || ws.readyState !== WebSocket.OPEN) return;
    if (ws.bufferedAmount > 256000) { ws.close(1013, 'client too slow'); return; }
    ws.send(JSON.stringify(event));
  };
  const safeError = (error) => /^[a-z0-9_]+$/i.test(error.message) ? error.message : 'native_request_failed';
  ws.on('message', async (data, isBinary) => {
    let request;
    try {
      if (isBinary) throw new Error('json_required');
      request = JSON.parse(data.toString());
      if (!request || typeof request !== 'object' || Array.isArray(request)) throw new Error('invalid_request');
      if (request.type !== 'audio.input') diagnose('client.request', { request_type: request.type,
        draft_id: request.draft_id, command_id: request.request?.command_id, muted: request.muted });
      switch (request.type) {
        case 'voice.start': {
          let key;
          try { key = validateApiKey(request.api_key); } finally { delete request.api_key; }
          const current = getLive();
          if (current && ['connecting', 'connected', 'closing'].includes(current.state)) throw new Error('session_already_active');
          const voiceContext=game.preflightVoice();
          ownedSession = sessionFactory({ broker, onChange: publish, onEvent: send, env,
            dialogueFactory: (options) => game.createDialogue({...options,expectedContext:voiceContext}) });
          const session = ownedSession;
          setLive(session);
          try {
            session.creation = session.create(key);
            key = '';
            await session.creation;
            if (disposed) await session.close();
          } finally { key = ''; }
          break;
        }
        case 'voice.stop':
          if (ownedSession) await ownedSession.close();
          break;
        case 'voice.mute': ownedSession?.setMuted(request.muted); break;
        case 'audio.input': ownedSession?.appendAudio(request.audio); break;
        case 'task.submit': send({ type: 'task.received', task: game.submit(request.request) }); break;
        case 'task.confirm': send({ type: 'task.received', task: game.confirm(request) }); break;
        case 'task.cancel': game.cancel(); break;
        case 'test.print': {
          const result = await broker.execute({ name: 'print_to_screen', arguments: JSON.stringify({ text: request.text }),
            jobId: request.job_id, source: 'native_manual' });
          send({ type: 'print.result', result });
          break;
        }
        default: throw new Error('unsupported_native_event');
      }
    } catch (error) {
      diagnose('client.error', { request_type: request?.type, code: safeError(error) });
      send({ type: 'error', code: safeError(error) });
      if (error.message === 'audio_backpressure') void ownedSession?.close();
    } finally { if (request && typeof request === 'object') delete request.api_key; }
  });
  ws.once('close', () => {
    diagnose('client.disconnected', { live_session_id: ownedSession?.id ?? null });
    disposed = true;
    // A crashed game/PIE stop must not leave a billable voice session alive.
    void ownedSession?.close().catch(() => {});
  });
  send({ type: 'status', protocol: 1, ...snapshot() });
  return send;
}
