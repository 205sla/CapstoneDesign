import {createHash} from 'node:crypto';
import {stableJSON} from './contracts.mjs';

// Transport projection only. Action reasoning still uses the original validated
// observation. No map names, semantic state-key guessing, or new rounding here.
export function dialogueContextLayers(facts, {map_instance_id=null,observer_id=null,agent_context=null}={}, {relativeOnly=false,stationaryRoutes=false}={}) {
  const {spatial, objects, ...fields} = facts;
  const stateObjects = objects.map(({position, view_context, ...object},ref) => ({...object,ref}));
  const schema = spatial ? {
    ...Object.fromEntries(Object.entries(spatial).filter(([key]) => !['subjects','relations'].includes(key))),
    subjects: spatial.subjects.map(({id,role},ref) => ({id,role,ref})),
  } : null;
  const boundary={map_instance_id,observer_id,agent_id:agent_context?.agent_id ?? null,
    observation_session:agent_context?.observation_session ?? null,respawn_epoch:agent_context?.respawn_epoch ?? 0,active_scope_ids:[...(agent_context?.active_scope_ids ?? [])].sort()};
  const scope = createHash('sha256').update(stableJSON({boundary,map:fields.map, coordinate_frame:fields.coordinate_frame,
    objects:stateObjects.map(({id,label,kind,visibility})=>({id,label,kind,visibility})), spatial_schema:schema})).digest('hex').slice(0,16);
  const objectIndex = new Map(objects.map((o,i)=>[o.id,i]));
  const inTransit = new Set(stationaryRoutes ? objects.filter(o => o.state.lift_route && o.state.moving === true).map(o=>o.id) : []);
  const subjectIndex = new Map((schema?.subjects ?? []).map((s,i)=>[s.id,i]));
  // Dialogue needs measured relationships, not three redundant representations
  // of the same scene. Keep the full action observation and legacy/grid format.
  // Fixed subject refs, not dictionary array order, define each triple below.
  // Legacy maps can expose a camera view without a measured player subject.
  // Those views are not redundant with agent-only relative facts.
  const relative=relativeOnly&&spatial?.subjects.length>0&&
    (!objects.some(o=>o.view_context)||spatial.subjects.some(s=>s.role==='player'));
  return {
    state: {...fields, scope, spatial_schema:schema, objects:stateObjects},
    spatial: {
      scope, format:relative?'relative_v2':'refs_v1',
      ...(relative?{subject_refs:schema.subjects.map(s=>s.ref)}:{positions: objects.flatMap((o,i)=>inTransit.has(o.id)?[]:[[i,...o.position]]),
      views: objects.flatMap((o,i)=>o.view_context && !inTransit.has(o.id) ? [[i,o.view_context.player_distance_m,
        o.view_context.player_right_m,o.view_context.player_forward_m]] : [])}),
      subjects: (spatial?.subjects ?? []).map((s,ref)=>[ref,s.heading_known,s.moving,s.heading_source,s.bearing_origin]),
      relations: (spatial?.relations ?? []).filter(r=>!inTransit.has(r.target_id)).map(r=>relative?[objectIndex.get(r.target_id),...schema.subjects.flatMap(s=>{
        const v=r.from.find(v=>v.subject_id===s.id);
        return v?[v.distance_m,v.vertical_offset_m,v.bearing_deg]:[null,null,null];
      })]:[objectIndex.get(r.target_id),r.from.map(v=>[subjectIndex.get(v.subject_id),v.distance_m,v.vertical_offset_m,v.bearing_deg])]),
    },
  };
}

export function contextChunks(value, maxBytes=320) {
  const result=[]; let part='',size=0;
  for(const character of value) {
    const bytes=Buffer.byteLength(character);
    if(size+bytes>maxBytes) { result.push(part); part=''; size=0; }
    part+=character; size+=bytes;
  }
  if(part) result.push(part);
  return result;
}

// Spatial JSON contains short keys and numbers. Keep each token intact so a
// sign/decimal cannot be split across model messages. Preserve exact bytes.
export function spatialChunks(facts,maxBytes=320) {
  const json=JSON.stringify(facts),tokens=json.match(/"(?:[^"\\]|\\.)*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null|[{}\[\]:,]/g);
  const parts=[];let part='';
  for(const token of tokens) {
    if(Buffer.byteLength(token)>maxBytes)throw Error('dialogue_spatial_token_too_large');
    if(Buffer.byteLength(part+token)>maxBytes) {parts.push(part);part='';}
    part+=token;
  }
  if(part)parts.push(part);
  return parts;
}
