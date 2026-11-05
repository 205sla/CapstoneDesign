import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,cp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import http from 'node:http';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import {buildJobs,checkFixtures,main,profiles} from '../scripts/run-cooperative-tests.mjs';
import {fixtureRoot,defaultConfigFile,readTestConfig} from '../scripts/cooperative-test-config.mjs';
import {startThinkingProxy} from '../scripts/cooperative-thinking-proxy.mjs';
async function temp(t){const dir=await mkdtemp(join(tmpdir(),'coop-repro-'));t.after(()=>rm(dir,{recursive:true,force:true}));return dir;}
test('published input bytes and expected outcomes are intact, including synthetic audio',async()=>{
  const m=await checkFixtures();assert.equal(m.files.filter(f=>f.cases).reduce((a,b)=>a+b.cases,0),35);
  assert.equal(m.files.filter(f=>f.path.endsWith('.wav')).length,14);
});
test('altered expectations cannot silently pass fixture preflight',async t=>{
  const dir=await temp(t);await cp(fixtureRoot,dir,{recursive:true});
  const path=join(dir,'heldout-cases.json'),suite=JSON.parse(await readFile(path,'utf8'));suite.cases[0].expected={noPlan:true};
  await writeFile(path,JSON.stringify(suite));await assert.rejects(checkFixtures(dir),/hash mismatch/);
});
test('model profile is explicit; API and local backends never silently substitute',()=>{
  assert.throws(()=>buildJobs({output:'results'}),/profile/);
  for(const profile of Object.keys(profiles)){
    const jobs=buildJobs({profile,output:'results',keyFile:'credentials.txt'});assert.equal(jobs.length,4);
    assert.ok(jobs.every(j=>j.args.includes('--local')===profiles[profile].local));
    assert.ok(jobs.every(j=>j.args.includes(`--config=${defaultConfigFile}`)));
    assert.ok(jobs.every(j=>!j.args.some(x=>/QwenThinkingCoopComparison20261105|CoopReadiness20261104/.test(x))));
  }
});
test('engine modes preserve fixed assertions and require an explicit engine path',()=>{
  const jobs=buildJobs({profile:'terra',mode:'all',editor:'D:/Unreal/UnrealEditor-Cmd.exe',output:'results',keyFile:'action.key',liveKeyFile:'live.key'});
  assert.equal(jobs.length,7);assert.ok(jobs[4].args.includes('--split-role'));
  assert.ok(jobs[5].args.includes('--reliability-only'));assert.ok(jobs[6].args.includes('--idle-status'));
  assert.ok(jobs[6].args.includes('--key-file=live.key'));assert.ok(jobs[6].args.includes('--reference-key-file=action.key'));
});
test('unknown options and missing credentials stop before creating results',async()=>{
  await assert.rejects(main(['--profile=terra','--mode=language']),/requires --key-file/);
  await assert.rejects(main(['--profile=gemma12','--moed=engine']),/Unknown option/);
});
test('tracked configuration is independent of the ignored product config',async()=>{
  const config=await readTestConfig(defaultConfigFile);assert.equal(config.profile,'reliable_lab');assert.equal(config.max_tokens,512);
  await assert.rejects(readTestConfig('missing-test-config.json'),/ENOENT/);
});
test('thinking proxy preserves prompt/schema/final answer and redacts reasoning only in its log',async t=>{
  const dir=await temp(t);let captured;
  const answer={choices:[{message:{content:'{"intent":"keep"}',reasoning_content:'private model reasoning'},finish_reason:'stop'}],usage:{completion_tokens:42}};
  const server=http.createServer(async(req,res)=>{let raw='';for await(const b of req)raw+=b;captured=JSON.parse(raw);res.setHeader('Content-Type','application/json');res.end(JSON.stringify(answer));});
  await new Promise(ok=>server.listen(0,'127.0.0.1',ok));t.after(()=>new Promise(ok=>server.close(ok)));
  const proxy=await startThinkingProxy({directory:join(dir,'transport'),upstream:`http://127.0.0.1:${server.address().port}/v1/chat/completions`});t.after(()=>proxy.close());
  const input={model:'qwen3-4b-thinking-2507',reasoning_effort:'high',max_tokens:512,temperature:0,stream:false,messages:[{role:'user',content:'public synthetic input'}],response_format:{type:'json_schema',json_schema:{name:'sample',schema:{type:'object'}}}};
  const response=await fetch(proxy.url,{method:'POST',body:JSON.stringify(input)});assert.deepEqual(await response.json(),answer);
  assert.deepEqual(captured.messages,input.messages);assert.deepEqual(captured.response_format,input.response_format);assert.equal(captured.max_tokens,8192);assert.equal(captured.temperature,0.6);
  const log=await readFile(join(dir,'transport/transport.jsonl'),'utf8');assert.ok(!log.includes('private model reasoning'));assert.ok(log.includes('redacted'));
  const wrong=await fetch(proxy.url,{method:'POST',body:JSON.stringify({...input,reasoning_effort:'none'})});assert.equal(wrong.status,400);
  await assert.rejects(startThinkingProxy({directory:join(dir,'transport')}),/EEXIST/);
});
test('thinking proxy cannot forward test data or credentials to arbitrary external endpoints',async t=>{
  const dir=await temp(t);
  await assert.rejects(startThinkingProxy({directory:join(dir,'external'),upstream:'https://example.com/v1/chat/completions'}),/loopback/);
  await assert.rejects(startThinkingProxy({directory:join(dir,'auth'),upstream:'http://name:secret@localhost:1234/v1/chat/completions'}),/loopback/);
});
test('runner retains failures, continues independent suites and refuses to overwrite the run',async t=>{
  const dir=await temp(t),output=join(dir,'failed-run');
  const server=http.createServer((req,res)=>{res.writeHead(503,{'Content-Type':'application/json'});res.end('{"error":"deliberate unavailable model"}');});
  await new Promise(ok=>server.listen(0,'127.0.0.1',ok));t.after(()=>new Promise(ok=>server.close(ok)));
  const script=fileURLToPath(new URL('../scripts/run-cooperative-tests.mjs',import.meta.url));
  const args=[script,'--profile=gemma12',`--model-url=http://127.0.0.1:${server.address().port}/v1/chat/completions`,`--output=${output}`];
  const run=()=>promisify(execFile)(process.execPath,args,{cwd:dir,windowsHide:true,timeout:30000});
  await assert.rejects(run(),e=>e.code===1);
  const before=await readFile(join(output,'run.json'),'utf8'),report=JSON.parse(before);
  assert.equal(report.ok,false);assert.equal(report.results.length,4);assert.ok(report.results.every(r=>r.exit_code===1));
  for(const result of report.results){const suite=JSON.parse(await readFile(join(output,result.name+'.json'),'utf8'));assert.equal(suite.passed,0);assert.ok(suite.results.every(r=>r.ok===false));}
  await assert.rejects(run(),e=>e.code===1&&e.stderr.includes('EEXIST'));
  assert.equal(await readFile(join(output,'run.json'),'utf8'),before);
});
