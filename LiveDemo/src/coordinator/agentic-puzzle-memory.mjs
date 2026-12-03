import {readFile, mkdir, writeFile, rename} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const sessions=fileURLToPath(new URL('../../../Saved/AI/Sessions/',import.meta.url));
const output=fileURLToPath(new URL('../../../Saved/AI/AgenticMemory/',import.meta.url));
const terms=text=>[...new Set(String(text).toLowerCase().normalize('NFKC').match(/[\p{L}\p{N}]{2,}/gu)??[])];
const identity=o=>JSON.stringify([o.map_instance_id,o.agent_context?.observation_session,o.agent_context?.agent_id]);
const bool=x=>x===true||x==='True'?true:x===false||x==='False'?false:x;
export function memoryEvidenceIds(memory){
  return [...new Set([...(memory?.notes??[]).map(n=>n.id),
    ...(memory?.witnessed_patterns??[]).flatMap(p=>p.example_ids)])];
}

// Retain observable state transitions across rooms. Multiple meshes or fields in
// a single interaction are one witness, never a rule about how many objects move.
export function witnessedPatterns(notes) {
  const groups=new Map();
  for(const {fact} of notes){
    if(!fact?.color || fact.color==='unknown')continue;
    const effects=new Map();
    const moves=fact.effects.filter(e=>e.field==='actor.location' && typeof e.before==='string' &&
      typeof e.after==='string' && e.before!==e.after);
    if(moves.some(a=>a.kind==='agent' && moves.some(b=>b.kind==='character' && b.target_id!==a.target_id &&
      a.before===b.after && a.after===b.before)))effects.set('companions_exchanged_positions',new Set());
    for(const e of fact.effects){
      if(typeof e.before!=='boolean' || typeof e.after!=='boolean' || e.before===e.after)continue;
      if(!['property.bDoorOpen','property.bEffectActive','property.bHazardRunning','property.bMoving'].includes(e.field))continue;
      const key=e.kind+'.'+e.field.slice(9)+'='+e.after;
      if(!effects.has(key))effects.set(key,new Set());
      effects.get(key).add(e.target_id);
    }
    for(const [effect,targets] of effects){
      const key=JSON.stringify([fact.kind,fact.color,effect]);
      const group=groups.get(key)??{kind:fact.kind,color:fact.color,effect,example_ids:[],witness_count:0,counts:new Set()};
      if(targets.size && !fact.omitted_effects)group.counts.add(targets.size);
      group.witness_count++;
      group.example_ids=[...group.example_ids,fact.id].slice(-2);
      groups.set(key,group);
    }
  }
  return [...groups.values()].map(({counts,...g})=>counts.size>1?{...g,observed_target_count_varied:true}:g);
}

/** A-MEM-inspired notes, semantic links and revisions. Facts are immutable
 * engine witnesses; model-written note text is an interpretation, not authority. */
