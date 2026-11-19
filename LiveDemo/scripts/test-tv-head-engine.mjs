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
const output=resolve(arg('output')??join(root,'Saved/TVHeadRuntime_20261112/engine'));
const keyFile=arg('key-file');if(!keyFile)throw Error('--key-file required');
await mkdir(output,{recursive:true});
const pause=ms=>new Promise(r=>setTimeout(r,ms));let child,exited=false,live;
const report={scope:'Actual Unreal attachment/material/playback and actual Decisions; synthetic AI speech packets, no dialogue model invocation',checks:[],observations:[],ok:false};
class FixtureSession {
  constructor(options){Object.assign(this,options);this.state='idle';this.id='fixture-voice';}
  snapshot(){return {id:this.id,state:this.state,transport:'native_websocket',command_transcription:'fixture'};}
  async create(){this.state='connecting';this.onChange();await pause(0);this.state='connected';this.onChange();return this.snapshot();}
  async close(){clearInterval(this.timer);this.state='closed';this.onChange();return this.snapshot();}
  setMuted(){} appendAudio(){}
  say(text,sourceId){
    clearInterval(this.timer);this.onEvent({type:'transcript',speaker:'ai',delta:text,...(sourceId?{source_id:sourceId}:{})});
    let frame=0;this.timer=setInterval(()=>{
      const pcm=Buffer.alloc(960);const voiced=frame<190&&frame%40<30;
      for(let i=0;i<480;i++)pcm.writeInt16LE(voiced?Math.round(Math.sin((frame*480+i)*2*Math.PI*180/24000)*3500):0,i*2);
      this.onEvent({type:'audio.output',audio:pcm.toString('base64'),...(sourceId?{source_id:sourceId}:{})});
      if(++frame>=235){clearInterval(this.timer);this.finished=true;if(sourceId)this.onEvent({type:'speech.source_end',response_id:sourceId.split(':')[0],cancelled:false});}
    },20);
  }
}
const demo=createDemoServer({port:0,env:{COORDINATOR_MODE:'unreal',TV_HEAD_EXPRESSIONS:'1'},nativeSessionFactory:options=>live=new FixtureSession(options)});
const port=await demo.listen();
async function until(fn,ms=20000){const end=Date.now()+ms;while(Date.now()<end){if(await fn())return;if(exited)throw Error('engine_exited');await pause(80);}throw Error('timeout');}
async function fixture(step,extra={}){
  const id=randomUUID();await writeFile(join(output,'command.tmp'),JSON.stringify({id,step,...extra}));await rename(join(output,'command.tmp'),join(output,'command.json'));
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
  for(const [name,text,source] of [
    ['happy','해냈다! 우리 둘이 같이 성공했어! 정말 기뻐!',null],
    ['apologetic','미안해. 내가 네 말을 잘못 이해했어. 다시 확인할게.',null],
    ['confused','어? 설명이 서로 안 맞네. 어떻게 해야 할지 모르겠어.','r3:item3'],
    ['concerned','거긴 위험해 보여. 다칠까 봐 걱정돼. 잠깐 멈춰보자.','r4:item4']]){
    live.finished=false;live.say(text,source);let result;
    await until(async()=>{result=await fixture('inspect');return result.expression===name&&result.mouth>.02;},8000);
    report.observations.push({case:name,...result});report.checks.push(name+'_actual_decisions_and_playback');
    await fixture('screenshot',{name});await until(async()=>{try{return (await stat(join(output,name+'.png'))).size>1000;}catch{return false;}});
    // Windows timers and rendering can delay fixture transmission. Observe completion,
    // then actual playback drain instead of assuming wall time equals audio time.
    await until(()=>live.finished,15000);
    await until(async()=>{const r=await fixture('inspect');return r.expression==='neutral'&&r.mouth<.02;},12000);
    report.checks.push(name+'_playback_finished_returns_neutral');
  }
  await live.close();await pause(200);assert.equal((await fixture('inspect')).expression,'neutral');report.checks.push('disconnect_returns_neutral');
  report.ok=true;
}catch(error){report.error=error.message;throw error;}
finally{
  await writeFile(join(output,'report.json'),JSON.stringify(report,null,2));
  if(child&&!exited){try{await fixture('quit');await pause(1000);}catch{}if(!exited)child.kill();}
  await demo.close();console.log(JSON.stringify({ok:report.ok,checks:report.checks,error:report.error,output}));
}
