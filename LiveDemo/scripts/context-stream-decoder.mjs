// Test/evidence reader, not an execution or model authority. It observes complete
// sends; callers must separately check provider ACKs and local freshness status.
import assert from 'node:assert/strict';
export class ContextStreamDecoder {
  constructor() { this.parts=new Map();this.bases=new Map();this.states=[];this.spatials=[];this.state=null;this.spatial=null; }
  push(content) {
    if(content.startsWith('[game_context unavailable]')) {this.state=null;this.spatial=null;this.bases.clear();return;}
    if(content.startsWith('[game_spatial unavailable]')) {this.spatial=null;return;}
    const part=content.match(/^\[(game_context|game_spatial) (\d+) (\d+)\/(\d+)\]\n([\s\S]*)$/);
    if(part) {
      const key=part[1]+part[2];
      if(!this.parts.has(key))this.parts.set(key,{total:Number(part[4]),items:new Map()});
      this.parts.get(key).items.set(Number(part[3]),part[5]);return;
    }
    const complete=content.match(/^\[(game_context|game_spatial) (\d+) complete\](?:\n([\s\S]+))?$/);
    if(!complete)return;
    const [,_channel,sequence,inline]=complete,key=_channel+sequence,parts=this.parts.get(key);
    if(!inline)assert.equal(parts?.items.size,parts?.total,'all fragments precede complete');
    const payload=JSON.parse(inline ?? Array.from({length:parts.total},(_,i)=>parts.items.get(i+1)).join(''));
    this.parts.delete(key);
    if(_channel==='game_spatial') {
      this.spatials.push(payload);this.spatial=payload.scope===this.state?.scope?payload:null;return;
    }
    let state=payload;
    if(payload.changes) {
      assert.ok(this.bases.has(String(payload.base)),'delta requires a valid base');
      state=structuredClone(this.bases.get(String(payload.base)));
      const {objects,...fields}=payload.changes;Object.assign(state,fields);
      for(const change of objects ?? []) {
        const object=state.objects.find(o=>o.id===change.id);assert.ok(object);Object.assign(object,change);
      }
    }
    if(state.scope!==this.state?.scope)this.spatial=null;
    this.state=state;this.bases.set(sequence,state);this.states.push(state);
  }
  scene() {
    if(!this.state)return null;
    const state=structuredClone(this.state),spatial=this.spatial;
    if(!spatial || spatial.scope!==state.scope)return state;
    const objects=new Map(state.objects.map(o=>[o.ref,o]));
    const subjects=new Map((state.spatial_schema?.subjects ?? []).map(s=>[s.ref,s]));
    const flags=new Map(spatial.subjects.map(([ref,heading_known,moving,heading_source,bearing_origin])=>[ref,{heading_known,moving,heading_source,bearing_origin}]));
    for(const [i,x,y,z] of spatial.positions??[]) {assert.ok(objects.has(i));objects.get(i).position=[x,y,z];}
    for(const [i,d,r,f] of spatial.views??[]) {assert.ok(objects.has(i));objects.get(i).view_context={player_distance_m:d,player_right_m:r,player_forward_m:f};}
    const relations=spatial.format==='relative_v2'?spatial.relations.map(([ref,...values])=>{
      assert.equal(values.length,spatial.subject_refs.length*3);
      return [ref,spatial.subject_refs.map((s,i)=>[s,...values.slice(i*3,i*3+3)])];
    }):spatial.relations;
    if(state.spatial_schema)state.spatial={...state.spatial_schema,
      subjects:state.spatial_schema.subjects.map(s=>({...s,...flags.get(s.ref)})),
      relations:relations.map(([i,from])=>({target_id:objects.get(i).id,from:from.map(([s,d,v,b])=>({
        subject_id:subjects.get(s).id,distance_m:d,vertical_offset_m:v,bearing_deg:b}))}))};
    for(const object of state.objects)delete object.ref;
    for(const subject of state.spatial?.subjects ?? [])delete subject.ref;
    return state;
  }
}
