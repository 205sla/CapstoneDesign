import assert from 'node:assert/strict';
import {spawn,execFileSync} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {mkdir,readFile,writeFile,rename} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {manifest,label,validateTrace} from './rule-discovery.mjs';

const root=fileURLToPath(new URL('../../',import.meta.url));
const [output,...args]=process.argv.slice(2);
assert.ok(output,'Usage: node training-prep/collect-rule-unreal.mjs OUTPUT_DIRECTORY [--count=20] [--seed=1000]');
const option=(name,fallback)=>args.find(value=>value.startsWith(`--${name}=`))?.split('=').slice(1).join('=') ?? fallback;
const count=Number(option('count','20')), firstSeed=Number(option('seed','1000'));
assert.ok(Number.isInteger(count)&&count>0&&count<=200);
assert.ok(Number.isSafeInteger(firstSeed)&&firstSeed>=0&&firstSeed+count<=2147483647);
const directory=resolve(output);
await mkdir(directory,{recursive:false});
const editor=option('editor','C:/Program Files/Epic Games/UE_5.8/Engine/Binaries/Win64/UnrealEditor-Cmd.exe');
const rawLog=join(directory,'unreal.log');
const projectRevision=execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim();
const hash=data=>createHash('sha256').update(data).digest('hex');
const sourcePath=join(root,'Source/CapstoneDesignTools/RuleDiscoveryCollectCommandlet.cpp');
const capture={project_revision:projectRevision,collector_sha256:hash(await readFile(sourcePath)),raw_log:rawLog,
  module_sha256:hash(await readFile(join(root,'Binaries/Win64/UnrealEditor-CapstoneDesignTools.dll'))),
  policy_sha256:hash(await readFile(new URL('./rule-discovery.mjs',import.meta.url))),
  execution_mode:'controlled_capsule_sweep',observation_scope:'fully_observed_fixture',
  movement:'scripted_waypoints_with_collision',model_calls:0};
const report={source:'unreal',episodes:0,decisions:0,passed:[],failed:[],capture};
const engine=spawn(editor,[join(root,'CapstoneDesign.uproject'),'-run=RuleDiscoveryCollect',`-SessionDir=${directory}`,
  '-unattended','-nullrhi','-nosound','-nosplash',`-abslog=${rawLog}`],{cwd:root,windowsHide:true,stdio:'ignore'});
let exited=false,engineError;
report.engine_pid=engine.pid;
engine.on('exit',code=>{exited=true;report.engine_exit_code=code;});
engine.on('error',error=>{engineError=error;exited=true;});
const pause=ms=>new Promise(done=>setTimeout(done,ms));
const events=[];
async function command(action,extra={}) {
  const id=randomUUID();
  const payload={id,action,...extra};
  const temp=join(directory,`command-${id}.tmp`);
  await writeFile(temp,JSON.stringify(payload),{flag:'wx'});
  // Windows readers can briefly deny replacement. Retain the same operation ID.
  const publishDeadline=Date.now()+3000;
  for (;;) {
    try {await rename(temp,join(directory,'command.json')); break;}
    catch(error) {
      if(!['EPERM','EACCES','EBUSY'].includes(error.code)||Date.now()>=publishDeadline) throw error;
      await pause(20);
    }
  }
  const deadline=Date.now()+90000;
  while(Date.now()<deadline) {
    if(exited) throw engineError ?? new Error(`engine exited: ${report.engine_exit_code}`);
    let result;
    try {result=JSON.parse(await readFile(join(directory,'result.json'),'utf8'));}
    catch(error) {if(error.code!=='ENOENT'&&!(error instanceof SyntaxError)) throw error;}
    if(result?.id===id) {
      events.push({request:payload,response:result});
      await writeFile(join(directory,'operations.json'),JSON.stringify(events,null,2));
      return result;
    }
    await pause(25);
  }
  throw new Error(`engine operation timeout: ${action}`);
}
async function save() {await writeFile(join(directory,'report.json'),JSON.stringify(report,null,2));}
const rows=[];
try {
  // Negative physical control before collecting. A closed gate must block the capsule.
  const calibration=manifest(firstSeed,'R3');
  assert.equal((await command('reset',{manifest:calibration})).ok,true);
  const blocked=await command('exit');
  assert.equal(blocked.ok,false,'closed gate must block exit');
  assert.equal(blocked.after.reached,false);
  report.closed_gate_control=true;
  for(let index=0;index<count;index++) {
    const spec=manifest(firstSeed+index,['R1','R2','R3'][index%3]);
    for(const order of [0,1]) {
      const trace={version:1,source:'unreal',episode_id:`unreal-${spec.seed}-${spec.rule.family}-${order}`,
        manifest:spec,capture:{...capture},steps:[]};
      const path=join(directory,`${trace.episode_id}.json`);
      try {
        const reset=await command('reset',{manifest:spec});
        assert.equal(reset.ok,true,'reset failed');
        trace.capture.engine_version=reset.engine_version;
        const history=[reset.after];
        for(let step=0;step<12&&!history.at(-1).reached;step++) {
          // Teacher receives only actual engine observations, never the selected rule.
          const target=label(history);
          const action=target.valid_actions[order%target.valid_actions.length];
          const result=await command(action);
          const outcome=!result.ok ? 'execution_failed' : action==='exit'&&result.after?.reached ? 'goal_reached' :
            JSON.stringify(result.before?.outputs)===JSON.stringify(result.after?.outputs) ? 'unchanged_in_window':'changed';
          trace.steps.push({id:`step-${step}`,action,operation_id:result.id,before:result.before,after:result.after,
            started_ms:result.started_ms,applied_ms:result.applied_ms,observed_ms:result.observed_ms,
            execution:result.ok?'applied':'failed',outcome,position:result.position,exit_overlap:result.exit_overlap});
          await writeFile(path,JSON.stringify(trace,null,2));
          assert.equal(result.ok,true,`engine failed ${action}`);
          history.push(result.after);
        }
        const decisions=validateTrace(trace);
        rows.push(...decisions);
        report.episodes++;
        report.decisions+=decisions.length;
        report.passed.push(trace.episode_id);
        console.log(`PASS ${trace.episode_id}: ${decisions.length} decisions`);
      } catch(error) {
        report.failed.push({episode_id:trace.episode_id,error:error.message});
        console.error(`FAIL ${trace.episode_id}: ${error.message}`);
      }
      await save();
    }
  }
} catch(error) {
  report.failed.push({stage:'collection',error:error.message});
} finally {
  if(!exited && events.length) {
    try {await command('quit');} catch(error) {report.failed.push({stage:'shutdown',error:error.message});}
    for(let attempt=0;attempt<200&&!exited;attempt++) await pause(50);
    if(!exited) {engine.kill();report.failed.push({stage:'shutdown',error:'forced engine termination'});}
  }
  if(!exited) engine.kill();
  if(exited && report.engine_exit_code!==0) report.failed.push({stage:'shutdown',error:`engine exit ${report.engine_exit_code}`});
  await writeFile(join(directory,'candidates.jsonl'),rows.map(row=>JSON.stringify(row)).join('\n')+'\n');
  await save();
}
console.log(JSON.stringify({episodes:report.episodes,decisions:report.decisions,failed:report.failed}));
if(report.failed.length) process.exitCode=1;
