// Local A/B only. Model and synthesis delays come from the 19:57 session;
// the game dialogue coordinator and its first PCM output event run normally.
import {resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {setTimeout as wait} from 'node:timers/promises';
const source=process.argv.slice(2).find(a=>!a.startsWith('--'));
const root=source?pathToFileURL(resolve(source)+'/'):new URL('../src/',import.meta.url);
const windowsVoice=process.argv.includes('--windows-voice');
const localSynth=fileURLToPath(new URL('test1016-local-speech-sample.ps1',import.meta.url));
const run=promisify(execFile);
const {CoordinatorRuntime}=await import(new URL('coordinator/runtime.mjs',root));
const {Test1016VoiceSession}=await import(new URL('test1016-voice-session.mjs',root));

async function replay(question, actionMs, dialogueMs, speechMs, interrupt=false){
  let start, first, asks=0, generations=0, classifications=0, text;
  const timers=[];
  const runtime=new CoordinatorRuntime({env:{COORDINATOR_MODE:'mock',COORD_TEST1016_TURNS:'1',COORD_COOPERATIVE_PLAY:'1'},
    actionModel:{async cooperate(input){
      classifications++;await wait(actionMs);
      return {intent:'keep',basis:'information',plan:null,proposal_id:null,next_step:null,release:false,
        evidence_ids:input.user_turns.map(u=>u.utterance_id),question:'',turn_reply:'talk'};
    }}});
  const heard=Promise.withResolvers();
  const voice=new Test1016VoiceSession({env:{},onEvent:e=>{
    if(e.type==='transcript')text=e.delta;
    if(e.type==='audio.output' && first===undefined){first=performance.now()-start;heard.resolve();}
  },synthesis:{async stream(_client,line,signal){
    if(windowsVoice){
      const {stdout}=await run('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','RemoteSigned','-File',localSynth,
        Buffer.from(line,'utf8').toString('base64')],{windowsHide:true,signal}).catch(error=>{
          if(!signal.aborted)heard.reject(error);
          throw error;
        });
      const packet=Buffer.from(stdout.trim(),'base64');
      if(packet.length!==1920)throw Error('expected one actual 40ms Korean PCM packet');
      return {body:[packet]};
    }
    await wait(speechMs,undefined,{signal});return {body:[Buffer.alloc(1920)]};
  }}});
  const d=runtime.createDialogue({turnVoice:{
    async reply(_payload,signal){generations++;await wait(dialogueMs,undefined,{signal});
      const line=interrupt?'내 쪽 주황 레버부터 당겨볼게.':question.includes('맡')?'내 쪽 노란 레버 조작을 맡는다는 말이었어.':'지금은 가만히 쉬고 있어.';
      return {mode:'reply',text:line};},speak:voice.speak.bind(voice)}});
  const send=(id)=>{asks++;d.transcriptionStarted({id});d.completedTranscript({id,text:question,start_ms:0,end_ms:600});};
  try {
    if(question.includes('맡')){
      const c=runtime.coordinator,o=await c.observe();
      o.known_objects.push({id:'chosen',label:'test lever',visibility:'visible',position:[0,0,0],state:{kind:'lever',color:'yellow',interaction_actor:'ai'}});
      c.observe=async()=>structuredClone(o);c.epoch=1;c.task={task_id:'task',task_epoch:1,state:'completed'};
      c.operation={...c.context,task_id:'task',task_epoch:1,operation_id:'op',action:{action:'interact',target_id:'chosen',arguments:{}},
        target_kind:'lever',status:'completed',result:{confirmed:true,interaction_applied:true}};
    }
    start=performance.now();send('question');
    if(interrupt){
      timers.push(setTimeout(()=>d.transcriptionStarted({id:'empty'}),4221),
        setTimeout(()=>d.rejectTranscription({id:'empty',reason:'no_recognized_speech'}),6396),
        setTimeout(()=>{if(first===undefined)send('repeat');},31627));
    }
    timers.push(setTimeout(()=>heard.reject(Error('no first PCM within 46 seconds')),46000));
    await heard.promise;await wait(55);
    return {question,asks,classifications,generations,tts:windowsVoice?'Windows Heami offline':'fixed recorded delay',first_pcm_s:+(first/1000).toFixed(3),text};
  }finally{timers.forEach(clearTimeout);runtime.close();}
}
console.log(JSON.stringify(await Promise.all([
  replay('뭐해?',0,3143,1513),
  replay('뭘 맡으냐고',4671,4899,1211),
  replay('뭐 해야 돼?',0,6944,1179,true)
]),null,2));
