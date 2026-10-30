// Local-only regression using user-provided OBS recording. Decode clips into
// memory, never overwrite the recording or retain temporary microphone audio.
import { spawn } from 'node:child_process';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { LocalSpeech, localSpeechConfig } from '../src/local-speech.mjs';
const arg = name => process.argv.find(a=>a.startsWith(`--${name}=`))?.slice(name.length+3);
const video=arg('video'), ffmpeg=arg('ffmpeg'), output=resolve(arg('output'));
if(!video||!ffmpeg)throw new Error('video_and_ffmpeg_required');
const report={at:new Date().toISOString(),source:video,evidence:'local CPU Whisper on isolated windows of mixed OBS recording; not a new human microphone trial',temporary_audio_files:0,results:[]};
await mkdir(dirname(output),{recursive:true});
const config=await localSpeechConfig({COORDINATOR_MODE:'unreal'});
let resolveResult,rejectResult;
const worker=new LocalSpeech({config,onEvent:event=>{
  if(event.type==='transcript'||event.type==='rejected')resolveResult?.(event);
  else if(event.type==='error')rejectResult?.(new Error(event.code));
}});
try {
  const began=performance.now();await worker.start();report.startup_ms=Math.round(performance.now()-began);
  for(const [name,start,duration,tail] of [
    ['button_question',35.9,3.7,/버튼.*어디|버튼.*어딨|버튼.*어딨어/],
    ['lever_move',51.9,3.5,/레버.*앞으로.*가/],
    ['lever_close',161.8,3.6,/레버.*다시.*닫아\s*줘/]]) {
    const raw=await new Promise((resolve,reject)=>{
      const child=spawn(ffmpeg,['-v','error','-ss',String(start),'-i',video,'-t',String(duration),'-vn','-ac','1','-ar','24000','-f','s16le','pipe:1'],{windowsHide:true,stdio:['ignore','pipe','pipe']});
      const parts=[];child.stdout.on('data',b=>parts.push(b));child.stderr.on('data',()=>{});
      child.on('error',reject);child.on('exit',code=>code===0?resolve(Buffer.concat(parts)):reject(new Error('clip_decode_failed')));
    });
    worker.reset();let timer;
    const result=new Promise((resolve,reject)=>{resolveResult=resolve;rejectResult=reject;timer=setTimeout(()=>reject(new Error('transcription_timeout')),20000);});
    worker.push(Buffer.concat([Buffer.alloc(24000),raw,Buffer.alloc(48000)]));
    let event;try{event=await result;}finally{clearTimeout(timer);}
    const item={name,start_seconds:start,duration_seconds:duration,text:event.text??'',inference_ms:event.duration_ms,ok:tail.test(event.text??'')};
    report.results.push(item);console.log(JSON.stringify(item));
  }
}catch(error){report.error=error.message;}
finally{worker.close();report.ok=!report.error&&report.results.length===3&&report.results.every(r=>r.ok);await writeFile(output,JSON.stringify(report,null,2));}
if(!report.ok)process.exitCode=1;
