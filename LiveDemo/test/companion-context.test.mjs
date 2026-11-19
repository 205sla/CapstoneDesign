import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {ChatActionModel} from '../src/coordinator/chat-action-model.mjs';
import {currentMotion,executionSpeech,executionStatusQuestion,spokenExecutionFact} from '../src/coordinator/execution-speech.mjs';
import {GameDialogueAdapter} from '../src/coordinator/dialogue-adapter.mjs';
import {EventEmitter} from 'node:events';
import {cases,contextInput} from '../quality/companion-context-cases.mjs';
const world=JSON.parse(await readFile(new URL('./fixtures/puzzle-lab-human-context.json',import.meta.url),'utf8'));

async function wire(input) {
  let body;
  const model=new ChatActionModel({url:'http://localhost:1234/v1/chat/completions',model:'fixture',profile:'reliable_lab',fetchImpl:async(_,options)=>{
    body=JSON.parse(options.body);
    return new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:'{"kind":"keep_current"}'}}]}));
  }});
  await model.decide(input);return JSON.parse(body.messages.at(-1).content);
}
test('admission retains bounded speaker-tagged context and actual result evidence without inventing agreement',async()=>{
  const input=contextInput({...cases[9],holding:true},world);
  input.dialogue.unshift(...Array.from({length:8},(_,i)=>({...input.dialogue[0],utterance_id:`old-${i}`,text:`old context ${i}`})));
  const body=await wire(input), cc=body.conversation_context;
  assert.deepEqual(cc.dialogue,input.dialogue.slice(-6).map(({speaker,text})=>({speaker,text})));
  assert.equal(cc.history_window.omitted_dialogue,4);
  assert.deepEqual(cc.recent_results[0].result,input.recent_results[0].result);
  assert.equal(body.current_execution.action.target_id,'ledge');
  assert.equal(body.objects.find(o=>o.id==='circle').interaction_actor,'ai');
  assert.equal(Object.hasOwn(cc,'accepted_plan'),false);
  input.user_request.source='voice_recovered';
  assert.equal(Object.hasOwn(await wire(input),'conversation_context'),false,'recovery still excludes assistant promises');
});
test('history character truncation is explicit, never a fabricated summary or stale authorization',async()=>{
  const input=contextInput({...cases[5],dialogue:[['user','x'.repeat(2100)],['assistant','짧은 답']]},world);
  const {conversation_context:c}=await wire(input);
  assert.deepEqual(c.dialogue,[{speaker:'assistant',text:'짧은 답'}]);
  assert.equal(c.history_window.omitted_dialogue,1);
});
function state() {
  const context={session_id:'s',map_instance_id:'m',observer_id:'npc'};
  return {context,task:{task_id:'t',task_epoch:1,state:'running'},
    operation:{...context,task_id:'t',task_epoch:1,operation_id:'o',target_label:'대상',status:'dispatching',phase:null,
      action:{action:'move_to',target_id:'target',arguments:{}},result:null}};
}
test('intention and acceptance do not become motion, contact or completion evidence',()=>{
  const c=state();assert.equal(executionSpeech(c).kind,'dispatching');
  c.operation.status='accepted';assert.equal(executionSpeech(c).kind,'ready');
  c.operation.status='running';assert.equal(executionSpeech(c).kind,'ready');
  c.operation.phase='moving';assert.equal(executionSpeech(c,'motion').kind,'ready');
  c.operation.result={confirmed:true};assert.equal(executionSpeech(c,'motion').kind,'moving');
  c.operation.phase=null;assert.equal(executionSpeech(c,'motion').kind,'ready');
  c.operation.result=null;
  c.operation.status='completed';assert.equal(executionSpeech(c).kind,'unknown');
  c.operation.result={confirmed:true,arrived:true};assert.equal(executionSpeech(c).kind,'arrived');
  c.operation.map_instance_id='another-map';assert.equal(executionSpeech(c).kind,'unknown');
});
test('persistent holding cannot become passage completion or confirmed release without real release evidence',()=>{
  const c=state();c.operation.action={action:'hold_plate',target_id:'target',arguments:{until:'cancelled'}};
  c.operation.status='running';c.operation.phase='holding';c.operation.result={confirmed:true,plate_held:true};
  assert.equal(executionSpeech(c).kind,'holding');
  c.operation.status='completed';Object.assign(c.operation.result,{player_passed:true,held_until_passage:true});
  assert.equal(executionSpeech(c).kind,'unknown');
  c.operation.status='cancelled';c.operation.result={confirmed:true,stopped:true};
  assert.equal(executionSpeech(c).kind,'unknown');
  c.operation.result.released=true;assert.equal(executionSpeech(c).kind,'stopped');
});
test('movement belongs to the current pawn and task until stop, cancellation or replacement',()=>{
  for (const change of [
    c => { c.operation.observer_id = 'other'; }, c => { c.operation.session_id = 'another'; },
    c => { c.task.task_id = 'new'; }, c => { c.epoch = 2; }, c => { c.operation.cancelRequested = true; },
    c => { c.operation.phase = null; }, c => { c.task.state = 'failed'; }, c => { c.closed = true; }
  ]) {
    const c=state();
    Object.assign(c.operation,{status:'running',phase:'moving',result:{confirmed:true}});
    assert.equal(currentMotion(c),c.operation);
    change(c);
    assert.equal(currentMotion(c),null);
    assert.notEqual(executionSpeech(c,'motion').kind,'moving');
  }
  assert.equal(executionStatusQuestion('너 지금 가고 있어?'),'motion');
  assert.equal(executionStatusQuestion('아직도 걷는 중이야? 오른쪽으로 가 줘.'),null);
  assert.equal(executionStatusQuestion('지금 가고 있어.'),null);
  assert.equal(spokenExecutionFact('moving','아니, 안 가고 있어.'),false);
  assert.equal(spokenExecutionFact('moving','이동 중은 아니야.'),false);
  assert.equal(spokenExecutionFact('idle','아직 움직이진 않았어.',{query:'motion'}),true);
});
test('both dialogue paths receive complete quiet intent data and deduplicate holding heartbeats',t=>{
  for(const transcribed of [true,false]) {
    const c=Object.assign(new EventEmitter(),state(),{epoch:1});
    const sent=[], d=new GameDialogueAdapter({coordinator:c,send:e=>sent.push(e),config:{maxHistory:30,maxUtterances:30,appendTimeoutMs:5000}});
    t.after(()=>d.dispose());d.transcriptionAuthority=transcribed;
    c.operation.target_label='아주 긴 대상 이름😀'.repeat(40);
    d.update({task_id:'t',task_epoch:1,state:'dispatching'});
    const executionFacts=()=>{
      const complete=[],parts=new Map();
      for(const event of sent){
        assert.equal(event.type,'session.thinking.append');assert.ok(Buffer.byteLength(event.content)<=400);
        if(event.content.startsWith('companion_execution '))complete.push(JSON.parse(event.content.slice(20)));
        if(event.content.startsWith('companion_fact_part ')){
          const p=JSON.parse(event.content.slice(20));if(!parts.has(p.id))parts.set(p.id,[]);parts.get(p.id).push(p);
        }
      }
      for(const group of parts.values()){
        assert.equal(group.length,group[0].total,'all fragments must arrive');
        const text=group.sort((a,b)=>a.part-b.part).map(p=>p.text).join('');
        assert.ok(text.startsWith('companion_execution '));complete.push(JSON.parse(text.slice(20)));
      }
      return complete;
    };
    assert.equal(executionFacts()[0].fact,'dispatching');assert.equal(executionFacts()[0].target,c.operation.target_label);
    c.operation.action={action:'hold_plate',target_id:'target',arguments:{until:'cancelled'}};
    c.operation.status='running';c.operation.phase='holding';c.operation.result={confirmed:true,plate_held:true};
    const holding={task_id:'t',task_epoch:1,state:'running',phase:'holding'};
    d.update(holding);d.update(holding);
    assert.equal(executionFacts().filter(f=>f.fact==='holding').length,1);
    // Do not require an output phrase; the dialogue model chooses wording.
    c.task.state='completed';
  }
});

