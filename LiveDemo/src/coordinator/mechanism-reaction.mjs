const mechanisms = {
  hazard: ['property.bHazardRunning', '위험물'],
  bridge: ['property.bEffectActive', '다리'],
  platform: ['property.bMoving', '발판'],
};

function motion(before, after) {
  if (!before || !after) return '움직이기 시작했어';
  const dz = after[2] - before[2], horizontal = Math.hypot(after[0]-before[0], after[1]-before[1]);
  if (Math.abs(dz) > Math.max(2, horizontal)) return dz > 0 ? '올라가고 있어' : '내려가고 있어';
  return horizontal > 2 ? '옆으로 움직이고 있어' : '움직이기 시작했어';
}

// Compare consecutive visible samples. The same public property can mean
// different things for a bridge and a hazard. No lever wiring is inferred.
export class MechanismReactions {
  previous = new Map();
  pending = new Map();
  heard = new Map();

  sample(objects, now, voiceBusy=false) {
    const next = new Map();
    for (const {id, visibility, state, position} of objects) {
      const kind = state?.kind;
      if (visibility !== 'visible' || !Object.hasOwn(mechanisms, kind)) continue;
      const value = state[mechanisms[kind][0]];
      if (![true,false,'True','False'].includes(value)) continue;
      const active = value === true || value === 'True';
      next.set(id,{kind,active,position});
      const prev = this.previous.get(id);
      if (!prev || prev.kind !== kind || prev.active === active) continue;
      const verb = kind === 'bridge' ? (active?'생겼어':'사라졌어') :
        !active ? '멈췄어' : kind === 'platform' ? motion(prev.position,position) : '움직이기 시작했어';
      this.pending.set(id,{id,kind,verb,active,at:now,availableAt:now});
    }
    this.previous = next;
    for (const [id,e] of this.pending){
      if(voiceBusy)e.availableAt=now;
      if (!this.current(e) || now-e.availableAt > 6500) this.pending.delete(id);
    }
    for (const [key,at] of this.heard) if(now-at>12000)this.heard.delete(key);
  }
  current(e) {
    const state=this.previous.get(e.id);
    return state?.kind===e.kind && state.active===e.active && e.at>(this.userTurnAt??-Infinity);
  }
  supersede(now){this.userTurnAt=now;this.pending.clear();}
  take(now) {
    const events=[...this.pending.values()];
    if(!events.length)return null;
    const first=events[0];
    const group=events.filter(e=>e.kind===first.kind && e.verb===first.verb && e.at===first.at);
    for(const e of group)this.pending.delete(e.id);
    const key=JSON.stringify([first.kind,first.verb,group.map(e=>e.id).sort()]);
    if(this.heard.has(key))return null;
    const noun=mechanisms[first.kind][1];
    const subject=noun+(first.kind==='bridge'?'가':'이');
    return {
      text:subject+' '+first.verb+'!',
      valid:()=>group.every(e=>this.current(e)),
      heard:()=>this.heard.set(key,now),
      retry:()=>{
        for(const e of group)if(this.current(e) && !this.pending.has(e.id))this.pending.set(e.id,e);
      }
    };
  }
}
