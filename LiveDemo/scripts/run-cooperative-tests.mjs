// Portable entry point; one explicitly selected action model, sequential suites.
import {readFile,writeFile,mkdir,access,readdir,copyFile} from 'node:fs/promises';
import {spawn,execFileSync} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {dirname,join,resolve,relative} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createWriteStream} from 'node:fs';
import {finished} from 'node:stream/promises';
import {fixtureRoot,defaultConfigFile,loopbackEndpoint} from './cooperative-test-config.mjs';
import {startThinkingProxy} from './cooperative-thinking-proxy.mjs';
const liveRoot=fileURLToPath(new URL('../',import.meta.url)),repoRoot=resolve(liveRoot,'..');
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
export const profiles={
  terra:{model:'gpt-6.1-terra',reasoning:'high',local:false,timeout:60000},
  gemma12:{model:'google/gemma-4-12b-qat',reasoning:'none',local:true,timeout:60000},
  gemma26:{model:'google/gemma-4-26b-a4b-qat',reasoning:'none',local:true,timeout:60000},
  'qwen-thinking':{model:'qwen3-4b-thinking-2507',reasoning:'high',local:true,timeout:120000,proxy:true}
};
export async function checkFixtures(root=fixtureRoot){
  const manifest=JSON.parse(await readFile(join(root,'manifest.json'),'utf8'));
  for(const file of manifest.files){
    const bytes=await readFile(join(root,file.path));
    if(sha(bytes)!==file.sha256)throw Error(`Fixture hash mismatch: ${file.path}. Fetch Git LFS inputs; do not change expectations to match outputs.`);
    if(file.cases!==undefined){const cases=JSON.parse(bytes).cases;if(cases.length!==file.cases||new Set(cases.map(c=>c.id)).size!==cases.length)throw Error(`Invalid cases: ${file.path}`);}
    if(file.path.endsWith('.wav')&&(bytes.toString('ascii',0,4)!=='RIFF'||bytes.toString('ascii',8,12)!=='WAVE'))throw Error(`Invalid WAV: ${file.path}`);
  }
  return manifest;
}
export function buildJobs({profile,mode='language',output,modelUrl='http://127.0.0.1:1234/v1/chat/completions',model,keyFile,editor,seed=17,liveKeyFile}){
  const p=profiles[profile];if(!p)throw Error('Choose --profile=terra|gemma12|gemma26|qwen-thinking');
  if(!['language','engine','focused','hold','live','all'].includes(mode))throw Error('Unknown mode');
  const common=[`--model=${model??p.model}`,`--reasoning=${p.reasoning}`,`--config=${defaultConfigFile}`];
  const jobs=[];
  if(['language','all'].includes(mode))for(const suite of ['heldout','development','existing','speech-controls']){
    const args=[...common,`--timeout-ms=${p.timeout}`,`--output=${join(output,suite+'.json')}`,
      ...(p.local?['--local',`--model-url=${modelUrl}`]:[`--key-file=${keyFile??''}`])];
    if(suite!=='existing')args.push(`--cases=${join(fixtureRoot,suite==='speech-controls'?'speech-controls.json':suite+'-cases.json')}`);
    jobs.push({name:suite,script:suite==='existing'?'test-cooperative-session-repair.mjs':'test-cooperative-reliability.mjs',args});
  }
  const engineMode=name=>jobs.push({name,script:'test-cooperative-readiness.mjs',args:[...common,`--editor=${editor??''}`,
    `--output=${join(output,name)}`,`--seed=${name==='live'?42:seed}`,`--model-url=${modelUrl}`,
    ...(!p.local?[`--reference-key-file=${keyFile??''}`]:[]),
    ...(name==='engine'?['--split-role']:name==='focused'?['--reliability-only']:name==='hold'?['--reliability-only','--hold-reliability-only']:['--first-only','--idle-status',`--key-file=${liveKeyFile??''}`])]});
  if(mode==='all'){engineMode('engine');engineMode('focused');engineMode('live');}
  else if(mode!=='language')engineMode(mode);
  return jobs;
}
async function sources(directory){
  const hashes={};
  async function visit(path){for(const entry of await readdir(path,{withFileTypes:true})){const full=join(path,entry.name);if(entry.isDirectory())await visit(full);else if(entry.isFile())await capture(full);}}
  async function capture(path){const name=relative(liveRoot,path).replaceAll('\\','/'),bytes=await readFile(path);hashes[name]=sha(bytes);const dest=join(directory,name);await mkdir(dirname(dest),{recursive:true});await copyFile(path,dest);}
  for(const folder of ['src','prompts','scripts','quality/cooperative-reliability'])await visit(join(liveRoot,folder));
  for(const name of ['package.json','package-lock.json'])await capture(join(liveRoot,name));
  return hashes;
}
export async function main(args=process.argv.slice(2)){
  const arg=n=>args.find(x=>x.startsWith(`--${n}=`))?.slice(n.length+3),has=n=>args.includes(`--${n}`);
  if(has('help')){console.log('node scripts/run-cooperative-tests.mjs --check\n--profile=terra|gemma12|gemma26|qwen-thinking --mode=language|engine|focused|hold|live|all [--dry-run] [--output=NEW_DIR] [--model=ID] [--model-url=LOOPBACK_URL] [--key-file=PATH] [--live-key-file=PATH] [--editor=PATH] [--seed=17]\nAPI/Live calls cost money. See docs/coordinator/AUTOMATED_TEST_REPRODUCTION.md.');return 0;}
  const allowed=new Set(['check','help','profile','mode','dry-run','output','model','model-url','key-file','live-key-file','editor','seed']);
  for(const value of args)if(!value.startsWith('--')||!allowed.has(value.slice(2).split('=')[0]))throw Error(`Unknown option: ${value.split('=')[0]}`);
  const fixtures=await checkFixtures();if(has('check')){console.log(`Verified ${fixtures.files.length} immutable inputs (35 JSON cases + 14 synthetic WAVs and transcripts).`);return 0;}
  const profile=arg('profile'),p=profiles[profile];if(!p)throw Error('An explicit --profile is required; no paid fallback');
  const mode=arg('mode')??'language',output=resolve(arg('output')??join(repoRoot,'Saved/CoopReproduction',new Date().toISOString().replaceAll(':','-')+'-'+randomUUID().slice(0,8)));
  const keyFile=arg('key-file'),liveKeyFile=arg('live-key-file'),editor=arg('editor')??process.env.UE_EDITOR_CMD;
  const seed=Number(arg('seed')??17);if(!Number.isSafeInteger(seed)||seed<0||seed>2147483647)throw Error('Invalid seed');
  let modelUrl=loopbackEndpoint(arg('model-url')??'http://127.0.0.1:1234/v1/chat/completions');
  const options={profile,mode,output,modelUrl,model:arg('model'),keyFile,liveKeyFile,editor,seed};
  let jobs=buildJobs(options);
  if(has('dry-run')){console.log(JSON.stringify({profile,mode,output,proxy:p.proxy??false,jobs},null,2));return 0;}
  if(!p.local){if(!keyFile)throw Error('Terra requires --key-file');await access(keyFile);}
  if(mode!=='language'){if(!editor)throw Error('Engine modes require --editor or UE_EDITOR_CMD');await access(editor);}
  if(['live','all'].includes(mode)){if(!liveKeyFile)throw Error('Live mode requires --live-key-file');await access(liveKeyFile);}
  await mkdir(dirname(output),{recursive:true});await mkdir(output); // Exclusive run, no accidental overwrite.
  const report={started_at:new Date().toISOString(),profile,mode,model:arg('model')??p.model,reasoning:p.reasoning,seed,node:process.version,platform:process.platform,
    human_test:false,fixtures,results:[],source_sha256:await sources(join(output,'sources'))};
  try{report.git_head=execFileSync('git',['rev-parse','HEAD'],{cwd:repoRoot,encoding:'utf8'}).trim();report.git_status=execFileSync('git',['status','--porcelain'],{cwd:repoRoot,encoding:'utf8'}).trim();}catch{report.git_head=null;}
  const save=()=>writeFile(join(output,'run.json'),JSON.stringify(report,null,2));
  await save();let proxy,child,cancelled=false;
  const interrupt=()=>{
    cancelled=true;
    // Only the owned test process tree, including its temporary engine.
    if(child?.pid&&process.platform==='win32')spawn('taskkill',['/PID',String(child.pid),'/T','/F'],{windowsHide:true,stdio:'ignore'}).on('error',()=>child?.kill());
    else child?.kill();
  };
  process.once('SIGINT',interrupt);process.once('SIGTERM',interrupt);
  try{
    if(p.proxy){proxy=await startThinkingProxy({directory:join(output,'thinking-transport'),upstream:modelUrl,model:report.model});modelUrl=proxy.url;jobs=buildJobs({...options,modelUrl});report.transport=proxy.policy;}
    for(const job of jobs){
      if(cancelled)break;
      console.log('RUN',job.name);
      const start=Date.now(),log=createWriteStream(join(output,job.name+'.log'));
      const result=await new Promise(resolveResult=>{
        child=spawn(process.execPath,[join(liveRoot,'scripts',job.script),...job.args],{cwd:liveRoot,windowsHide:true,stdio:['ignore','pipe','pipe']});
        child.stdout.pipe(log,{end:false});child.stderr.pipe(log,{end:false});
        child.once('error',error=>resolveResult({exit_code:null,error:error.code}));child.once('close',(code,signal)=>resolveResult({exit_code:code,signal}));
      });
      log.end();await finished(log);child=null;
      report.results.push({name:job.name,...result,elapsed_ms:Date.now()-start});await save();
      console.log(result.exit_code===0?'PASS':'FAIL',job.name,`(${result.exit_code})`);
    }
  }finally{await proxy?.close();process.removeListener('SIGINT',interrupt);process.removeListener('SIGTERM',interrupt);report.finished_at=new Date().toISOString();report.cancelled=cancelled;report.ok=!cancelled&&report.results.length===jobs.length&&report.results.every(r=>r.exit_code===0);await save();}
  console.log('REPORT',join(output,'run.json'));return report.ok?0:1;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)main().then(code=>process.exitCode=code).catch(error=>{console.error(error.message);process.exitCode=1;});
