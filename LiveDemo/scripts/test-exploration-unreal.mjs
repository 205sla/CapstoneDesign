import {mkdir,writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {spawn} from 'node:child_process';
import {createExplorationServer} from '../src/exploration/server.mjs';
const arg=name=>process.argv.find(a=>a.startsWith(`--${name}=`))?.slice(name.length+3);
const root=fileURLToPath(new URL('../../',import.meta.url));
const out=join(root,'Saved/ExplorationPlaytest',arg('run')||`engine-${Date.now()}`);
const map=arg('map')||'/Game/Maps/LV_Test1016';
if(!/^\/Game\/[A-Za-z0-9_/]+$/.test(map)||!/^[-a-zA-Z0-9]+$/.test(arg('run')||'auto'))throw new Error('invalid_argument');
await mkdir(out,{recursive:true});
const policy={version:1,policy_id:'engine-smoke',allow:[{kinds:['lever','button','plate'],colors:[],target_ids:[],intents:['observe','activate_once']}],deny:[],budget:{max_steps:1,max_ms:30000,max_probes_per_target:1}};
const path=join(out,'policy.json');await writeFile(path,JSON.stringify(policy));
const report={map,mode:'inquiry',evidence:'Actual Unreal NullRHI; no Live/audio, no asset saves',started:new Date().toISOString()};
const demo=createExplorationServer({port:0,controlPort:0,env:{COORDINATOR_MODE:'unreal',COORD_EXPLORATION_POLICY:path,
  ACTION_MODEL_PROTOCOL:'chat_completions',ACTION_MODEL_URL:arg('url')||'http://127.0.0.1:1241/v1/chat/completions',
  ACTION_MODEL_ID:arg('model')||'capstone-exploration',ACTION_MODEL_PROFILE:'reliable_lab'}});
const port=await demo.listen();let child;
const until=async(fn,ms)=>{const start=Date.now();while(Date.now()-start<ms){if(await fn())return; if(child?.exitCode!==null&&child?.exitCode!==undefined)throw new Error('engine_exited');await new Promise(r=>setTimeout(r,250));}throw new Error('timeout');};
try {
  child=spawn('C:/Program Files/Epic Games/UE_5.8/Engine/Binaries/Win64/UnrealEditor-Cmd.exe',
    [join(root,'CapstoneDesign.uproject'),map,'-game','-nullrhi','-unattended','-nosound','-nosplash','-GPTLiveCoordinator','-GPTLiveNoVoice',`-GPTLivePort=${port}`,`-abslog=${join(out,'unreal.log')}`],
    {cwd:root,windowsHide:true,stdio:'ignore'});
  child.on('error',error=>{report.spawn_error=error.message;});
  await until(()=>demo.game.coordinator,180000);
  report.execution_events=[];
  demo.game.coordinator.on('update',event=>report.execution_events.push(structuredClone(event)));
  report.initial=await demo.game.coordinator.observe(new AbortController().signal);
  demo.exploration.control('start');
  await until(()=>demo.exploration.controller.episodes.length||!demo.exploration.controller.enabled,60000);
  report.exploration=demo.exploration.controller.snapshot();report.task=demo.game.coordinator.task;
  report.final=await demo.game.coordinator.observe(new AbortController().signal);
  report.execution=demo.game.coordinator.snapshot().current_execution;
  report.ok=report.exploration.episodes.some(e=>e.status==='completed'&&e.fresh)&&
    report.execution?.result?.arrived===true&&report.execution?.result?.interaction_applied===true;
}catch(error){report.error=error.message;report.ok=false;report.exploration=demo.exploration.controller?.snapshot();}
finally{child?.kill();await demo.close();await writeFile(join(out,'report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({ok:report.ok,error:report.error,output:join(out,'report.json')}));if(!report.ok)process.exitCode=1;}
