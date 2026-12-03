import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const script=fileURLToPath(new URL('../scripts/windows-korean-speech.ps1',import.meta.url));

export function windowsKoreanSpeech(text,signal) {
  signal.throwIfAborted();
  return new Promise((resolve,reject)=>{
    const child=spawn('powershell.exe',['-NoLogo','-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',script],
      {windowsHide:true,signal,stdio:['pipe','pipe','ignore']});
    const chunks=[];
    let size=0;
    child.on('error',reject);
    child.stdin.on('error',reject);
    child.stdout.on('data',chunk=>{
      size+=chunk.length;
      if(size>24000*2*60){child.kill();return;}
      chunks.push(chunk);
    });
    child.on('close',code=>{
      if(code!==0 || !size || size%2 || size>24000*2*60){reject(Error('local_korean_speech_unavailable'));return;}
      resolve(new Response(Buffer.concat(chunks)));
    });
    child.stdin.end(Buffer.from(text,'utf8'));
  });
}
