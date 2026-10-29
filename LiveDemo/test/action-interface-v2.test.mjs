import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { schemas, validate, ExecutionAudit } from '../src/action-interface/v2.mjs';
import { audit } from '../src/action-interface/audit.mjs';
import { example } from '../src/action-interface/examples.mjs';
const row = (b, t) => b.entries.find(e => e.type === t).value;
for (const interaction of [null, 'activate_once', 'hold']) test(`valid roundtrip ${interaction}`, () => assert.equal(audit(example(interaction)).ok, true));
const cases = [
  ['v1 rejected', b => row(b, 'hello').schema_version = 1, 'unsupported_schema_version'],
  ['unknown field', b => row(b, 'execution_command').extra = true, 'unknown_field'],
  ['missing request', b => delete row(b, 'execution_command').request_id, 'required'],
  ['wrong request', b => row(b, 'decision_response').request_id = 'other', 'identity_mismatch'],
  ['old task', b => row(b, 'execution_command').task_epoch++, 'identity_mismatch'],
  ['wrong session', b => row(b, 'execution_event').session_id = 'other', 'identity_mismatch'],
  ['special action', b => row(b, 'decision_response').action.action = 'jump', 'constant'],
  ['remembered target', b => row(b, 'decision_input').observation.known_objects[0].visibility = 'remembered', 'undisclosed_target'],
  ['duplicate target', b => { const o = row(b, 'decision_input').observation; o.known_objects.push(structuredClone(o.known_objects[0])); }, 'duplicate_id'],
  ['busy candidates', b => row(b, 'observation').execution_idle = false, 'executor_busy'],
  ['changed guard', b => row(b, 'observation').available_actions[0].guard_token = 'changed', 'precondition_changed'],
  ['changed target state', b => row(b, 'observation').known_objects[0].state.open = true, 'precondition_changed'],
  ['expired dispatch', b => row(b, 'execution_command').deadline_unix_ms = 999, 'expired'],
  ['old revision', b => row(b, 'execution_command').observation_revision = 0, 'stale_observation'],
  ['invented candidate', b => row(b, 'decision_response').candidate_id = 'missing', 'action_not_available'],
  ['no acceptance', b => b.entries.splice(5, 1), 'event_transition'],
  ['no arrival evidence', b => delete b.entries.at(-1).value.result.arrived, 'missing_evidence'],
  ['out of order', b => b.entries.at(-1).value.sequence = 1, 'event_order'],
  ['post terminal', b => b.entries.push(structuredClone(b.entries.at(-1))), 'event_order'],
  ['incomplete', b => b.entries.pop(), 'incomplete_trace'],
];
for (const [title, mutate, code] of cases) test(title, () => { const b = example(); mutate(b); assert.throws(() => audit(b), e => e.code === code); });
test('player-only interaction rejected', () => { const b = example('activate_once'); row(b, 'decision_input').observation.known_objects[0].capabilities.interaction_actor = 'player'; assert.throws(() => audit(b), e => e.code === 'capability_denied'); });
test('hold cancellation requires actual release', () => { const b = example('hold'); b.entries.at(-1).value.result.released = false; assert.throws(() => audit(b), e => e.code === 'cancel_unconfirmed'); });
test('hold cannot complete on arrival', () => { const b = example('hold'); b.entries.at(-1).value.status = 'completed'; assert.throws(() => audit(b), e => e.code === 'missing_evidence'); });
test('idempotent command and conflicting ID', () => { const b = example(); const l = new ExecutionAudit(), c = row(b, 'execution_command'), o = row(b, 'observation'); assert.equal(l.accept(c, o, 1000).duplicate, false); assert.equal(l.accept(c, o, 3000).duplicate, true); assert.throws(() => l.accept({ ...c, deadline_unix_ms: 4000 }, o, 1000), e => e.code === 'operation_conflict'); assert.throws(() => l.accept({ ...c, operation_id: 'second' }, o, 1000), e => e.code === 'executor_busy'); });
test('failure without actual stop does not release execution', () => { const b = example(); Object.assign(b.entries.at(-1).value, { status: 'failed', result: { confirmed: true }, error: 'blocked' }); assert.throws(() => audit(b), e => e.code === 'stop_unconfirmed'); });
test('UTF-8 payload bound', () => { const b = example(); const o = row(b, 'observation'); o.known_objects[0].label = '가'.repeat(23000); assert.throws(() => validate('observation', o), e => e.code === 'payload_too_large'); });
test('exported schemas and fixtures remain synchronized', async () => {
  const root = new URL('../docs/coordinator/action-interface-v2/', import.meta.url);
  for (const [name, schema] of Object.entries(schemas)) { const { $schema, ...actual } = JSON.parse(await readFile(new URL(`${name}.schema.json`, root))); assert.equal($schema, 'https://json-schema.org/draft/2020-12/schema'); assert.deepEqual(actual, schema); }
  for (const file of await readdir(root)) if (file.endsWith('.trace.json')) assert.equal(audit(JSON.parse(await readFile(new URL(file, root)))).ok, true);
});
test('CLI success and useful failure exit code', () => {
  const cli = new URL('../scripts/action-interface.mjs', import.meta.url);
  const good = new URL('../docs/coordinator/action-interface-v2/move.trace.json', import.meta.url);
  const run = args => spawnSync(process.execPath, args.map(x => x instanceof URL ? decodeURIComponent(x.pathname).replace(/^\/(\w:)/, '$1') : x), { encoding: 'utf8' });
  assert.equal(run([cli, 'audit', good]).status, 0);
  const bad = run([cli, 'validate', 'observation', good]); assert.equal(bad.status, 1); assert.equal(JSON.parse(bad.stderr).code, 'unsupported_schema_version');
});
