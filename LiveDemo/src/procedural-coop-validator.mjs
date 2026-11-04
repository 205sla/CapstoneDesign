// Offline designer/evaluator only. Never import this module into runtime model input.
import { createHash } from 'node:crypto';

export function validateManifest(manifest) {
  if (manifest.generator_version !== 1 || manifest.rooms?.length !== 3) throw Error('unsupported manifest');
  const rooms=manifest.rooms;
  for(const [r,room] of rooms.entries()) {
    if(!['role_and_latch','hold_and_relay','hold_and_toggle_latch'].includes(room.template) || room.room!==r || room.devices?.length!==2) throw Error('invalid room');
    for(const [i,d] of room.devices.entries()) if(d.index!==r*2+i || !['player','ai'].includes(d.role) || d.initial_active!==false ||
      d.zone!==r+(room.template==='hold_and_relay'&&i===1?1:0) || d.mode!==(i===0&&room.template!=='role_and_latch'?'hold':'toggle')) throw Error('invalid device');
  }
  const devices=rooms.flatMap(r=>r.devices), key=s=>[...s.z,s.bits,...s.h,s.latch].join(',');
  function active(s,d){return d.mode==='hold'?s.h.includes(d.index):!!(s.bits&(1<<d.index));}
  function open(s,r){return !!(s.latch&(1<<r)) || (rooms[r].template==='hold_and_relay'?active(s,devices[2*r]):devices.slice(2*r,2*r+2).every(d=>active(s,d)));}
  function settle(s){for(let r=0;r<3;r++)if(rooms[r].template==='hold_and_relay'?active(s,devices[2*r+1]):devices.slice(2*r,2*r+2).every(d=>active(s,d)))s.latch|=1<<r;return s;}
  function search(agents,checkRecovery) {
    const first={z:[0,0],bits:0,h:[-1,-1],latch:0};const nodes=[first],ids=new Map([[key(first),0]]),reverse=[[]],goals=[];
    for(let n=0;n<nodes.length;n++) {
      if(nodes.length>100000)throw Error('state budget exceeded');
      const s=nodes[n];if(agents.every(a=>s.z[a]===3))goals.push(n);
      const next=[];
      for(const a of agents) {
        // Leaving a plate happens BEFORE walking to a separated doorway. Checking
        // the old held state here would give the holder an impossible teleport.
        for(const delta of [-1,1]){const zone=s.z[a]+delta;const t=structuredClone(s);t.h[a]=-1;
          if(zone>=0&&zone<=3&&open(t,Math.min(zone,s.z[a]))){t.z[a]=zone;next.push(t);}}
        if(s.h[a]!==-1){const t=structuredClone(s);t.h[a]=-1;next.push(t);}
        for(const d of devices)if(d.zone===s.z[a]&&d.role===(a===0?'player':'ai')){
          const t=structuredClone(s);t.h[a]=-1;
          if(d.mode==='hold')t.h[a]=d.index;else t.bits^=1<<d.index;
          next.push(t);
        }
      }
      for(const raw of next){const t=settle(raw),k=key(t);let id=ids.get(k);if(id===undefined){id=nodes.length;ids.set(k,id);nodes.push(t);reverse.push([]);}reverse[id].push(n);}
    }
    let unrecoverable=null;
    if(checkRecovery){const good=new Set(goals),queue=[...goals];for(let n=0;n<queue.length;n++)for(const from of reverse[queue[n]])if(!good.has(from)){good.add(from);queue.push(from);}unrecoverable=nodes.length-good.size;}
    return {states:nodes.length,canFinish:goals.length>0,unrecoverable};
  }
  const cooperative=search([0,1],true),playerSolo=search([0],false),aiSolo=search([1],false);
  // This canonical form is valid only for this ordered, fixed grammar, not general graph isomorphism.
  const structure=rooms.map(r=>[r.template,...r.devices.map(d=>[d.mode,d.role,d.zone])]);
  return {valid:cooperative.canFinish&&cooperative.unrecoverable===0&&!playerSolo.canFinish&&!aiSolo.canFinish,
    cooperative,playerSolo,aiSolo,structure_hash:createHash('sha256').update(JSON.stringify(structure)).digest('hex'),
    split_group:'three_room_role_gate_v1',claim:'finite logical transitions only; engine collision/nav and human coordination require separate tests'};
}
