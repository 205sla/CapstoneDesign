import { fail } from './contracts.mjs';

export function coordinatorConfig(env = {}) {
  const number = (key, value, minimum, maximum) => {
    const n = Number(env[key] ?? value);
    if (!Number.isSafeInteger(n) || n < minimum || n > maximum) fail('invalid_coordinator_config', key);
    return n;
  };
  const mode = env.COORDINATOR_MODE || 'off';
  if (!['off', 'mock', 'unreal'].includes(mode)) fail('invalid_coordinator_mode');
  const modelProtocol = env.ACTION_MODEL_PROTOCOL || 'auto';
  const actionBackend=env.COORD_ACTION_BACKEND||'local';
  if(!['local','openai'].includes(actionBackend))fail('invalid_action_backend');
  if (!['auto', 'contract', 'chat_completions'].includes(modelProtocol)) fail('invalid_model_protocol');
  const modelReasoningEffort = env.ACTION_MODEL_REASONING_EFFORT || null;
  const modelProfile = env.ACTION_MODEL_PROFILE || 'default';
  if (!['default','reliable_lab'].includes(modelProfile)) fail('invalid_model_profile');
  if (modelReasoningEffort !== null && !['none','minimal','low','medium','high','xhigh'].includes(modelReasoningEffort)) fail('invalid_reasoning_effort');
  let initialScene = null;
  if (env.COORD_INITIAL_SCENE_PATH || env.COORD_INITIAL_SCENE_SHA256 || env.COORD_INITIAL_SCENE_PUZZLE_IDS) {
    let puzzleIds;
    try { puzzleIds = JSON.parse(env.COORD_INITIAL_SCENE_PUZZLE_IDS); }
    catch { fail('invalid_initial_scene_config'); }
    if (mode !== 'unreal' || typeof env.COORD_INITIAL_SCENE_PATH !== 'string' || !env.COORD_INITIAL_SCENE_PATH.trim() ||
        !/^[a-fA-F0-9]{64}$/.test(env.COORD_INITIAL_SCENE_SHA256 ?? '') || !Array.isArray(puzzleIds) || !puzzleIds.length ||
        puzzleIds.some((id) => typeof id !== 'string' || !id.trim()) || new Set(puzzleIds).size !== puzzleIds.length) fail('invalid_initial_scene_config');
    initialScene = { path: env.COORD_INITIAL_SCENE_PATH, sha256: env.COORD_INITIAL_SCENE_SHA256, puzzleIds };
  }
  return {
    mode, actionBackend, actionApiKeyFile:env.COORD_ACTION_API_KEY_FILE||null, modelUrl: env.ACTION_MODEL_URL || null, modelProtocol, modelId: env.ACTION_MODEL_ID || null, initialScene, modelReasoningEffort, modelProfile,
    cooperativePlay: env.COORD_COOPERATIVE_PLAY === '1',
    test1016Turns: env.COORD_COOPERATIVE_PLAY === '1' && env.COORD_TEST1016_TURNS === '1',
    transcriptionAuthority: env.COMMAND_TRANSCRIPTION_BACKEND === 'local_whisper' ? 'local_whisper' : 'gpt_live_transcribe',
    companionRecall: number('COORD_COMPANION_RECALL', 1, 0, 1) === 1,
    agenticMemory: env.COORD_COOPERATIVE_PLAY==='1' && env.COORD_TEST1016_TURNS==='1' &&
      number('COORD_AGENTIC_MEMORY',1,0,1)===1,
    companionInitiative: number('COORD_COMPANION_INITIATIVE', 0, 0, 1) === 1,
    deferInitialContext: (env.COORD_DEFER_INITIAL_CONTEXT ?? (env.COORD_COOPERATIVE_PLAY === '1' ? '1' : '0')) === '1',
    // API completion budgets include hidden reasoning. The local model's
    // visible-output limit remains separate from the selected API allowance.
    modelMaxOutputTokens: number('ACTION_MODEL_MAX_OUTPUT_TOKENS', 256, 128, actionBackend === 'openai' ? 8192 : 4096),
    preflightReplans: number('COORD_PREFLIGHT_REPLANS', 0, 0, 2),
    observationTimeoutMs: number('COORD_OBSERVATION_TIMEOUT_MS', 5000, 10, 60000),
    modelTimeoutMs: number('COORD_MODEL_TIMEOUT_MS', 120000, 10, 300000),
    cooperativeModelTimeoutMs: number('COORD_COOPERATIVE_MODEL_TIMEOUT_MS', 30000, 10, 300000),
    assistantModelTimeoutMs: number('COORD_ASSISTANT_MODEL_TIMEOUT_MS', 15000, 10, 120000),
    executionTimeoutMs: number('COORD_EXECUTION_TIMEOUT_MS', 120000, 10, 3600000),
    cancelTimeoutMs: number('COORD_CANCEL_TIMEOUT_MS', 5000, 10, 60000),
    observationMaxAgeMs: number('COORD_OBSERVATION_MAX_AGE_MS', 5000, 10, 60000),
    maxObservationBytes: number('COORD_MAX_OBSERVATION_BYTES', 32768, 1024, 65536),
    maxInputBytes: number('COORD_MAX_INPUT_BYTES', 65536, 2048, 131072),
    maxUtterances: number('COORD_MAX_UTTERANCES', 60, 2, 100),
    maxContextChars: number('COORD_MAX_CONTEXT_CHARS', 8000, 100, 16000),
    maxHistory: number('COORD_MAX_HISTORY', 20, 1, 100),
    maxCommands: number('COORD_MAX_COMMANDS', 2000, 10, 10000),
    maxTranscriptEvents: number('COORD_MAX_TRANSCRIPT_EVENTS', 20000, 10, 100000),
    appendTimeoutMs: number('COORD_APPEND_TIMEOUT_MS', 15000, 10, 60000),
    voiceSettleMs: number('COORD_VOICE_SETTLE_MS', 600, 100, 2000),
    voiceTranscriptWaitMs: number('COORD_VOICE_TRANSCRIPT_WAIT_MS', 5000, 1000, 15000),
  };
}
