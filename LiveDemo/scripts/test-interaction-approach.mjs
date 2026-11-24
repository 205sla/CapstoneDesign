// Local protocol fixture: no model, microphone, API credentials or asset saves.
import {WebSocketServer} from 'ws';
import {spawn} from 'node:child_process';
import {mkdir,writeFile,readFile,readdir,appendFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {join,resolve} from 'node:path';
import {once} from 'node:events';

const root=fileURLToPath(new URL('../../',import.meta.url));
const out=resolve(process.argv[2]??join(root,'Saved/InteractionApproachFix20261124/engine'));
const testScript=resolve(process.argv[3]??join(root,'LiveDemo/scripts/test-interaction-approach.py'));
await mkdir(out); // Reserve a new run; never overwrite previous results.
const server=new WebSocketServer({host:'127.0.0.1',port:0});await once(server,'listening');
let socket,context,exited=false,busy=false;
const seen=new Set();
server.on('connection',ws=>{
  socket=ws;
  ws.on('message',async data=>{
    try {
      const msg=JSON.parse(data.toString());
      if(msg.type==='hello' && msg.game) {
        context={...msg.game,session_id:'approach-regression'};
        delete context.action_model;
        ws.send(JSON.stringify({type:'game.observation.request',request_id:'approach-initial',context}));
      } else if(msg.type==='game.observation' && msg.observation) {
        await writeFile(join(out,'context.json'),JSON.stringify(context));
      } else if(msg.type==='game.execution.event') {
        await appendFile(join(out,'execution-events.jsonl'),JSON.stringify(msg.event)+'\n');
        if(['completed','failed','cancelled'].includes(msg.event.status))
          await writeFile(join(out,'terminal-'+msg.event.operation_id+'.json'),JSON.stringify(msg.event));
      }
    } catch(error) {await appendFile(join(out,'fixture-errors.log'),String(error)+'\n');}
  });
});
const timer=setInterval(async()=>{
  if(busy||!socket||socket.readyState!==1)return;busy=true;
  try {
    for(const name of await readdir(out)) {
      if(!/^(execute|cancel)-.*\.json$/.test(name)||seen.has(name))continue;
      const data=await readFile(join(out,name),'utf8');JSON.parse(data);socket.send(data);seen.add(name);
    }
  } finally {busy=false;}
},30);
const child=spawn('C:/Program Files/Epic Games/UE_5.8/Engine/Binaries/Win64/UnrealEditor-Cmd.exe',[
  join(root,'CapstoneDesign.uproject'),'/Game/Maps/LV_Test1016','-game','-unattended','-nullrhi','-nosound','-nosplash','-NoSaveConfig',
  '-GPTLiveNoVoice',`-GPTLivePort=${server.address().port}`,'-EnablePlugins=PythonScriptPlugin',
  `-ExecCmds=py '${testScript.replaceAll('\\','/')}'`,`-abslog=${join(out,'unreal.log')}`
],{cwd:root,env:{...process.env,CAPSTONE_APPROACH_TEST_DIR:out},windowsHide:true,stdio:'ignore'});
console.log(JSON.stringify({output:out,engine_pid:child.pid,port:server.address().port}));
await once(child,'exit');exited=true;clearInterval(timer);for(const ws of server.clients)ws.terminate();await new Promise(r=>server.close(r));
try {
  const report=JSON.parse(await readFile(join(out,'engine.json'),'utf8'));
  console.log(JSON.stringify({passed:report.passed,checks:report.checks.length,failures:report.checks.filter(c=>!c.passed),error:report.error}));
  process.exitCode=report.passed?0:1;
} catch(error) {console.error(String(error));process.exitCode=1;}
