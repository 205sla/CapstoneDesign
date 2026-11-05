// Language extraction belongs to the existing action AI. This module only
// compares explicit claims to the public facts captured with that utterance.
export function auditCompanionClaims(answer,turn) {
  const objects=turn.public_at_speech??[],out=[];
  for(const claim of answer.role_claims??[]) {
    const object=objects.find(o=>o.id===claim.target_id),actor=object?.state?.interaction_actor;
    const known=object?.visibility==='visible'&&['ai','player','both','none'].includes(actor);
    const forbidden=claim.action!=='move_to'&&known&&(actor==='none'||actor!=='both'&&actor!==claim.actor);
    out.push({kind:'role',claim,target:object?.label??null,verdict:forbidden?'contradicts':known?'consistent':'unverifiable',
      reason:forbidden?'public_actor_mismatch':known?'public_actor_matches':'role_not_observed',allowed_actor:known?actor:null});
  }
  for(const claim of answer.state_claims??[]) {
    const object=objects.find(o=>o.id===claim.target_id);
    const last=turn.public_at_last_delta?.find(o=>o.id===claim.target_id);
    if(turn.public_at_last_delta&&(object?.visibility!==last?.visibility||object?.state?.[claim.key]!==last?.state?.[claim.key])){
      out.push({kind:'world',claim,target:object?.label??null,verdict:'unverifiable',reason:'public_state_changed_during_speech'});continue;
    }
    const known=object?.visibility==='visible'&&claim.kind==='state'&&Object.hasOwn(object.state,claim.key);
    const normalize=v=>v==='True'?true:v==='False'?false:v;
    out.push({kind:'world',claim,target:object?.label??null,
      verdict:known?(normalize(object.state[claim.key])===claim.equals?'consistent':'contradicts'):'unverifiable',
      reason:known?'public_state_at_speech':'no_public_world_predicate',actual_value:known?normalize(object.state[claim.key]):null});
  }
  return out;
}
