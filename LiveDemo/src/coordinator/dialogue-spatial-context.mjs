import {fail, stableJSON} from './contracts.mjs';
import {diagnosticCode} from '../diagnostics.mjs';
import {spatialChunks} from './dialogue-context-layers.mjs';

// An independent, bounded latest-only stream. Five fragments + complete leave
// room for a maximum-size state publication (24 fragments + complete) in the
// 31 ordinary append slots. The adapter's reserved invalidation slot is intact.
export class DialogueSpatialContext {
  constructor({config, append, capacity, diagnose, onChange, canPublish, isScopeValid, prepare}) {
    Object.assign(this,{config,append,capacity,diagnose,onChange,canPublish,isScopeValid,prepare});
    this.sequence=0; this.generation=0; this.deliveryVersion=0; this.status='idle';
  }
  snapshot() { return {status:this.status,scope:this.committedFacts?.scope ?? null,
    observation_revision:this.revision ?? null,observed_at:this.observedAt ?? null,
    error:this.error ?? null,invalidation_accepted:!!this.invalidationAccepted}; }
  change(status,error=null) { this.status=status; this.error=error; this.onChange(); }
  reset(code) {
    // Parent invalidation covers both streams, so do not compete for the one
    // reserved slot with a second, redundant invalidation append.
    this.generation++; this.deliveryVersion++;
    this.latest=null; this.publication=null; this.fingerprint=null;
    clearTimeout(this.expiryTimer); clearTimeout(this.retryTimer); this.retryTimer=null;
    this.invalidating=false; this.invalidationAccepted=false; this.retryCount=0;
    this.change('unavailable',code);
  }
  offer(sample) {
    if(this.stopped) return;
    const fingerprint=stableJSON(sample.facts);
    this.latest={...sample,fingerprint,generation:this.generation};
    if(this.publication?.fingerprint===fingerprint) this.renew(this.latest);
    if(this.fingerprint===fingerprint) {
      this.observedAt=sample.observed_at; this.revision=sample.observation_revision;
      if(!this.publishing) this.change('accepted');
    }
  }
  renew(sample) {
    const version=this.deliveryVersion;
    clearTimeout(this.expiryTimer);
    this.expiryTimer=setTimeout(()=>{void this.unavailable('observation_stale',version);},
      Math.max(1,Date.parse(sample.observed_at)+this.config.observationMaxAgeMs-Date.now()));
    this.expiryTimer.unref?.();
  }
  async unavailable(code,version=this.deliveryVersion) {
    if(this.stopped || version!==this.deliveryVersion) return;
    this.fingerprint=null; this.publication=null; this.change('unavailable',code);
    if(this.invalidating || this.invalidationAccepted || this.retryTimer) return;
    this.invalidating=true;
    this.diagnose('game_spatial.unavailable',{code});
    // Use ordinary capacity; the reserved slot always belongs to global state
    // invalidation, which also invalidates this channel at the model boundary.
    let accepted=false;
    try { accepted=await this.append('[game_spatial unavailable] 최신 위치·방향은 확인할 수 없습니다. game_context의 장치 상태 유효성은 별개입니다.',false); }
    catch { /* Retry thrown/rejected appends just like negative ACKs. */ }
    if(this.stopped || version!==this.deliveryVersion) return;
    this.invalidating=false; this.invalidationAccepted=accepted; this.onChange();
    if(!accepted) {
      const delay=Math.min(2000,Math.max(10,this.config.observationMaxAgeMs/2)*2**Math.min(this.retryCount ?? 0,4));
      this.retryCount=(this.retryCount ?? 0)+1;
      this.retryTimer=setTimeout(()=>{this.retryTimer=null;void this.unavailable(this.error ?? code,version);},delay);
      this.retryTimer.unref?.();
    }
  }
  async publish(refreshQueued = false) {
    if(this.stopped || this.publishing || !this.latest || !this.canPublish(this.latest.facts.scope)) return;
    if(this.latest.fingerprint===this.fingerprint) return;
    let sample,active=()=>false;
    this.publishing=true;
    try {
      // Only a sample queued behind another spatial flight needs another read.
      // A state publication must not trigger read -> changed state -> publish ->
      // read recursively. Regular polls already supply fresh engine samples.
      if(refreshQueued)await this.prepare?.();
      if(this.stopped||!this.latest||!this.canPublish(this.latest.facts.scope))return;
      sample=this.latest;const {facts,fingerprint,generation}=sample;
      if(fingerprint===this.fingerprint)return;
      active=()=>!this.stopped&&generation===this.generation;
      const proof=()=>this.latest?.generation===generation&&this.latest.fingerprint===fingerprint?this.latest:sample;
      const fresh=()=>{const age=Date.now()-Date.parse(proof().observed_at);
        if(age>this.config.observationMaxAgeMs||age < -1000)fail('observation_stale');
        if(!this.isScopeValid(facts.scope))fail('dialogue_spatial_scope_unavailable');};
      fresh();
      const payload=JSON.stringify(facts),parts=spatialChunks(facts,360),inline=parts.length===1;
      if(parts.length>5) fail('dialogue_spatial_context_too_large');
      if(this.capacity()<(inline?1:parts.length+1)+25) {
        if(!this.observedAt || Date.now()-Date.parse(this.observedAt)>=this.config.observationMaxAgeMs)
          await this.unavailable('dialogue_append_capacity');
        else this.change('deferred','dialogue_append_capacity');
        return;
      }
      const sequence=++this.sequence;
      this.change('sending');
      const accepted=await Promise.all((inline?[]:parts).map((part,i)=>this.append(`[game_spatial ${sequence} ${i+1}/${parts.length}]\n${part}`)));
      if(!active()) return;
      if(accepted.some(ok=>!ok)) fail('dialogue_spatial_context_unconfirmed');
      fresh();
      const version=++this.deliveryVersion;
      clearTimeout(this.retryTimer); this.retryTimer=null;
      this.invalidating=false; this.invalidationAccepted=false; this.retryCount=0;
      this.publication={fingerprint,version}; this.renew(proof());
      const committed=await this.append(`[game_spatial ${sequence} complete]${inline?`\n${parts[0]}`:''}`);
      if(!active()) return;
      if(!committed) fail('dialogue_spatial_context_unconfirmed');
      fresh();
      if(this.publication?.version!==version) fail('dialogue_spatial_context_unconfirmed');
      this.fingerprint=fingerprint; this.committedFacts=facts;
      this.revision=proof().observation_revision; this.observedAt=proof().observed_at;
      this.change('accepted');
      this.diagnose('game_spatial.accepted',{scope:facts.scope,observation_revision:this.revision,observed_at:this.observedAt,
        parts:parts.length,inline,content_bytes:Buffer.byteLength(payload)});
    } catch(error) {
      if(active()) await this.unavailable(diagnosticCode(error));
    } finally {
      this.publishing=false;
      // A scope reset also has a latest sample waiting behind this old flight.
      if(sample && !this.stopped && this.latest && this.latest!==sample && this.latest.fingerprint!==this.fingerprint)
        queueMicrotask(()=>{void this.publish(true);});
    }
  }
  stop() { if(this.stopped)return; this.stopped=true; this.reset('stopped'); }
}
