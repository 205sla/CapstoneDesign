import test from 'node:test';
import assert from 'node:assert/strict';
import { validateManifest } from '../src/procedural-coop-validator.mjs';
function manifest(bits,variant){return {generator_version:1,rooms:['role_and_latch','hold_and_relay',variant].map((template,r)=>({room:r,template,devices:[0,1].map(i=>({index:r*2+i,mode:i===0&&template!=='role_and_latch'?'hold':'toggle',role:((bits>>r)&1)^i?'ai':'player',zone:r+(template==='hold_and_relay'&&i===1?1:0),initial_active:false}))}))};}
test('all 16 grammar/role structures solve cooperatively, recover from every reachable state and reject either solo actor',()=>{
 for(let bits=0;bits<8;bits++)for(const variant of ['role_and_latch','hold_and_toggle_latch']){
   const r=validateManifest(manifest(bits,variant));assert.equal(r.valid,true,JSON.stringify({bits,variant,...r}));assert.ok(r.cooperative.states>50);
 }
});
test('validator detects a role-permission regression allowing a solo player to finish',()=>{
 const m=manifest(0,'role_and_latch');m.rooms[1].template='role_and_latch';
 for(const room of m.rooms)for(const d of room.devices){d.role='player';d.mode='toggle';d.zone=room.room;}
 const r=validateManifest(m);assert.equal(r.valid,false);assert.equal(r.playerSolo.canFinish,true);
});
test('surface renaming and positions cannot split identical logic into independent training/test families',()=>{
 const m=manifest(5,'hold_and_toggle_latch'),renamed=structuredClone(m);
 for(const r of renamed.rooms)for(const d of r.devices){d.label='neutral';d.position=[99,100,0];}
 assert.equal(validateManifest(m).structure_hash,validateManifest(renamed).structure_hash);
 assert.equal(validateManifest(m).split_group,validateManifest(manifest(3,'role_and_latch')).split_group);
});
