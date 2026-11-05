import {spawn} from 'node:child_process';
import {mkdir,writeFile,readFile,stat} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
const root=fileURLToPath(new URL('../../',import.meta.url));
const directory=join(root,'Saved/ProceduralCoop',process.argv[2]||'render-01');await mkdir(directory);
const wait=ms=>new Promise(r=>setTimeout(r,ms));let exited=false;
const child=spawn('C:/Program Files/Epic Games/UE_5.8/Engine/Binaries/Win64/UnrealEditor-Cmd.exe',[
 join(root,'CapstoneDesign.uproject'),'/Game/Maps/LV_ProceduralCoop','-game','-RenderOffscreen','-unattended','-nosound','-nosplash','-GPTLiveNoVoice',
 '-ResX=1280','-ResY=720','-windowed',`-abslog=${join(directory,'unreal.log')}`,'-EnablePlugins=PythonScriptPlugin',
 `-ExecCmds=py '${join(root,'LiveDemo/scripts/procedural-coop-fixture.py').replaceAll('\\','/')}'`],
 {cwd:root,windowsHide:true,stdio:'ignore',env:{...process.env,CAPSTONE_PROCEDURAL_TEST_DIR:directory}});
child.on('exit',()=>exited=true);
async function command(step,extra={}){const id=randomUUID();await writeFile(join(directory,'command.json'),JSON.stringify({id,step,...extra}));for(let i=0;i<900;i++){
 try{const r=JSON.parse(await readFile(join(directory,'result.json'),'utf8'));if(r.id===id){if(!r.ok)throw Error(r.error);return r;}}catch(e){if(e.code!=='ENOENT'&&!(e instanceof SyntaxError))throw e;}
 if(exited)throw Error('engine exited');await wait(100);}throw Error('timeout');}
try{await command('isolate_input');await wait(25000);for(const name of ['preview','overview']){await command('screenshot',{name});const f=join(directory,name+'.png');let found=false;
 for(let i=0;i<300;i++){try{if((await stat(f)).size>1024){found=true;break;}}catch{}await wait(100);}
 if(!found)throw Error('screenshot timeout '+name);await wait(1000);console.log(f,(await stat(f)).size);}}
finally{if(!exited){try{await command('quit');await wait(1000);}catch{}if(!exited)child.kill();}}
