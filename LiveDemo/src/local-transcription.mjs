import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {fileURLToPath} from 'node:url';
import {MicrophoneUtterances} from './microphone-utterances.mjs';

// Optional local ASR transport. Hypotheses have no execution authority. One
// decoder owns the GPU; finals take priority over the latest partial snapshot.
export class LocalTranscription {
  constructor({config,onEvent,diagnose=()=>{},streamPartials=false,spawnImpl=spawn}) {
    Object.assign(this,{config,onEvent,diagnose,streamPartials,spawnImpl});
    this.epoch=0;this.serial=0;this.turns=new Map();this.finals=[];this.ready=false;this.closed=false;
    this.segmenter=new MicrophoneUtterances({silenceMs:config.silenceMs,
      onStart:event=>{
        this.turns.set(event.id,{...event,chunks:[],bytes:0,lastPartial:0,text:'',ended:false});
        this.emit({type:'speech_start',...event});
      },
      onAudio:({id,audio})=>{
        const turn=this.turns.get(id);if(!turn)return;
        turn.chunks.push(audio);turn.bytes+=audio.length;
        const duration=turn.bytes/48;
        if(this.streamPartials&&this.segmenter.quiet<this.config.silenceMs&&duration>=800&&duration-turn.lastPartial>=this.config.partialMs){
          turn.lastPartial=duration;
          this.partial={id,epoch:this.epoch,audio:Buffer.concat(turn.chunks),final:false};this.pump();
        }
      },
      onEnd:event=>{
        const turn=this.turns.get(event.id);if(!turn)return;
        turn.ended=true;Object.assign(turn,{start_ms:event.start_ms,end_ms:event.end_ms});
        if(this.partial?.id===event.id)this.partial=null;
        if(this.finals.length>=3){this.failure('local_transcription_backpressure');return;}
        this.finals.push({...event,epoch:this.epoch,final:true});this.pump();
      },
      onReject:event=>{if(event.id){this.turns.delete(event.id);if(this.partial?.id===event.id)this.partial=null;this.emit({type:'rejected',...event});}}
    });
  }
  emit(event){if(!this.closed)this.onEvent(event);}
  snapshot(){return {model:this.config.model,ready:this.ready,closed:this.closed,backend:this.config.backend};}
  start(){
    if(this.closed||this.child)return Promise.reject(Error('local_transcription_already_started'));
    return new Promise((resolve,reject)=>{
      this.startResolve=resolve;this.startReject=reject;
      this.startTimer=setTimeout(()=>this.failure('local_transcription_start_timeout'),120000);
      this.child=this.spawnImpl(this.config.python,[fileURLToPath(new URL('../scripts/local-asr-worker.py',import.meta.url)),
        '--backend',this.config.backend,'--model',this.config.modelPath,
        ...(this.config.runtimePath?['--runtime',this.config.runtimePath]:[]),
        ...(this.config.dllPath?['--dll-path',this.config.dllPath]:[])],{windowsHide:true,stdio:['pipe','pipe','pipe']});
      this.child.once('error',()=>this.failure('local_transcription_start_failed'));
      this.child.once('exit',()=>{if(!this.closed)this.failure('local_transcription_exited');});
      this.child.stdin.on('error',()=>{if(!this.closed)this.failure('local_transcription_pipe_failed');});
      // Drain diagnostics without exposing raw local paths or model logs to users.
      this.child.stderr.on('data',()=>{});
      createInterface({input:this.child.stdout}).on('line',line=>{
        if(line.length>65536){this.failure('local_transcription_invalid_event');return;}
        let event;try{event=JSON.parse(line);}catch{return;}
        this.receive(event);
      });
    });
  }
  receive(event){
    if(this.closed)return;
    if(event.ready&&!this.ready){clearTimeout(this.startTimer);this.ready=true;this.startResolve?.();this.startResolve=null;this.startReject=null;return;}
    const job=this.active;
    if(!job||event.id!==job.requestId)return;
    clearTimeout(this.jobTimer);this.active=null;
    const turn=this.turns.get(job.id);
    if(job.epoch===this.epoch&&turn){
      if(event.error){if(job.final){this.turns.delete(job.id);this.emit({type:'rejected',id:job.id,reason:'local_transcription_failed'});}}
      else if(typeof event.text!=='string'||!event.text.isWellFormed()||event.text.includes('\0')||event.text.length>4000){
        if(job.final){this.turns.delete(job.id);this.emit({type:'rejected',id:job.id,reason:'invalid_transcript'});}
      }else{
        const text=event.text.trim(),item_id='local:'+this.epoch+':'+job.id;
        this.diagnose('local_transcription.decoded',{id:job.id,final:job.final,elapsed_ms:event.ms,audio_ms:job.audio.length/48});
        if(job.final){
          this.turns.delete(job.id);
          this.emit(text?{type:'transcript',id:job.id,item_id,text,start_ms:turn.start_ms,end_ms:turn.end_ms,latest:!this.turns.size}:
            {type:'rejected',id:job.id,reason:'empty_transcript'});
        }else if(text&&text!==turn.text){
          if(!text.startsWith(turn.text)){this.emit({type:'partial_reset',id:job.id,item_id});turn.text='';}
          this.emit({type:'partial_transcript',id:job.id,item_id,text:text.slice(turn.text.length)});turn.text=text;
        }
      }
    }
    this.pump();
  }
  pump(){
    if(!this.ready||this.closed||this.active)return;
    let job=this.finals.shift();
    if(!job){job=this.partial;this.partial=null;}
    if(!job)return;
    if(job.epoch!==this.epoch||!this.turns.has(job.id)){this.pump();return;}
    job.requestId=String(++this.serial);this.active=job;
    this.jobTimer=setTimeout(()=>this.failure('local_transcription_timeout'),15000);
    this.child.stdin.write(JSON.stringify({id:job.requestId,pcm:job.audio.toString('base64')})+'\n');
  }
  push(audio){if(this.ready&&!this.closed)this.segmenter.push(audio);}
  reset(){this.epoch++;this.segmenter.reset();this.turns.clear();this.finals=[];this.partial=null;}
  failure(code){if(this.closed)return;this.startReject?.(Error(code));this.emit({type:'error',code});this.close();}
  close(){if(this.closed)return;this.closed=true;clearTimeout(this.startTimer);clearTimeout(this.jobTimer);
    this.startReject?.(Error('session_cancelled'));this.startReject=null;this.reset();this.child?.kill();}
}
