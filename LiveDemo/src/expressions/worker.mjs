import {analyzeExpression} from './decisions.mjs';
let key='',active=null;
process.on('message',async message=>{
  if(message?.type==='init'){key=message.api_key;return;}
  if(message?.type==='cancel'){active?.abort();return;}
  if(message?.type!=='analyze'||active||!key)return;
  const controller=new AbortController();active=controller;
  const timer=setTimeout(()=>controller.abort(),2200);
  const started=performance.now();
  try {
    const result=await analyzeExpression(message.text,{apiKey:key,signal:controller.signal,source:message.source});
    process.send?.({type:'result',request_id:message.request_id,...result,latency_ms:Math.round(performance.now()-started)});
  } catch(error){process.send?.({type:'failed',request_id:message.request_id,code:controller.signal.aborted?'expression_timeout':/^expression_http_\d+$/.test(error.message)?error.message:'expression_unavailable'});}
  finally{clearTimeout(timer);active=null;}
});
process.once('disconnect',()=>{key='';active?.abort();process.exit(0);});
