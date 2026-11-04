// Real Unreal sockets/world lifetimes; no inference or microphone.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createServer} from 'node:net';
import {randomUUID} from 'node:crypto';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createDemoServer} from '../src/server.mjs';
const arg=n=>process.argv.find(a=>a.startsWith(`--${n}=`))?.slice(n.length+3);
const root=fileURLToPath(new URL('../../',import.meta.url)),dir=resolve(arg('output'));await mkdir(dir);
const report={at:new Date().toISOString(),evidence:'real Unreal and relay sockets, authored player fixture; no action-model inference or human voice',
 expectations:['server starts 10s late and first upgrade waits 6s: connect without replacing pending socket','five world restarts: fresh identity, no old operation','relay absent 40s: reconnect within 15s of relisten'],events:[],results:[]};
await writeFile(join(dir,'expectations.json'),JSON.stringify(report,null,2));
const reserve=createServer();await new Promise(r=>reserve.listen(0,'127.0.0.1',r));const port=reserve.address().port;await new Promise(r=>reserve.close(r));
const pause=ms=>new Promise(r=>setTimeout(r,ms));let demo,child,exited=false;
const diagnostics={record:(event,data)=>report.events.push({at:Date.now(),event,data}),snapshot:()=>({enabled:true}),close:()=>{}};
function server(delay=false){const d=createDemoServer({port,env:{COORDINATOR_MODE:'unreal',COORD_COOPERATIVE_PLAY:'1'},diagnostics,
 actionModel:{cooperate:async()=>{throw Error('unexpected_inference');}}});
 if(delay){const handlers=d.server.listeners('upgrade');d.server.removeAllListeners('upgrade');let first=true;
 d.server.on('upgrade',(req,socket,head)=>{if(first&&req.url==='/unreal'){first=false;report.upgrade_received=Date.now();setTimeout(()=>handlers.forEach(h=>h(req,socket,head)),6000);}else handlers.forEach(h=>h(req,socket,head));});}
 return d;
}
async function until(fn,ms=30000){const end=Date.now()+ms;while(Date.now()<end){if(await fn())return;if(exited)throw Error('owned_engine_exited');await pause(100);}throw Error('condition_timeout');}
async function fixture(step,extra={}){const id=randomUUID();await writeFile(join(dir,'command.json'),JSON.stringify({id,step,...extra}));let result;
 await until(async()=>{try{result=JSON.parse(await readFile(join(dir,'result.json'),'utf8'));return result.id===id;}catch{return false;}},15000);assert.equal(result.ok,true,result.error);return result;}
async function save(){await writeFile(join(dir,'report.json'),JSON.stringify(report,null,2));}
try{
 child=spawn('C:/Program Files/Epic Games/UE_5.8/Engine/Binaries/Win64/UnrealEditor-Cmd.exe',[
 join(root,'CapstoneDesign.uproject'),'/Game/Maps/LV_ProceduralCoop?Seed=31','-game','-nullrhi','-unattended','-nosound','-nosplash','-GPTLiveCoordinator','-GPTLiveNoVoice',`-GPTLivePort=${port}`,
 `-abslog=${join(dir,'unreal.log')}`,'-EnablePlugins=PythonScriptPlugin',`-ExecCmds=py '${join(root,'LiveDemo/scripts/procedural-coop-fixture.py').replaceAll('\\','/')}'`],
 {cwd:root,windowsHide:true,stdio:'ignore',env:{...process.env,CAPSTONE_PROCEDURAL_TEST_DIR:dir}});child.on('exit',()=>exited=true);report.pid=child.pid;
 await until(async()=>{try{return (await readFile(join(dir,'unreal.log'),'utf8')).includes('Local bridge attempt');}catch{return false;}},120000);
 await pause(10000);demo=server(true);await demo.listen();const listenAt=Date.now();await until(()=>demo.game.coordinator,25000);
 const hello=report.events.find(e=>e.event==='connection.hello');assert.ok(hello.at-report.upgrade_received>=5900);assert.ok(demo.game.coordinator);report.results.push({id:'delayed_handshake',ok:true,connected_after_listen_ms:Date.now()-listenAt,hello:hello.data});console.log('PASS delayed handshake');await save();
 for(let n=0;n<5;n++){const previous=demo.game.coordinator.context.map_instance_id;await fixture('travel',{seed:32+n});await until(()=>demo.game.coordinator?.context.map_instance_id!==previous,30000);
  const c=demo.game.coordinator;assert.equal(c.operation,null);assert.equal(c.cooperation.memory.agreement,null);report.results.push({id:'world_restart_'+n,ok:true,old:previous,new:c.context.map_instance_id});console.log('PASS world restart',n);await save();}
 const old=demo.game.coordinator.context.session_id;await demo.close();demo=null;console.log('Relay offline 40 seconds');await pause(40000);
 demo=server();await demo.listen();const relisten=Date.now();await until(()=>demo.game.coordinator,15000);assert.notEqual(demo.game.coordinator.context.session_id,old);
 report.results.push({id:'relay_restart',ok:true,reconnect_ms:Date.now()-relisten});console.log('PASS relay restart');report.ok=true;
}catch(e){report.ok=false;report.error=e.stack;console.log('FAIL',e.message);process.exitCode=1;}
finally{try{if(!exited)await fixture('quit');}catch{}if(child&&!exited){await pause(2000);if(!exited)child.kill();}await demo?.close();await save();}
