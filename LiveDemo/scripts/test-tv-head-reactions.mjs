// Real Unreal PCM playback + real Decisions; dialogue packets are controlled fixtures.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdir,writeFile,readFile,rename,stat} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {createDemoServer} from '../src/server.mjs';
const root=fileURLToPath(new URL('../../',import.meta.url));
const arg=n=>process.argv.find(a=>a.startsWith(`--${n}=`))?.slice(n.length+3);
const output=resolve(arg('output')??join(root,'Saved/TVHeadReaction_20261112/engine-priority'));
const keyFile=arg('key-file');if(!keyFile)throw Error('--key-file required');
await mkdir(output,{recursive:true});
const pause=ms=>new Promise(r=>setTimeout(r,ms));let child,exited=false,live;
const report={scope:'Actual Unreal playback and Decisions; controlled human transcript/AI PCM overlap; no dialogue model invocation',checks:[],observations:[],expressions:[],ok:false};
class FixtureSession {
  constructor(options){Object.assign(this,options);this.state='idle';this.id='fixture-voice';}
  snapshot(){return {id:this.id,state:this.state,transport:'native_websocket',command_transcription:'fixture'};}
  async create(){this.state='connecting';this.onChange();await pause(0);this.state='connected';this.onChange();return this.snapshot();}
  async close(){clearInterval(this.timer);this.state='closed';this.onChange();return this.snapshot();}
  setMuted(){} appendAudio(){}
  say(text,sourceId){
    clearInterval(this.timer);this.onEvent({type:'transcript',speaker:'ai',delta:text,...(sourceId?{source_id:sourceId}:{})});
    let frame=0,tail=0;this.speaking=true;this.timer=setInterval(()=>{
      const pcm=Buffer.alloc(960);const voiced=this.speaking;
      for(let i=0;i<480;i++)pcm.writeInt16LE(voiced?Math.round(Math.sin((frame*480+i)*2*Math.PI*180/24000)*3500):0,i*2);
      this.onEvent({type:'audio.output',audio:pcm.toString('base64'),...(sourceId?{source_id:sourceId}:{})});
      ++frame;if(!this.speaking)tail++;if(tail>=45||frame>=1500){clearInterval(this.timer);this.finished=true;if(sourceId)this.onEvent({type:'speech.source_end',response_id:sourceId.split(':')[0],cancelled:false});}
    },20);
  }
}
const demo=createDemoServer({port:0,diagnostics:{snapshot:()=>({enabled:true}),close(){},record(event,data){if(event==='presentation.expression')report.expressions.push(data);}},env:{COORDINATOR_MODE:'unreal',TV_HEAD_EXPRESSIONS:'1'},nativeSessionFactory:options=>live=new FixtureSession(options)});
const port=await demo.listen();
async function until(fn,ms=20000){const end=Date.now()+ms;while(Date.now()<end){if(await fn())return;if(exited)throw Error('engine_exited');await pause(80);}throw Error('timeout');}
async function fixture(step,extra={}){
  const id=randomUUID();await writeFile(join(output,'command.tmp'),JSON.stringify({id,step,...extra}));for(let n=0;;n++){try{await rename(join(output,'command.tmp'),join(output,'command.json'));break;}catch(error){if(!['EPERM','EBUSY'].includes(error.code)||n>=20)throw error;await pause(20);}}
  let r;await until(async()=>{try{r=JSON.parse(await readFile(join(output,'result.json'),'utf8'));return r.id===id;}catch{return false;}},120000);
  assert.ok(r.ok,r.error);return r;
}
try {
  child=spawn(arg('editor')??'C:/Program Files/Epic Games/UE_5.8/Engine/Binaries/Win64/UnrealEditor-Cmd.exe',[
    join(root,'CapstoneDesign.uproject'),'/Game/Maps/LV_Test1016_Observation','-game','-RenderOffscreen','-windowed','-ResX=1280','-ResY=960','-unattended','-nosplash',
    '-GPTLiveCoordinator','-GPTLiveTypedVoice',`-GPTLivePort=${port}`,`-GPTLiveKeyFile=${keyFile}`,'-EnablePlugins=PythonScriptPlugin',
    `-ExecCmds=py '${join(root,'LiveDemo/scripts/tv-head-fixture.py').replaceAll('\\','/')}'`,`-abslog=${join(output,'unreal.log')}`],
    {cwd:root,windowsHide:true,stdio:'ignore',env:{...process.env,CAPSTONE_TV_TEST_DIR:output}});
  child.once('exit',()=>exited=true);child.once('error',()=>exited=true);
  let initial=await fixture('inspect');report.initial=initial;assert.equal(initial.parts.length,2);assert.ok(initial.head_hidden);assert.ok(initial.parts.every(p=>p.socket==='neck_02'&&p.collision.includes('NO_COLLISION')));
  report.checks.push('existing_companion_has_tv_meshes_head_hidden_collision_off');
  await fixture('camera');await pause(8000);await fixture('camera');
  await until(async()=>{const r=await fixture('start');return r.accepted;});await until(()=>live?.state==='connected');
  const human=(phase,source_id,text)=>live.onEvent({type:'presentation.user',phase,source_id,text});
  human('start','human-1');human('final','human-1','잘했어! 네 덕분에 해결했어. 정말 고마워!');
  let r;await until(async()=>{r=await fixture('inspect');return r.expression==='happy'&&r.expression_source==='user'&&r.mouth<.02;});
  report.observations.push({case:'human_thanks_while_listening',...r});report.checks.push('human_reaction_without_ai_audio');
  await fixture('screenshot',{name:'listening-happy'});await pause(500);
  live.say('미안해. 내가 네 말을 잘못 이해했어. 다음에는 제대로 확인할게.','r1:item1');
  await until(async()=>{r=await fixture('inspect');return r.expression==='apologetic'&&r.expression_source==='ai'&&r.mouth>.02;});
  report.observations.push({case:'ai_priority_over_human',...r});report.checks.push('ai_speech_overrides_human_reaction');
  await fixture('screenshot',{name:'speaking-apologetic'});await pause(400);
  const priorHumanResults=report.expressions.filter(e=>e.type==='expression.result'&&e.source==='user').length;
  human('start','human-2');human('final','human-2','정말 잘했어! 함께 해 줘서 고마워!');
  await until(()=>report.expressions.filter(e=>e.type==='expression.result'&&e.source==='user').length>priorHumanResults);
  await until(async()=>{r=await fixture('inspect');return r.mouth>.02&&r.expression_source==='ai';});assert.equal(r.expression,'apologetic');
  report.checks.push('new_human_result_cannot_override_playing_ai');live.speaking=false;
  await until(async()=>{r=await fixture('inspect');return r.expression_source==='user'&&r.expression==='happy'&&r.mouth<.02;});
  report.observations.push({case:'listener_resumes_after_ai',...r});report.checks.push('fresh_human_reaction_resumes_when_ai_stops');
  await fixture('screenshot',{name:'listening-resumed'});await pause(500);
  await until(async()=>{r=await fixture('inspect');return live.finished&&r.expression==='neutral'&&r.mouth<.02;},10000);
  report.checks.push('listener_reaction_expires');
  human('start','human-3');human('final','human-3','저 아래로 떨어질까 봐 무서워.');
  await until(async()=>{r=await fixture('inspect');return r.expression==='concerned'&&r.expression_source==='user';});
  await fixture('screenshot',{name:'listening-concerned'});await pause(500);
  human('cancel');await until(async()=>{r=await fixture('inspect');return r.expression==='neutral';});
  report.checks.push('human_cancel_clears_reaction');
  await live.close();await pause(200);assert.equal((await fixture('inspect')).expression,'neutral');report.checks.push('disconnect_returns_neutral');
  report.ok=true;
}catch(error){report.error=error.message;throw error;}
finally{
  await writeFile(join(output,'report.json'),JSON.stringify(report,null,2));
  if(child&&!exited){try{await fixture('quit');await pause(1000);}catch{}if(!exited)child.kill();}
  await demo.close();console.log(JSON.stringify({ok:report.ok,checks:report.checks,error:report.error,output}));
}
