import { fail } from './contracts.mjs';

export function coordinatorConfig(env = {}) {
  const number = (key, value, minimum, maximum) => {
    const n = Number(env[key] ?? value);
    if (!Number.isSafeInteger(n) || n < minimum || n > maximum) fail('invalid_coordinator_config', key);
    return n;
  };
  const mode = env.COORDINATOR_MODE || 'off';
  if (!['off', 'mock', 'unreal'].includes(mode)) fail('invalid_coordinator_mode');
  return {
    mode, modelUrl: env.ACTION_MODEL_URL || null,
    observationTimeoutMs: number('COORD_OBSERVATION_TIMEOUT_MS', 5000, 10, 60000),
    modelTimeoutMs: number('COORD_MODEL_TIMEOUT_MS', 30000, 10, 300000),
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
  };
}