test('cooperative execution remains grounded across ASR request boundaries; acceptance and missing completion proof do not',t=>{
 const c=Object.assign(new EventEmitter(),state(),{commands:new Map(),config:{cooperativePlay:true},cancel:()=>{}});
 c.task.cooperative={agreement_id:'agreement',step_key:'step'};
 const sent=[],events=[],d=new GameDialogueAdapter({coordinator:c,send:e=>sent.push(e),config:{maxHistory:30,maxUtterances:30,appendTimeoutMs:5000},onDiagnostic:(event,data)=>events.push({event,data})});
 t.after(()=>d.dispose());d.open.set('assistant',{text:'지금 네 쪽으로 이동 중이야.'});
 c.operation.status='running';c.operation.phase='moving';c.operation.result={confirmed:true};d.checkSpokenState();assert.equal(sent.length,0);
 c.operation.status='accepted';d.checkSpokenState();assert.equal(sent.length,1);
 d.groundingNotices.clear();sent.length=0;c.operation.status='completed';c.operation.result=null;d.open.get('assistant').text='도착했어.';
 d.checkSpokenState();assert.equal(sent.length,1,'terminal label alone cannot confirm arrival');
 d.groundingNotices.clear();sent.length=0;c.operation.result={confirmed:true,arrived:true};d.checkSpokenState();assert.equal(sent.length,0);
 c.operation.map_instance_id='old-map';d.checkSpokenState();assert.equal(sent.length,1,'stale identity cannot ground a claim');
});


