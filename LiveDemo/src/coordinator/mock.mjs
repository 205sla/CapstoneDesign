import { EventEmitter } from 'node:events';
import { ContractError } from './contracts.mjs';

// A fixture, not a map filter, model or pathfinding implementation.
export function mockObservation(context, { plateId = 'fixture_plate', exitId = 'fixture_exit', revision = 1 } = {}) {
  return { schema_version: 1, session_id: context.session_id, map_instance_id: context.map_instance_id,
    observer_id: context.observer_id, map_id: 'mock_puzzle', observation_revision: revision,
    observed_at: new Date().toISOString(), execution_idle: true,
    coordinate_frame: { kind: 'world', unit: 'cm', origin: [0, 0, 0], axes: { x: 'forward', y: 'right', z: 'up' }, handedness: 'left' },
    known_objects: [
      { id: plateId, kind: 'pressure_plate', label: '파란 발판', position: [300, 0, 0], visibility: 'visible', state: { pressed: false } },
      { id: exitId, kind: 'door', label: '출구', position: [500, 0, 0], visibility: 'visible', state: { open: false, player_passed: false } },
    ],
    available_actions: [
      { candidate_id: 'hold_1', action: 'hold_plate', target_id: plateId, arguments: { until: 'player_passed', exit_id: exitId },
        guard_token: 'guard_1', depends_on: [plateId, exitId] },
      { candidate_id: 'move_1', action: 'move_to', target_id: plateId, arguments: {}, guard_token: 'guard_1', depends_on: [plateId] },
      { candidate_id: 'wait_1', action: 'wait', target_id: null, arguments: { duration_ms: 1000 }, guard_token: 'guard_1', depends_on: [] },
    ] };
}
export class MockWorld extends EventEmitter {
  constructor(options = {}) { super(); this.options = options; this.executions = []; this.cancellations = []; this.sequence = 0; this.seen = new Set(); }
  getObservation(context) { return Promise.resolve(mockObservation(context, this.options)); }
  subscribe(fn) { this.on('event', fn); return () => this.off('event', fn); }
  execute(command) {
    if (this.seen.has(command.operation_id)) return Promise.resolve();
    if (this.seen.size >= 10000) throw new ContractError('execution_dedup_capacity');
    this.seen.add(command.operation_id); this.executions.push(structuredClone(command)); this.executions = this.executions.slice(-20);
    this.command = command; this.sequence = 0;
    this.report('accepted'); return Promise.resolve();
  }
  report(status, phase = null, result = null, error = null) {
    const c = this.command;
    if (!c) throw new ContractError('mock_no_operation');
    const event = { schema_version: 1, session_id: c.session_id, map_instance_id: c.map_instance_id,
      operation_id: c.operation_id, task_id: c.task_id, task_epoch: c.task_epoch, sequence: ++this.sequence, status, phase, result, error };
    this.emit('event', event); return event;
  }
  advance(phase) {
    const held = { confirmed: true, detail: '모의 접촉 확인', arrived: true, plate_held: true };
    if (phase === 'moving') return this.report('running', 'moving');
    if (phase === 'holding' || phase === 'waiting_for_player') return this.report('running', phase, held);
    if (phase === 'player_passed') return this.report('completed', null, { ...held, detail: '모의 플레이어 통과', player_passed: true, held_until_passage: true });
    if (phase === 'failed') return this.report('failed', null, { confirmed: true, detail: '모의 이동 실패' }, 'navigation_failed');
    throw new ContractError('invalid_mock_phase');
  }
  cancel(command) {
    this.cancellations.push(command);
    this.cancellations = this.cancellations.slice(-20);
    if (this.command?.operation_id === command.operation_id) this.report('cancelled', null, { confirmed: true, detail: '모의 실행 취소 확인' });
    return Promise.resolve();
  }
  close() { this.removeAllListeners(); this.seen.clear(); this.command = null; this.executions.length = 0; this.cancellations.length = 0; }
}
export class MockActionModel {
  constructor() { this.inputs = []; }
  async decide(input) {
    this.inputs.push(structuredClone(input)); this.inputs = this.inputs.slice(-20);
    const envelope = Object.fromEntries(['schema_version', 'session_id', 'map_instance_id', 'request_id', 'task_id', 'task_epoch', 'observation_revision'].map((k) => [k, input[k]]));
    const text = input.user_request.text;
    // Deterministic test fixture only; production semantics belong to Qwen.
    const explicitAction = /발판[^.!?]*(?:이동해|밟고|밟아|가줘|가서)/.test(text);
    if (!explicitAction && /하지\s*마|멈추지\s*마|계속|뭐\s*하고|어디|설명|열렸|취소하지/i.test(text)) return { ...envelope, kind: 'keep_current' };
    if (input.request_phase === 'admission') return /발판.*(?:가|이동|밟)|기다|wait/i.test(text)
      ? { ...envelope, kind: 'replace' } : { ...envelope, kind: 'ask', question: '기존 행동은 유지합니다. 어떤 행동을 원하나요?' };
    const named = input.observation.known_objects.filter((o) => text.includes(o.label) || text.includes(o.id));
    const actionName = /밟|유지|hold/i.test(text) ? 'hold_plate' : /기다|wait/i.test(text) ? 'wait' : 'move_to';
    const candidates = input.observation.available_actions.filter((c) => c.action === actionName &&
      (c.target_id === null || named.some((o) => o.id === c.target_id)));
    if (candidates.length !== 1) return { ...envelope, kind: 'ask', question: '어느 대상을 뜻하는지 이름을 알려 주세요.' };
    const c = candidates[0];
    return { ...envelope, kind: 'action', candidate_id: c.candidate_id,
      action: { action: c.action, target_id: c.target_id, arguments: c.arguments } };
  }
}
