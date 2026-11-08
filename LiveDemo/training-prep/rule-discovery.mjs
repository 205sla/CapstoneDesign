import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';

// Offline collection policy. This does not replace the runtime action AI.
export const version = 1;
export const hypotheses = [
  {family:'R1', outputs:['a','b']}, {family:'R1', outputs:['b','a']},
  {family:'R2', outputs:['a','off']}, {family:'R2', outputs:['b','off']},
  {family:'R2', outputs:['off','a']}, {family:'R2', outputs:['off','b']},
  {family:'R3', outputs:['and','off']}, {family:'R3', outputs:['off','and']},
];
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const copy = value => structuredClone(value);
export function outputs(rule, inputs) {
  const values = {a:inputs[0], b:inputs[1], and:inputs[0] && inputs[1], off:false};
  return rule.outputs.map(expression => values[expression]);
}
export function manifest(seed, family) {
  assert.ok(Number.isSafeInteger(seed) && seed >= 0 && seed <= 2147483647, 'invalid seed');
  const choices = hypotheses.filter(rule => rule.family === family);
  assert.ok(choices.length, 'invalid family');
  const bytes = createHash('sha256').update(String(seed)).digest();
  const rule = copy(choices[bytes[0] % choices.length]);
  const goal = rule.outputs.findIndex(expression => expression !== 'off');
  return {version, seed, rule, goal, initial_inputs:[false,false],
    group_id:`rule-discovery-v1-${family}`, split:'pilot',
    rule_hash:digest(rule), layout:'two-devices-two-outputs-v1'};
}
export function observation(spec, inputs, revision, reached = false) {
  return {revision, inputs:copy(inputs), outputs:outputs(spec.rule, inputs), goal:spec.goal, reached};
}
function validateObservation(value) {
  assert.deepEqual(Object.keys(value).sort(), ['goal','inputs','outputs','reached','revision']);
  assert.ok(Number.isSafeInteger(value.revision) && value.revision >= 0);
  assert.ok(value.goal === 0 || value.goal === 1);
  assert.equal(typeof value.reached, 'boolean');
  for (const field of ['inputs','outputs']) {
    assert.equal(value[field].length, 2);
    assert.ok(value[field].every(item => typeof item === 'boolean'));
  }
}
export function candidates(observations) {
  observations.forEach(validateObservation);
  return hypotheses.filter(rule => observations.every(value =>
    JSON.stringify(outputs(rule, value.inputs)) === JSON.stringify(value.outputs)));
}
const states = [[false,false],[true,false],[false,true],[true,true]];
const distance = (left,right) => left.reduce((sum,value,index) => sum + Number(value !== right[index]), 0);

// Receives public observations only; no manifest, seed or actual rule argument.
// Exhaustive condition coverage yields reversible, comparable experiments.
export function label(history) {
  assert.ok(history.length);
  const current = history.at(-1);
  const remaining = candidates(history);
  assert.ok(remaining.length, 'observations contradict supported rule grammar');
  const evidence_ids = history.map(value => `observation-${value.revision}`);
  const supported_hypotheses = remaining.map(rule => ({outputs:copy(rule.outputs)}));
  const unseen = states.filter(state => !history.some(value => distance(state,value.inputs) === 0));
  let targets = unseen;
  let reason = 'Compare an input condition not yet observed.';
  if (!unseen.length) {
    if (current.outputs[current.goal]) {
      return {valid_actions:['exit'], reason:'The goal passage is observed open.', evidence_ids, supported_hypotheses,
        hypothesis_status:remaining.length === 1 ? 'identified_within_grammar' : 'ambiguous'};
    }
    targets = states.filter(state => remaining.every(rule => outputs(rule,state)[current.goal]));
    reason = 'Restore a condition supported by the recorded evidence to open the goal passage.';
  }
  assert.ok(targets.length, 'no supported goal condition');
  const nearest = Math.min(...targets.map(state => distance(state,current.inputs)));
  const valid_actions = [0,1].filter(index => targets.some(state =>
    distance(state,current.inputs) === nearest && state[index] !== current.inputs[index]))
    .map(index => `toggle_${index}`);
  return {valid_actions, reason, evidence_ids, supported_hypotheses,
    hypothesis_status:remaining.length === 1 ? 'identified_within_grammar' : 'ambiguous'};
}

