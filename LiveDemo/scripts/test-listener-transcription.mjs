// Real Korean TTS, streaming ASR and Decisions. No game action path is invoked.
import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import {RealtimeTranscription} from '../src/realtime-transcription.mjs';
import {synthesizeTypedVoice} from '../src/typed-voice-provider.mjs';
import {SpeechExpressionStream} from '../src/expressions/speech-stream.mjs';
const arg=n=>process.argv.find(a=>a.startsWith(`--${n}=`))?.slice(n.length+3);
const output=arg('output');if(!output||!arg('key-file'))throw Error('new --output and --key-file required');
const report={scope:'Actual synthetic Korean audio -> streaming transcription -> Decisions; no human microphone or action execution',events:[],expressions:[],ok:false};
const pause=ms=>new Promise(r=>setTimeout(r,ms));const start=performance.now();const at=()=>Math.round(performance.now()-start);
let apiKey=(await fs.readFile(arg('key-file'),'utf8')).trim(),stream,asr;
try{
 const text='정말 고마워. 네가 옆에서 하나씩 알려줘서 큰 도움이 됐어. 처음에는 길을 못 찾았는데 이제 알 것 같아. 끝까지 같이 해 줘서 든든하고 기뻐.';
 const pcm=await synthesizeTypedVoice(text,{env:process.env,signal:AbortSignal.timeout(30000)});
 stream=new SpeechExpressionStream({apiKey,send:e=>{if(e.type.startsWith('expression.'))report.expressions.push({at:at(),...e});}});
 asr=new RealtimeTranscription({streamPartials:true,onEvent:e=>{
  report.events.push({at:at(),...e});
  const phase={speech_start:'start',partial_transcript:'delta',transcript:'final',rejected:'cancel'}[e.type];
  if(phase)stream.handle({type:'presentation.user',phase,source_id:`test:${e.id}`,text:e.text});
 }});
 await asr.start(apiKey);apiKey='';report.audio_start=at();report.audio_duration_ms=pcm.length/48;
 for(let offset=0;offset<pcm.length;offset+=960){asr.push(pcm.subarray(offset,offset+960));await pause(20);}
 report.audio_end=at();
 for(let i=0;i<45;i++){asr.push(Buffer.alloc(960));await pause(20);}
 for(let i=0;i<100&&!report.events.some(e=>e.type==='transcript'||e.type==='error');i++)await pause(100);
 await pause(1200);
 assert.equal(report.events.some(e=>e.type==='error'),false);
 assert.ok(report.events.some(e=>e.type==='partial_transcript'&&e.at<report.audio_end),'partial before end of input speech');
 assert.ok(report.events.some(e=>e.type==='transcript'),'identified final');
 assert.ok(report.expressions.some(e=>e.type==='expression.result'&&e.source==='user'&&e.expression_id==='happy'),'human gratitude reaction');
 report.ok=true;
}catch(error){report.error=error.message;process.exitCode=1;}
finally{apiKey='';asr?.close();stream?.close();await fs.writeFile(output,JSON.stringify(report,null,2));console.log(JSON.stringify({ok:report.ok,error:report.error,partial_count:report.events.filter(e=>e.type==='partial_transcript').length,results:report.expressions.filter(e=>e.type==='expression.result').map(e=>({at:e.at,expression:e.expression_id})),output}));}