test('short physical progress coalesces into completion while sustained motion and hold remain visible',async t=>{
 const {VoiceTestClock}=await import('./helpers/voice-clock.mjs');
 const clock=new VoiceTestClock(),c=Object.assign(new EventEmitter(),state(),{epoch:1,config:{cooperativePlay:true},cancel(){}});
 const sent=[],d=new GameDialogueAdapter({coordinator:c,send:e=>sent.push(e),clock,config:{maxHistory:30,maxUtterances:30,appendTimeoutMs:5000}});
 t.after(()=>d.dispose());d.transcriptionAuthority=true;
 const update=(status,phase=null,result=null)=>{c.operation.status=status;c.operation.phase=phase;c.operation.result=result;c.task.state=status;d.update({task_id:'t',task_epoch:1,state:status,phase});};
 const facts=()=>sent.filter(x=>x.content.startsWith('companion_execution ')).map(x=>JSON.parse(x.content.slice(20)).fact);
 update('running','moving',{confirmed:true});await clock.advance(800);update('completed',null,{confirmed:true,arrived:true});await clock.advance(500);
 assert.deepEqual(facts(),['arrived']);assert.ok(sent.some(x=>x.type==='session.commentary.append'));
 c.operation={...c.operation,operation_id:'next',result:null};update('running','moving',{confirmed:true});await clock.advance(1300);assert.equal(facts().at(-1),'moving');
 const instructions=()=>sent.filter(x=>x.type==='session.instructions.append');
 const afterStart=instructions().length;
 update('running','moving',{confirmed:true});assert.equal(instructions().length,afterStart);
 update('running',null);assert.equal(facts().at(-1),'ready');
 assert.equal(instructions().length,afterStart+1,'revoke speech permission immediately when the pawn stops');
 c.operation.action={action:'hold_plate',target_id:'target',arguments:{until:'cancelled'}};update('running','holding',{confirmed:true,plate_held:true});assert.equal(facts().at(-1),'holding');
 c.task.state='completed';
});
