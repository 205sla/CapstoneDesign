// Optional Qwen Thinking transport for reproducing the 2026-11-05 experiment.
// Prompts, schema and final answers are forwarded unchanged. Not a product default.
import http from 'node:http';
import {appendFile,writeFile,mkdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {loopbackEndpoint} from './cooperative-test-config.mjs';
const sha=s=>createHash('sha256').update(s).digest('hex');
function safeReply(reply){
  const out=structuredClone(reply);
  for(const c of out.choices??[])for(const key of ['reasoning','reasoning_content']){
    const value=c.message?.[key];
    if(value!==undefined){const text=typeof value==='string'?value:JSON.stringify(value);c.message[key]={redacted:true,chars:text.length,sha256:sha(text)};}
  }
  return out;
}
export async function startThinkingProxy({directory,upstream='http://127.0.0.1:1234/v1/chat/completions',model='qwen3-4b-thinking-2507',port=0}){
  upstream=loopbackEndpoint(upstream);
  await mkdir(directory); // Existing runs cannot be overwritten.
  const policy={model,reasoning_effort:'high',total_generation_budget:8192,temperature:0.6,top_p:0.95,top_k:20,min_p:0,
    upstream,content_modified:false,prompt_modified:false,schema_modified:false,scope:'test transport only; not product default',
    sampling_source:'https://huggingface.co/Qwen/Qwen3-4B-Thinking-2507'};
  let sequence=0,active=0,completed=0,tail=Promise.resolve(),closed=false;
  const stop=new AbortController();
  const log=o=>appendFile(join(directory,'transport.jsonl'),JSON.stringify({at:new Date().toISOString(),...o})+'\n');
  const server=http.createServer(async(req,res)=>{
    if(req.url==='/health'){res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({active,completed,...policy}));return;}
    if(req.method!=='POST'||req.url!=='/v1/chat/completions'){res.writeHead(404);res.end();return;}
    try{
      let bytes='';for await(const chunk of req){bytes+=chunk;if(Buffer.byteLength(bytes)>2000000){res.writeHead(413);res.end();return;}}
      let input;try{input=JSON.parse(bytes);}catch{res.writeHead(400);res.end();return;}
      if(input.model!==model||input.reasoning_effort!=='high'||input.stream){res.writeHead(400);res.end(JSON.stringify({error:'wrong_model_or_reasoning_for_registered_test'}));return;}
      const id=++sequence,body={...input,max_tokens:Math.max(input.max_tokens??0,policy.total_generation_budget),
        temperature:policy.temperature,top_p:policy.top_p,top_k:policy.top_k,min_p:policy.min_p};
      const run=async()=>{
        if(closed||res.destroyed)return;
        active++;const start=performance.now();
        try{
          await log({event:'request',id,requested:{max_tokens:input.max_tokens,temperature:input.temperature,reasoning_effort:input.reasoning_effort},
            input_sha256:sha(bytes),wire_sha256:sha(JSON.stringify(body)),wire:body});
          const response=await fetch(upstream,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),redirect:'error',
            signal:AbortSignal.any([stop.signal,AbortSignal.timeout(150000)])});
          const raw=await response.text();let reply;try{reply=JSON.parse(raw);}catch{reply={invalid_json:true,bytes:raw.length};}
          await log({event:'response',id,status:response.status,elapsed_ms:Math.round(performance.now()-start),response_bytes:Buffer.byteLength(raw),reply:safeReply(reply)});
          if(!res.destroyed){res.writeHead(response.status,{'Content-Type':'application/json'});res.end(raw);}
        }catch(error){
          await log({event:'error',id,name:error.name,elapsed_ms:Math.round(performance.now()-start)});
          if(!res.destroyed){res.writeHead(502);res.end(JSON.stringify({error:'local_thinking_transport_failed'}));}
        }finally{active--;completed++;}
      };
      tail=tail.then(run,run);await tail;
    }catch{if(!res.destroyed){res.writeHead(500);res.end();}}
  });
  await new Promise((ok,fail)=>{server.once('error',fail);server.listen(port,'127.0.0.1',ok);});
  const url=`http://127.0.0.1:${server.address().port}/v1/chat/completions`;
  await writeFile(join(directory,'transport-policy.json'),JSON.stringify({...policy,listen:url},null,2));
  return {url,policy,close:async()=>{closed=true;stop.abort();server.closeAllConnections();await new Promise(ok=>server.close(ok));await tail;}};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  const arg=n=>process.argv.find(x=>x.startsWith(`--${n}=`))?.slice(n.length+3);
  if(!arg('output'))throw Error('Required: --output=<new log directory>');
  const proxy=await startThinkingProxy({directory:resolve(arg('output')),upstream:arg('upstream'),model:arg('model'),port:Number(arg('port')??1235)});
  console.log(proxy.url);for(const signal of ['SIGINT','SIGTERM'])process.once(signal,async()=>{await proxy.close();process.exit();});
}
