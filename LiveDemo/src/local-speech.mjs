import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline';

// Only microphone PCM enters this path. No game context, assistant audio or
// previous transcript is supplied to Whisper, and no audio is written to disk.
export async function localSpeechConfig(env) {
  if (env.LOCAL_STT_CONFIG === 'off' || env.COORDINATOR_MODE !== 'unreal') return null;
  const path = env.LOCAL_STT_CONFIG || new URL('../config/local-speech.local.json', import.meta.url);
  let value;
  try { value = JSON.parse(await readFile(path, 'utf8')); }
  catch (error) { if (!env.LOCAL_STT_CONFIG && error.code === 'ENOENT') return null; throw new Error('local_stt_config_invalid'); }
  if (!value || typeof value.python !== 'string' || typeof value.model_directory !== 'string' ||
      !value.python || !value.model_directory || Object.keys(value).some(k=>!['python','model_directory','model'].includes(k)) ||
      !['turbo','large-v3'].includes(value.model ?? 'turbo')) throw new Error('local_stt_config_invalid');
  return value;
}

export class MicrophoneUtterances {
  constructor({ onStart, onEnd, onReject = () => {}, silenceMs = 800, maxMs = 15000, threshold = 250 }) {
    Object.assign(this, { onStart, onEnd, onReject, silenceMs, maxMs, threshold });
    this.cursor = 0; this.serial = 0; this.reset();
  }
  reset() { this.rest = Buffer.alloc(0); this.pre = []; this.active = null; this.quiet = 0; this.blocked = false; }
  push(bytes) {
    this.rest = Buffer.concat([this.rest, bytes]);
    while (this.rest.length >= 960) {
      const frame = this.rest.subarray(0,960); this.rest = this.rest.subarray(960); this.cursor += 20;
      let square = 0; for (let i=0;i<frame.length;i+=2) square += frame.readInt16LE(i) ** 2;
      const loud = Math.sqrt(square / 480) >= this.threshold;
      this.quiet = loud ? 0 : this.quiet + 20;
      if (this.blocked) { if (this.quiet >= this.silenceMs) this.blocked = false; continue; }
      if (!this.active) {
        this.pre.push(Buffer.from(frame)); if(this.pre.length > 12) this.pre.shift();
        if (!loud) continue;
        this.active = { id: null, start_ms: Math.max(0,this.cursor-this.pre.length*20), frames: this.pre, voiced_ms: 20 };
        this.pre = [];
      } else { this.active.frames.push(Buffer.from(frame)); if(loud) this.active.voiced_ms += 20; }
      // A key click must not interrupt speech or withdraw a valid pending task.
      // Retain the onset PCM, but only announce sustained voice activity.
      if(!this.active.id && this.active.voiced_ms>=160) {
        this.active.id=++this.serial;this.onStart({id:this.active.id,start_ms:this.active.start_ms});
      }
      if (this.cursor - this.active.start_ms >= this.maxMs) {
        this.onReject({id:this.active.id,reason:'utterance_too_long'}); this.active=null; this.blocked=true;
      } else if (this.quiet >= this.silenceMs) {
        const a = this.active; this.active=null;
        if(a.voiced_ms < 160) this.onReject({id:a.id,reason:'speech_too_short'});
        else this.onEnd({id:a.id,start_ms:a.start_ms,end_ms:this.cursor-this.quiet,audio:Buffer.concat(a.frames)});
      }
    }
  }
}

export class LocalSpeech {
  constructor({ config, onEvent, diagnose = () => {}, timeoutMs = 15000 }) {
    Object.assign(this,{config,onEvent,diagnose,timeoutMs}); this.pending=new Map();this.epoch=0;this.closed=false;
    this.segmenter=new MicrophoneUtterances({onStart:e=>this.emit({type:'speech_start',...e}),
      onEnd:e=>this.transcribe(e),onReject:e=>e.id?this.emit({type:'rejected',...e}):this.diagnose('local_stt.noise_ignored',{reason:e.reason})});
  }
  emit(e) { if(!this.closed) this.onEvent(e); }
  async start() {
    const env={...process.env, PYTHONUTF8:'1', PYTHONDONTWRITEBYTECODE:'1',HF_HUB_OFFLINE:'1',TRANSFORMERS_OFFLINE:'1',HF_HUB_DISABLE_TELEMETRY:'1'};
    delete env.OPENAI_API_KEY;
    this.child=spawn(this.config.python,['-u',fileURLToPath(new URL('../scripts/local-speech-worker.py',import.meta.url)),
      '--model-directory',this.config.model_directory,'--model',this.config.model??'turbo'],{env,windowsHide:true,stdio:['pipe','pipe','pipe']});
    // Worker errors are codes, never raw stderr, environment, paths or audio.
    this.child.stderr.on('data',()=>{});
    this.child.stdin.on('error',()=>this.failure('local_stt_pipe_failed'));
    const lines=createInterface({input:this.child.stdout});
    await new Promise((resolve,reject)=>{
      this.readyReject=reject;
      const timer=setTimeout(()=>{reject(new Error('local_stt_start_timeout'));this.close();},60000);
      this.startTimer=timer;
      lines.on('line',line=>{
        if(line.length>65536){this.failure('local_stt_invalid_result');return;}
        let e;try{e=JSON.parse(line);}catch{this.failure('local_stt_invalid_result');return;}
        if(e.type==='ready') {clearTimeout(timer);this.ready=true;this.readyReject=null;resolve();return;}
        if(e.type==='error'&&!e.id){this.failure('local_stt_unavailable');return;}
        const p=this.pending.get(e.id);if(!p)return;
        clearTimeout(p.timer);this.pending.delete(e.id);
        if(p.epoch!==this.epoch||this.closed)return;
        if(e.type!=='transcript'||typeof e.text!=='string'||e.text.length>4000){this.failure('local_stt_transcription_failed');return;}
        const result={type:e.text.trim()?'transcript':'rejected',id:p.id,start_ms:p.start_ms,end_ms:p.end_ms,
          text:e.text.trim(),reason:e.text.trim()?undefined:'no_recognized_speech',duration_ms:e.duration_ms,
          latest:!this.segmenter.active?.id&&p.id===this.segmenter.serial};
        this.diagnose('local_stt.result',{...result,audio:undefined});this.emit(result);
      });
      this.child.on('error',()=>this.failure('local_stt_start_failed'));
      this.child.on('exit',()=>{if(!this.closed)this.failure('local_stt_worker_exited');});
    });
  }
  transcribe(e) {
    if(this.closed||!this.ready)return;
    if(this.pending.size>=3){this.failure('local_stt_backpressure');return;}
    const id=`${this.epoch}:${e.id}`, timer=setTimeout(()=>this.failure('local_stt_timeout'),this.timeoutMs);
    this.pending.set(id,{id:e.id,start_ms:e.start_ms,end_ms:e.end_ms,epoch:this.epoch,timer});
    this.child.stdin.write(JSON.stringify({id,audio:e.audio.toString('base64')})+'\n');
  }
  push(bytes) {if(!this.closed&&this.ready)this.segmenter.push(bytes);}
  reset() {this.epoch++;this.segmenter.reset();for(const p of this.pending.values())clearTimeout(p.timer);this.pending.clear();}
  failure(code) {if(this.closed)return;this.readyReject?.(new Error(code));this.readyReject=null;this.emit({type:'error',code});this.close();}
  close() {if(this.closed)return;this.closed=true;this.readyReject?.(new Error('session_cancelled'));this.readyReject=null;
    clearTimeout(this.startTimer);this.reset();this.child?.stdin.end();this.child?.kill();}
}
