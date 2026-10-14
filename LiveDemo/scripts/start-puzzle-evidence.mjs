/**
 * 2026-10-15: separate history-enabled coordinator launcher. Existing source files are unchanged.
 * From LiveDemo: node --env-file-if-exists=.env scripts/start-puzzle-evidence.mjs
 * Stop the old port-3000 server yourself, start this script BEFORE Unreal Play, and keep this terminal open.
 * Uses existing PuzzleLabAIBridge / voice confirmation / executor. No Unreal rebuild or extra BP nodes.
 * Model defaults are the URL + model ID verified on this user's LM Studio server, not auto-guessed IDs.
 * Overrides: --port=3000 --model=ID --model-url=http://127.0.0.1:1234/v1/chat/completions
 * Only the exact observation_session in the live observation selects Saved/AI/Sessions/<UUID>.
 * Bounded historical events go to the action AI; live voice chat is NOT automatically given the full history.
 * No cross-session learning, causal confirmation, arbitrary BP execution, or autonomous multi-step planning.
 * Saved/AI/EvidenceBridge/<session-hash>/<request-hash>.json preserves prepared evidence (not success).
 * Old root CausalGraph.json has legacy IDs and no matching session: deliberately not merged by actor name.
 * This script never kills an existing server, launches Unreal, or triggers a model call on startup.
 */
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { SessionEvidenceReader } from '../src/puzzle-evidence/session-evidence.mjs';
import { EvidenceActionModel } from '../src/puzzle-evidence/action-model.mjs';

export async function startEvidenceServer({ port = 3000, model = 'qwen3-4b-instruct-2507',
  modelUrl = 'http://127.0.0.1:1234/v1/chat/completions', env = process.env,
  sessionsRoot = fileURLToPath(new URL('../../Saved/AI/Sessions/', import.meta.url)),
  auditRoot = fileURLToPath(new URL('../../Saved/AI/EvidenceBridge/', import.meta.url)),
  fetchImpl = fetch, onEvidence = (summary) => console.log('Puzzle evidence:', JSON.stringify(summary)) } = {}) {
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('invalid_port');
  const url = new URL(modelUrl);
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) throw new Error('local_model_url_required');
  const reader = new SessionEvidenceReader({ sessionsRoot });
  const actionModel = new EvidenceActionModel({ reader, url: modelUrl, model, auditRoot, fetchImpl, onEvidence });
  const { createDemoServer } = await import('../src/server.mjs');
  // Prevent an old explicit initial-scene configuration from injecting an unrelated authored solution.
  const isolatedEnv = Object.fromEntries(Object.entries(env).filter(([key]) => !key.startsWith('COORD_INITIAL_SCENE_')));
  const demo = createDemoServer({ port, env: { ...isolatedEnv, COORDINATOR_MODE: 'unreal' }, actionModel });
  try { const actualPort = await demo.listen(); return { demo, port: actualPort }; }
  catch (error) { await demo.close().catch(() => {}); throw error; }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const option = (key, fallback) => process.argv.find((arg) => arg.startsWith(`--${key}=`))?.slice(key.length + 3) ?? fallback;
  if (process.argv.includes('--help')) {
    console.log('node --env-file-if-exists=.env scripts/start-puzzle-evidence.mjs [--port=3000] [--model=ID] [--model-url=http://127.0.0.1:1234/v1/chat/completions]');
    console.log('Start before Unreal Play. Reads current session history; never imports legacy root CausalGraph by name. Ctrl+C to stop.');
  } else {
    try {
      const server = await startEvidenceServer({ port: Number(option('port', '3000')),
        model: option('model', process.env.ACTION_MODEL_ID || 'qwen3-4b-instruct-2507'),
        modelUrl: option('model-url', process.env.ACTION_MODEL_URL || 'http://127.0.0.1:1234/v1/chat/completions') });
      console.log(`Puzzle evidence coordinator: http://127.0.0.1:${server.port} — start Unreal Play now.`);
      console.log('Prepared evidence: Saved/AI/EvidenceBridge/. Voice API keys belong only in the masked Unreal panel.');
      let closing = false;
      const stop = async () => { if (closing) return; closing = true; await server.demo.close(); };
      process.on('SIGINT', stop); process.on('SIGTERM', stop);
    } catch (error) {
      console.error(error.code === 'EADDRINUSE' ? 'Port already in use. Stop the previous coordinator yourself; no process was terminated.' : `Cannot start evidence coordinator: ${error.code ?? error.message}`);
      process.exitCode = 1;
    }
  }
}