export function simulate(spec, order = 0) {
  let current = observation(spec, spec.initial_inputs, 0);
  const history = [current], steps = [];
  for (let index=0; index<12 && !current.reached; index++) {
    const target = label(history);
    const action = target.valid_actions[order % target.valid_actions.length];
    const inputs = copy(current.inputs);
    if (action !== 'exit') inputs[Number(action.slice(-1))] = !inputs[Number(action.slice(-1))];
    const after = observation(spec,inputs,current.revision+1,action === 'exit');
    steps.push({id:`step-${index}`, before:copy(current), action, execution:'applied', after:copy(after),
      outcome:action === 'exit' ? 'goal_reached' :
        JSON.stringify(current.outputs) === JSON.stringify(after.outputs) ? 'unchanged_in_window' : 'changed'});
    current = after;
    history.push(current);
  }
  assert.ok(current.reached, 'collection budget exhausted');
  return {version, source:'simulation', episode_id:`sim-${spec.seed}-${spec.rule.family}-${order}`,
    manifest:spec, steps};
}

// A common trace gate for simulation and future engine captures. Imported engine
// traces must explicitly record real operation IDs, timing and capture provenance.
export function validateTrace(trace) {
  assert.equal(trace.version,version);
  assert.ok(['simulation','unreal'].includes(trace.source));
  assert.ok(typeof trace.episode_id === 'string' && trace.episode_id.length);
  assert.ok(trace.steps.length > 0);
  const spec = trace.manifest;
  assert.deepEqual(spec,manifest(spec.seed,spec.rule.family), 'manifest drift');
  if (trace.source === 'unreal') {
    assert.ok(trace.capture?.engine_version && trace.capture?.project_revision && trace.capture?.raw_log,
      'engine capture provenance required');
  }
  let expected = observation(spec,spec.initial_inputs,0);
  const history = [expected], operationIds = new Set();
  let lastObserved = -Infinity;
  const rows = [];
  for (const step of trace.steps) {
    assert.ok(!expected.reached, 'action after completion');
    assert.deepEqual(step.before,expected,'broken observation continuity');
    validateObservation(step.after);
    assert.equal(step.after.revision,step.before.revision+1);
    assert.ok(['toggle_0','toggle_1','exit'].includes(step.action));
    assert.equal(step.execution,'applied','failed or unobserved episodes require separate review');
    if (trace.source === 'unreal') {
      assert.ok(typeof step.operation_id === 'string' && step.operation_id.length);
      assert.ok(!operationIds.has(step.operation_id),'duplicate operation');
      operationIds.add(step.operation_id);
      assert.ok([step.started_ms,step.applied_ms,step.observed_ms].every(Number.isFinite));
      assert.ok(step.started_ms <= step.applied_ms && step.applied_ms <= step.observed_ms);
      assert.ok(step.started_ms >= lastObserved,'overlapping operations');
      lastObserved = step.observed_ms;
      if (trace.capture.execution_mode === 'controlled_capsule_sweep') {
        assert.equal(step.exit_overlap,step.after.reached,'exit evidence mismatch');
        assert.ok(Array.isArray(step.position) && step.position.length === 3 && step.position.every(Number.isFinite));
      }
    }
    const inputs = copy(expected.inputs);
    const reached = step.action === 'exit';
    if (reached) assert.ok(expected.outputs[spec.goal],'closed goal');
    else inputs[Number(step.action.slice(-1))] = !inputs[Number(step.action.slice(-1))];
    const after = observation(spec,inputs,expected.revision+1,reached);
    assert.deepEqual(step.after,after,'engine/simulator transition mismatch');
    const outcome = reached ? 'goal_reached' :
      JSON.stringify(expected.outputs) === JSON.stringify(after.outputs) ? 'unchanged_in_window' : 'changed';
    assert.equal(step.outcome,outcome);
    const target = label(history);
    assert.ok(target.valid_actions.includes(step.action),'action outside collection policy');
    rows.push({id:`${trace.episode_id}-${step.id}`,source:trace.source,group_id:spec.group_id,split:'pilot',
      review:{status:'pending'}, input:{goal:'reach_observed_goal',history:copy(history)},
      target:{...target,action:step.action}, outcome:step.outcome});
    expected = step.after;
    history.push(expected);
  }
  assert.ok(expected.reached,'incomplete episode');
  assert.equal(new Set(rows.map(row=>row.id)).size,rows.length,'duplicate decision ID');
  return rows;
}

export function validateGrammar() {
  const signatures = new Set();
  for (const rule of hypotheses) {
    const signature = JSON.stringify(states.map(state=>outputs(rule,state)));
    assert.ok(!signatures.has(signature),'indistinguishable rules');
    signatures.add(signature);
    assert.ok(states.some(state=>outputs(rule,state).some(Boolean)),'unsolvable rule');
  }
  return {rules:hypotheses.length,conditions:states.length,distinct_signatures:signatures.size};
}
