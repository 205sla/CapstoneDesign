// Opt-in exploration policy prototype. Not imported by the live coordinator.
// Results describe policy permissions, never executable engine commands.
export const COLORS = ['yellow','brown','red','blue','green','orange','indigo','purple','white','black','gray'];
export const KINDS = ['lever','button','plate','door','bridge','goal','waypoint','platform','hazard'];
export const INTENTS = ['observe','approach','activate_once','hold'];
const fail = message => {throw new Error(message);};
function keys(value, allowed, required=allowed) {
  if(!value || typeof value!=='object' || Array.isArray(value)) fail('expected_object');
  if(Object.keys(value).some(k=>!allowed.includes(k)) || required.some(k=>!Object.hasOwn(value,k))) fail('invalid_fields');
}
function list(value, vocabulary, min=0) {
  if(!Array.isArray(value) || value.length<min || value.length>100 || new Set(value).size!==value.length ||
    value.some(v=>typeof v!=='string' || !v.trim() || v.length>100 || (vocabulary&&!vocabulary.includes(v)))) fail('invalid_list');
}
export function validatePolicy(policy) {
  keys(policy,['version','policy_id','allow','deny','budget']);
  if(policy.version!==1 || typeof policy.policy_id!=='string' || !policy.policy_id.trim()) fail('invalid_policy_identity');
  for(const name of ['allow','deny']) {
    if(!Array.isArray(policy[name]) || policy[name].length>50 || (name==='allow'&&!policy[name].length)) fail('invalid_rules');
    for(const rule of policy[name]) {
      keys(rule,['kinds','colors','target_ids','intents']);
      list(rule.kinds,KINDS);list(rule.colors,COLORS);list(rule.target_ids,null);list(rule.intents,INTENTS,1);
    }
  }
  keys(policy.budget,['max_steps','max_ms','max_probes_per_target']);
  for(const [key,max] of [['max_steps',20],['max_ms',300000],['max_probes_per_target',3]])
    if(!Number.isSafeInteger(policy.budget[key]) || policy.budget[key]<1 || policy.budget[key]>max) fail('invalid_budget');
  return policy;
}

// Three-valued matching: a missing color never proves that a red-object ban is irrelevant.
function match(rule, object) {
  const state=object.state??{};
  let unknown=false;
  for(const [values,value] of [[rule.target_ids,object.id],[rule.kinds,state.kind],[rule.colors,state.color]]) {
    if(!values.length) continue;
    if(typeof value!=='string' || value==='unknown') {unknown=true;continue;}
    if(!values.includes(value)) return false;
  }
  return unknown?null:true;
}
export function assessTarget(policy, object) {
  validatePolicy(policy);
  if(!object || typeof object.id!=='string' || !object.id.trim()) fail('invalid_target');
  if(object.visibility!=='visible') return {target_id:object.id,allowed_intents:[],reason:'not_currently_observed'};
  const allowed=[];const blocked=[];
  for(const intent of INTENTS) {
    if(!policy.allow.some(rule=>rule.intents.includes(intent)&&match(rule,object)===true)) continue;
    if(policy.deny.some(rule=>rule.intents.includes(intent)&&match(rule,object)!==false)) {blocked.push(intent);continue;}
    // Public metadata can restrict autonomous probes; it cannot grant engine permission.
    if(['activate_once','hold'].includes(intent)&&!['ai','both'].includes(object.state?.interaction_actor)) {blocked.push(intent);continue;}
    allowed.push(intent);
  }
  return {target_id:object.id,allowed_intents:allowed,blocked_intents:blocked,
    reason:allowed.length?'policy_only_requires_fresh_engine_validation':'no_policy_permission'};
}
