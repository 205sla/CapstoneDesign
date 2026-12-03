import {readFileSync} from 'node:fs';
import {ChatActionModel} from './chat-action-model.mjs';
import {fail} from './contracts.mjs';
import {readModelResponse,modelRequestTrace} from './model-http.mjs';

// Same ACTION role, selected once at session startup. No ensemble or automatic
// local-to-cloud fallback. Credentials never become model input or diagnostics.
export function strictStructuredSchema(schema){
 const s=structuredClone(schema);
 if(s.anyOf)s.anyOf=s.anyOf.map(strictStructuredSchema);
 if(s.properties){s.type='object';s.required=Object.keys(s.properties);s.additionalProperties=false;
  s.properties=Object.fromEntries(Object.entries(s.properties).map(([k,v])=>[k,strictStructuredSchema(v)]));}
 if(s.items)s.items=strictStructuredSchema(s.items);
 if(!s.type&&s.enum?.length){
  const types=[...new Set(s.enum.map(v=>v===null?'null':typeof v))];
  s.type=types.length===1?types[0]:types;
 }
 if(!s.type&&Object.hasOwn(s,'const'))s.type=s.const===null?'null':typeof s.const;
 return s;
}
export class OpenAIActionModel extends ChatActionModel{
 constructor({keyFile,model='gpt-6.1-sol',reasoningEffort='low',fetchImpl=fetch,...options}){
  let key;try{key=readFileSync(keyFile,'utf8').trim();}catch{fail('action_api_key_file_unavailable');}
  if(!key||/\s/.test(key))fail('action_api_key_invalid');
  const endpoint='https://api.openai.com/v1/chat/completions',modelEndpoint='https://api.openai.com/v1/models/'+encodeURIComponent(model);
  const authenticated=async(url,request)=>{
   if(url!==endpoint&&url!==modelEndpoint)fail('action_api_endpoint_mismatch');
   return fetchImpl(url,{...request,headers:{'Content-Type':'application/json',Authorization:'Bearer '+key},redirect:'error'});
  };
  const structuredFetch=async(url,request,trace)=>{
   if(url!==endpoint)fail('action_api_endpoint_mismatch');
   // This budget includes reasoning, unlike the local model's visible-output
   // budget. Actual API traces exhausted 4096 reasoning tokens before any JSON.
   const body=JSON.parse(request.body);body.max_completion_tokens=8192;delete body.max_tokens;delete body.temperature;body.store=false;
   const format=body.response_format?.json_schema;if(!format)fail('action_api_schema_required');
   format.schema={type:'object',properties:{answer:strictStructuredSchema(format.schema)},required:['answer'],additionalProperties:false};
   let status=200;
   const response=await readModelResponse(async(...args)=>{const r=await authenticated(...args);status=r.status;return r;},url,{...request,body:JSON.stringify(body),
    ...(trace?{[modelRequestTrace]:{...trace,layer:'provider'}}:{})},131072);
   if(!response.ok)return new Response(response.text,{status});
   const payload=JSON.parse(response.text);
   for(const choice of payload.choices??[])if(choice.message?.content){
    let wrapped;try{wrapped=JSON.parse(choice.message.content);}catch{fail('model_invalid_json');}
    choice.message.content=JSON.stringify(wrapped.answer);
   }
   return new Response(JSON.stringify(payload),{status,headers:{'Content-Type':'application/json'}});
  };
  super({...options,url:endpoint,model,reasoningEffort,fetchImpl:structuredFetch,maxBytes:131072});
  this.backend='openai';
  // No tools, stateful sessions or remote executor. A rejected request may
  // still consume provider compute, but cannot later mutate or return an action.
  // This is isolation, NOT a claim that remote cancellation was acknowledged.
  this.isolatedStatelessRequests=true;
  this.probe=async signal=>{
   const response=await authenticated(modelEndpoint,{method:'GET',signal});
   if(!response.ok){await response.body?.cancel();throw Object.assign(new Error('http_error'),{status:response.status});}
   const body=await response.json();return body.id===model;
  };
 }
}
