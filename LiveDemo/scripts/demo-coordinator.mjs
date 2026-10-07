import { writeFile, mkdir } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { CoordinatorRuntime } from '../src/coordinator/runtime.mjs';

const runtime = new CoordinatorRuntime({ env: { COORDINATOR_MODE: 'mock' } });
const events = [], coordinator = runtime.coordinator;
for (const type of ['update', 'decision_input', 'decision_response', 'execution_command', 'execution_result'])
  coordinator.on(type, (data) => events.push({ at: new Date().toISOString(), type, data }));
try {
  coordinator.memory.add({ speaker: 'user', text: '앞의 파란 발판을 사용할 거야.' });
  coordinator.memory.add({ speaker: 'assistant', text: '발판을 유지하고 통과를 기다릴게.' });
  runtime.submit({ command_id: randomUUID(), text: '내가 문을 통과할 때까지 파란 발판을 밟고 있어' });
  await coordinator.pumpPromise;
  if (coordinator.task.state !== 'accepted') throw new Error('mock flow did not reach engine acceptance');
  for (const phase of ['moving', 'holding', 'waiting_for_player', 'player_passed']) runtime.advance(phase);
  const report = { evidence: 'mock observation + deterministic mock model + mock executor; no actual model, Unreal or microphone',
    ok: coordinator.task.state === 'completed', events };
  const dir = new URL('../../Saved/Coordinator/', import.meta.url); await mkdir(dir, { recursive: true });
  await writeFile(new URL('mock-roundtrip.json', dir), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify({ ok: report.ok, evidence: report.evidence, request_id: coordinator.task.request_id,
    operation_id: coordinator.operation.operation_id, stages: events.filter((e) => e.type === 'update').map((e) => [e.data.state, e.data.phase].filter(Boolean).join(':')) }, null, 2));
} finally { runtime.close(); }
