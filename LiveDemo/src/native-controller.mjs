import WebSocket from 'ws';
import { validateApiKey } from './live-session.mjs';
import { diagnosticEmitter } from './diagnostics.mjs';
import { TypedVoiceInput } from './typed-voice-input.mjs';

// A deliberately small local protocol. Clients cannot inject Responses events,
// tool outputs, console commands, or arbitrary Live commands through this socket.
export function attachNativeController(ws, { broker, snapshot, publish, getLive, setLive, sessionFactory, env, game, diagnostics,
  typedVoiceFactory = options => new TypedVoiceInput(options) }) {
  let ownedSession = null;
  let typedInput = null, inputMode = 'microphone', startGeneration = 0;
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
          const mode = request.input_mode ?? 'microphone';
          if (!['microphone','tts'].includes(mode)) throw new Error('invalid_input_mode');
          let key;
          try { key = validateApiKey(request.api_key); } finally { delete request.api_key; }
          const current = getLive();
          if (current && ['connecting', 'connected', 'closing'].includes(current.state)) throw new Error('session_already_active');
          const voiceContext=game.preflightVoice();
          typedInput?.close('replaced'); typedInput = null; inputMode = mode;
          const generation = ++startGeneration;
          ownedSession = sessionFactory({ broker, onChange: () => {
            if (ownedSession && !['connecting','connected'].includes(ownedSession.state)) typedInput?.close('session_ended');
            publish();
          }, onEvent: send, env,
            dialogueFactory: (options) => game.createDialogue({...options,expectedContext:voiceContext}) });
          const session = ownedSession;
          setLive(session);
          try {
            session.creation = session.create(key);
            key = '';
            await session.creation;
            if (disposed || generation !== startGeneration) await session.close();
            else if (mode === 'tts') {
              typedInput = typedVoiceFactory({session,send,diagnose,env,
                isCurrent: () => {
                  if (disposed || ownedSession !== session || getLive() !== session) return false;
                  const current = game.preflightVoice();
                  return JSON.stringify(current) === JSON.stringify(voiceContext);
                }, onFatal: () => { void session.close().catch(() => {}); }});
              typedInput.status('idle');
            }
          } finally { key = ''; }
          break;
        }
        case 'voice.stop':
          ++startGeneration; typedInput?.close('voice_stopped'); typedInput = null;
          if (ownedSession) await ownedSession.close();
          break;
        case 'voice.mute':
          ownedSession?.setMuted(request.muted);
          if (request.muted) typedInput?.cancel('muted');
          typedInput?.resetClock(); break;
        case 'audio.input':
          if (inputMode === 'tts') throw new Error('tts_microphone_disabled');
          ownedSession?.appendAudio(request.audio); break;
        case 'tts.speak':
          if (!typedInput) throw new Error('tts_mode_required');
          await typedInput.speak(request); break;
        case 'tts.cancel': typedInput?.cancel(); break;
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
    ++startGeneration; typedInput?.close('client_disconnected'); typedInput = null;
    // A crashed game/PIE stop must not leave a billable voice session alive.
    void ownedSession?.close().catch(() => {});
  });
  send({ type: 'status', protocol: 1, ...snapshot() });
  return send;
}