export class AgenticPuzzleMemory {
  constructor({diagnose=()=>{},persist=true,readArchive}={}) {
    Object.assign(this,{diagnose,persist,readArchive});this.notes=new Map();this.rooms=new Map();this.revision=0;
    this.writeQueue=Promise.resolve();
  }
  observe(o) {
    const c=o.agent_context;
    if(!c?.observation_session || !c.agent_id)return;
    const key=identity(o);
    if(this.identity!==key){this.cancelOrganization();this.identity=key;this.notes.clear();this.rooms.clear();this.revision=0;this.archiveAt=0;this.scope=null;}
    this.context={session:c.observation_session,agent:c.agent_id};
    const scope=JSON.stringify([...(c.active_scope_ids??[])].sort());
    if(this.scope && this.scope!==scope) {
      const ids=[...this.notes.values()].filter(n=>n.scope_ids.some(s=>JSON.parse(this.scope).includes(s))).map(n=>n.id);
      this.rooms.set(this.scope,{scope_ids:JSON.parse(this.scope),episode_ids:ids,status:'left',revision:++this.revision});
      while(this.rooms.size>32)this.rooms.delete(this.rooms.keys().next().value);
      this.diagnose('amem.room_closed',{scope_ids:JSON.parse(this.scope),episode_ids:ids});
      this.save();
    }
    this.scope=scope;
    for(const envelope of c.related_episodes??[]) {
      try {this.ingest(JSON.parse(envelope.detail),o);} catch { /* Malformed evidence is not a memory. */ }
    }
  }
  ingest(record,o) {
    const c=o.agent_context,a=record?.action,r=record?.action_result;
    if(record?.semantics!=='witnessed_action_window_not_causal_proof' || a?.origin!=='interaction' || r?.outcome!=='accepted' ||
      r.entity_id!==a.entity_id || r.action_event_id!==a.action_event_id || !a.action_event_id?.startsWith(c.observation_session+':') ||
      !/^experience:\d+$/.test(record.episode_id??'') || !Number.isFinite(record.last_sequence) ||
      record.last_sequence>c.experience_sequence || record.target_metadata?.valid!==true)return;
    const effects=[];
    for(const change of [...(record.changes??[]),...(record.physical_changes??[])]) {
      if(change.entity_id===a.entity_id)continue;
      const before=change.before?.state??{},after=change.after?.state??{};
      for(const key of new Set([...Object.keys(before),...Object.keys(after)])) {
        if(before[key]===after[key] || !/property\.|\.(?:location|rotation|collision|visible|hidden)$/.test(key))continue;
        effects.push({target_id:change.entity_id,kind:change.after?.metadata?.kind??change.before?.metadata?.kind,
          color:change.after?.metadata?.color??change.before?.metadata?.color,field:key,
          before:bool(before[key]??null),after:bool(after[key]??null)});
      }
    }
    const fact={id:record.episode_id,event:record.episode_id,at_game_s:record.game_time_seconds,
      scope_ids:record.scope_ids??[],target_id:a.entity_id,kind:record.target_metadata.kind,color:record.target_metadata.color,
      by:a.instigator_id===c.agent_id?'ai':'other_observed_actor',action_event_id:a.action_event_id,
      effects:effects.slice(0,16),omitted_effects:Math.max(0,effects.length-16),
      evidence:'accepted_interaction_and_observed_changes',causal_rule:false};
    const signature=JSON.stringify([record.last_sequence,record.closed_by,fact.effects]);
    const old=this.notes.get(fact.id);
    if(old?.signature===signature)return;
    const note={...old,id:fact.id,fact,scope_ids:fact.scope_ids,signature,
      keywords:old?.keywords??terms([fact.kind,fact.color,...effects.map(e=>e.field)].join(' ')),
      context:old?.context??'',links:old?.links??[],version:(old?.version??0)+1,dirty:true,
      revisions:[...(old?.revisions??[]),{version:(old?.version??0)+1,reason:'engine_evidence_updated'}].slice(-8)};
    this.notes.set(note.id,note);
    for(const room of this.rooms.values())if(note.scope_ids.some(s=>room.scope_ids.includes(s)) && !room.episode_ids.includes(note.id))
      room.episode_ids.push(note.id);
    while(this.notes.size>128){this.notes.delete(this.notes.keys().next().value);}
    ++this.revision;this.diagnose('amem.note_observed',{episode_id:note.id,version:note.version,effects:effects.length});
    this.save();
  }
  async refreshArchive(o) {
    this.observe(o);
    const c=o.agent_context;if(!c)return;
    if(Date.now()-(this.archiveAt??0)<900)return;
    this.archiveAt=Date.now();const captured=this.identity;
    try {
      let archive;
      if(this.readArchive)archive=await this.readArchive(o);
      else {
        // Only the current observer's own engine journal. Never scan other rooms,
        // agents, users or saved sessions, and never replay its action IDs.
        if(!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(c.observation_session) ||
           !/^entity-[a-f0-9]{16,64}$/i.test(c.agent_id))return;
        const text=await readFile(join(sessions,c.observation_session,'Agents',c.agent_id,'CurrentState.json'),'utf8');
        if(Buffer.byteLength(text)>8*1024*1024)return;
        archive=JSON.parse(text);
      }
      if(captured!==this.identity || archive?.session_id!==c.observation_session || archive.agent_id!==c.agent_id)return;
      for(const record of archive.action_episodes??[])this.ingest(record,o);
    } catch(error) {
      if(error.code!=='ENOENT')this.diagnose('amem.archive_unavailable',{code:error.code??'invalid_archive'});
    }
  }
  retrieve(query='',limit=3) {
    const tokens=terms(query);
    return [...this.notes.values()].map((n,i)=>({n,score:tokens.reduce((s,t)=>s+
      (JSON.stringify([n.keywords,n.context,n.fact.kind,n.fact.color,n.fact.effects]).toLowerCase().includes(t)?3:0),0),i}))
      .sort((a,b)=>b.score-a.score||b.i-a.i).slice(0,limit).map(x=>this.publicNote(x.n));
  }
  publicNote(n) {return {id:n.id,fact:structuredClone(n.fact),context:n.context,keywords:n.keywords,
    links:n.links.filter(id=>this.notes.has(id)),version:n.version,interpretation_is_not_new_observation:true};}
  cancelOrganization() { this.backgroundController?.abort(); }
  async prepare(o,{query='',organize,signal,background=false}={}) {
    await this.refreshArchive(o);
    const captured=this.identity;
    const candidates=this.retrieve(query,16);
    if(!candidates.length)return this.export(query,[]);
    if(background) {
      // Retrieval is immediate; interpretation/evolution never holds a spoken reply.
      if(organize && !this.backgroundJob && candidates.some(n=>this.notes.get(n.id)?.dirty) && !signal?.aborted) {
        const controller=new AbortController();this.backgroundController=controller;
        this.backgroundJob=this.prepare(o,{query,organize,signal:controller.signal})
          .catch(error=>this.diagnose('amem.background_failed',{code:error.code??'organization_failed'}))
          .finally(()=>{if(this.backgroundController===controller){this.backgroundJob=null;this.backgroundController=null;}});
      }
      return this.export(query);
    }
    const capturedScope=this.scope;
    const signatures=new Map(candidates.map(n=>[n.id,this.notes.get(n.id)?.signature]));
    let selected=this.retrieve(query,3).map(n=>n.id);
    if(organize) {
      const started=performance.now();
      this.diagnose('amem.organization_started',{query,candidate_count:candidates.length,stored_notes:this.notes.size});
      try {
        const decision=await organize({query,candidates,dirty_ids:candidates.filter(n=>this.notes.get(n.id)?.dirty).map(n=>n.id),
        catalog:[...this.notes.values()].map(n=>({id:n.id,kind:n.fact.kind,color:n.fact.color,
          scope_ids:n.scope_ids,at_game_s:n.fact.at_game_s,by:n.fact.by,keywords:n.keywords,links:n.links,
          context:n.context.slice(0,160),effects:n.fact.effects.slice(0,4).map(e=>({kind:e.kind,field:e.field,after:e.after}))})),
          current_scene:o.known_objects.filter(x=>x.visibility==='visible').map(x=>({id:x.id,kind:x.state?.kind,color:x.state?.color,
            actor:x.state?.interaction_actor,route:x.state?.approach_route,active:x.state?.device_active})),
          rooms:[...this.rooms.values()].slice(-8)},signal);
        if(signal?.aborted || this.identity!==captured || this.scope!==capturedScope)return this.export(query,[]);
        const allowed=new Set(this.notes.keys());
        for(const edit of decision.notes??[]) {
          const n=this.notes.get(edit.id);
          if(!n || !allowed.has(edit.id) || (signatures.has(edit.id) && signatures.get(edit.id)!==n.signature) || !Array.isArray(edit.keywords) || edit.keywords.length>12 ||
            edit.keywords.some(k=>typeof k!=='string'||k.length>60) || typeof edit.context!=='string' || edit.context.length>500 ||
            !Array.isArray(edit.links) || edit.links.some(id=>id===edit.id||!allowed.has(id)))continue;
          n.keywords=[...new Set(edit.keywords)];n.context=edit.context;n.links=[...new Set(edit.links)].slice(0,6);n.dirty=false;
          ++n.version;n.revisions=[...n.revisions,{version:n.version,reason:'semantic_context_and_links_updated'}].slice(-8);
        }
        if(Array.isArray(decision.selected_ids) && decision.selected_ids.every(id=>allowed.has(id)))
          selected=[...new Set(decision.selected_ids)].slice(0,3);
        ++this.revision;this.save();
        this.diagnose('amem.organization_completed',{elapsed_ms:Math.round(performance.now()-started),episode_ids:selected});
      } catch(error) {
        if(signal?.aborted)return this.export(query,[]);
        this.diagnose('amem.organization_failed',{code:error.code??error.message,elapsed_ms:Math.round(performance.now()-started)});
      }
    }
    this.diagnose('amem.retrieved',{query,episode_ids:selected,candidate_count:candidates.length,stored_notes:this.notes.size});
    return this.export(query,selected);
  }
  export(query,ids=this.retrieve(query,3).map(n=>n.id)) {
    ids=[...new Set(ids)].filter(id=>this.notes.has(id));
    for(const id of [...ids])for(const linked of this.notes.get(id).links)
      if(ids.length<3 && this.notes.has(linked) && !ids.includes(linked))ids.push(linked);
    return {method:'A-MEM-inspired structured notes, semantic linking and evolution',revision:this.revision,
      notes:ids.filter(id=>this.notes.has(id)).map(id=>this.publicNote(this.notes.get(id))),
      witnessed_patterns:witnessedPatterns(this.notes.values()),
      room_memories:[...this.rooms.values()].slice(-8).map(r=>({...r,episode_ids:r.episode_ids.filter(id=>this.notes.has(id)),
        lessons:r.episode_ids.filter(id=>this.notes.has(id)).slice(-3).map(id=>({episode_id:id,context:this.notes.get(id).context,
          observed_effects:this.notes.get(id).fact.effects.slice(0,4)}))})),stored_notes:this.notes.size,
      limit:'past_witnesses_only_not_current_permissions_or_global_causal_rules'};
  }
  save() {
    if(!this.persist||!this.context)return;
    const c=this.context;
    if(!/^[a-f0-9-]{36}$/i.test(c.session)||!/^entity-[a-f0-9]{16,64}$/i.test(c.agent))return;
    const body=JSON.stringify({schema_version:1,...c,revision:this.revision,notes:[...this.notes.values()],rooms:[...this.rooms.values()]});
    const directory=join(output,c.session),path=join(directory,c.agent+'.json');
    this.writeQueue=this.writeQueue.then(async()=>{await mkdir(directory,{recursive:true});
      await writeFile(path+'.tmp',body,'utf8');await rename(path+'.tmp',path);
    }).catch(error=>this.diagnose('amem.write_failed',{code:error.code}));
  }
}
