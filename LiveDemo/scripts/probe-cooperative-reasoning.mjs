// Development experiment only, never dispatches game actions.
import {readFile,writeFile} from 'node:fs/promises';
import {ChatActionModel} from '../src/coordinator/chat-action-model.mjs';
const dir=new URL('../../Saved/CoopReadiness20261104/',import.meta.url);
const previous=JSON.parse(await readFile(new URL('model-cooperative-dev-07.json',dir),'utf8'));
const test=previous.results.find(r=>r.id==='correction_over_old_plan');
const results=[];
for(const effort of ['none','low']){
 const diagnostics=[],model=new ChatActionModel({url:'http://127.0.0.1:1234/v1/chat/completions',model:'google/gemma-4-12b-qat',reasoningEffort:effort,onDiagnostic:(event,data)=>{if(event==='model.cooperative_response')diagnostics.push(data);}});
 model.cooperativeMaxTokens=4096;const start=Date.now();let output,error;
 try{output=await model.cooperate(test.input);}catch(e){error=e.code??e.message;}
 results.push({effort,input:test.input,output,error,duration_ms:Date.now()-start,diagnostics});
 await writeFile(new URL('reasoning-probe-01.json',dir),JSON.stringify(results,null,2));console.log(effort,JSON.stringify(output??error));
}
