import {randomUUID} from 'node:crypto';
import {ExpressionClient} from './client.mjs';
import {expressions} from './decisions.mjs';
const validId=s=>typeof s==='string'&&/^[\w:.-]{1,180}$/.test(s);

/** Native output observer. PCM bytes and transcript strings always pass through unchanged.
 * Live has no output timing/done events: 700ms of PCM silence estimates utterance boundaries.
 * Realtime keeps response/item identity and its explicit completion/cancellation boundary.
 */
export class SpeechExpressionStream {
  constructor({apiKey,send,clock=()=>performance.now(),clientFactory=o=>new ExpressionClient(o),isCurrent=()=>true}){
    Object.assign(this,{send,clock,isCurrent,streamId:randomUUID(),samples:0,counter:0,utterances:new Map(),current:null,quietSamples:0,closed:false});
    this.client=clientFactory({apiKey,onResult:r=>this.result(r),onStatus:(code,identity)=>{
      if(identity&&!this.findCurrent(identity))return;
      this.emit({type:'expression.status',code,...(identity?{source:identity.source??'ai',utterance_id:identity.utterance_id,revision:identity.revision}:{})});
    }});
    this.emit({type:'speech.stream',sample_rate:24000});
    this.sweep=setInterval(()=>this.expire(),500);this.sweep.unref?.();
  }
  emit(event){if(!this.closed&&this.isCurrent())this.send({...event,stream_id:this.streamId,schema_version:1});}
  open(sourceId){
    const u={id:`u${++this.counter}`,sourceId,text:'',revision:0,lastAt:this.clock(),start:this.samples,end:null};
    this.utterances.set(u.id,u);this.current=u;this.quietSamples=0;
    while(this.utterances.size>16){const [id,old]=this.utterances.entries().next().value;clearTimeout(old.timer);this.utterances.delete(id);}
    return u;
  }
  source(sourceId){return sourceId?[...this.utterances.values()].find(u=>u.sourceId===sourceId):null;}
  finish(u=this.current,cancelled=false){
    if(!u||u.cancelled||u.end!==null&&!cancelled)return;u.end??=this.samples;u.cancelled=cancelled;
    this.emit({type:cancelled?'speech.cancel':'speech.end',utterance_id:u.id,end_sample:u.end});
    if(this.current===u)this.current=null;
    if(cancelled){clearTimeout(u.timer);u.revision++;}else this.schedule(u,0);
  }
  handle(event){
    if(this.closed||!this.isCurrent()){this.close();return event;}
    if(event.type==='presentation.user'){this.user(event);return null;}
    const sourceId=validId(event.source_id)?event.source_id:null;
    if(event.type==='speech.source_end'){
      for(const u of this.utterances.values())if(u.sourceId?.startsWith(`${event.response_id}:`))this.finish(u,event.cancelled===true);
      return null;
    }
    if(event.type==='transcript'&&event.speaker==='ai'&&typeof event.delta==='string'){
      const u=sourceId?(this.source(sourceId)??this.open(sourceId)):(this.current??this.open(null));
      if(!u.cancelled){u.text=(u.text+event.delta).slice(-1600);u.revision++;u.lastAt=this.clock();this.schedule(u,/[.!?。！？]\s*$/.test(event.delta)?0:200);}
      return {...event,speech:{stream_id:this.streamId,utterance_id:u.id,revision:u.revision}};
    }
    if(event.type!=='audio.output')return event;
    const pcm=Buffer.from(event.audio,'base64'),spans=[];
    for(let byte=0;byte<pcm.length;byte+=960){
      const end=Math.min(pcm.length,byte+960);let sum=0,peak=0;
      for(let i=byte;i+1<end;i+=2){const x=pcm.readInt16LE(i);sum+=x*x;peak=Math.max(peak,Math.abs(x));}
      const count=(end-byte)/2,voiced=peak>220;
      let u=sourceId?(this.source(sourceId)??this.open(sourceId)):this.current;
      if(!u&&voiced)u=this.open(null);
      if(u&&!u.cancelled&&u.end===null){
        u.lastAt=this.clock();const rms=Math.min(1,Math.sqrt(sum/Math.max(1,count))/5000);
        spans.push({utterance_id:u.id,start_sample:this.samples,end_sample:this.samples+count,level:rms});
        if(voiced)this.quietSamples=0;else this.quietSamples+=count;
      }
      this.samples+=count;
      if(!sourceId&&u&&this.quietSamples>=16800)this.finish(u);
    }
    return {...event,speech:{stream_id:this.streamId,start_sample:this.samples-pcm.length/2,end_sample:this.samples,spans}};
  }
  schedule(u,delay){
    if(u.cancelled||u.text.trim().length<2||u.submitted===u.revision)return;
    // A throttle, not a trailing debounce: continuous speech must still produce faces.
    if(u.timer&&delay>0)return;clearTimeout(u.timer);
    u.timer=setTimeout(()=>{
      u.timer=null;
      if(this.closed||!this.isCurrent()||u.cancelled)return;
      u.submitted=u.revision;
      this.client.submit({source:u.source??'ai',utterance_id:u.id,revision:u.revision,requested_at:this.clock()},u.text);
    },delay);u.timer.unref?.();
  }
  user(event){
    if(event.phase==='cancel'&&!event.source_id){this.cancelUser();return;}
    if(!validId(event.source_id))return;
    if(event.phase==='start'){
      this.cancelUser();
      this.listener={id:`h${++this.counter}`,source:'user',sourceId:event.source_id,text:'',revision:0,lastAt:this.clock()};
      this.emit({type:'expression.user_start',utterance_id:this.listener.id,source:'user'});return;
    }
    const u=this.listener;if(!u||u.sourceId!==event.source_id||u.cancelled)return;
    if(event.phase==='cancel'){this.cancelUser();return;}
    if(!['delta','final'].includes(event.phase)||typeof event.text!=='string'||u.final)return;
    u.text=(event.phase==='final'?event.text:u.text+event.text).slice(-1600);u.final=event.phase==='final';u.revision++;u.lastAt=this.clock();
    // Corrections revoke a partial reaction immediately, even if the new request fails.
    this.emit({type:'expression.user_revision',source:'user',utterance_id:u.id,revision:u.revision,final:u.final});
    this.schedule(u,u.final?0:250);
  }
  cancelUser(){if(this.listener){clearTimeout(this.listener.timer);this.listener.cancelled=true;this.emit({type:'speech.cancel',source:'user',utterance_id:this.listener.id});this.listener=null;}}
  findCurrent(r){
    const u=r.source==='user'?this.listener:this.utterances.get(r.utterance_id);
    return u&&u.id===r.utterance_id&&!u.cancelled&&u.revision===r.revision&&this.clock()-r.requested_at<=3000?u:null;
  }
  result(r){
    const u=this.findCurrent(r);
    if(!u||!Object.hasOwn(expressions,r.expression_id))return;
    if(!Number.isFinite(r.intensity)||!Number.isFinite(r.confidence))return;
    this.emit({type:'expression.result',source:u.source??'ai',utterance_id:u.id,revision:r.revision,expression_id:r.expression_id,
      intensity:Math.min(1.35,Math.max(.65,r.intensity)),confidence:Math.min(1,Math.max(0,r.confidence)),latency_ms:r.latency_ms??0});
  }
  expire(){
    if(!this.isCurrent()){this.close();return;}
    if(this.listener&&this.clock()-this.listener.lastAt>8000)this.cancelUser();
    for(const [id,u]of this.utterances)if(this.clock()-u.lastAt>8000){this.finish(u,true);clearTimeout(u.timer);this.utterances.delete(id);}
  }
  close(){if(this.closed)return;this.cancelUser();this.emit({type:'speech.reset'});this.closed=true;clearInterval(this.sweep);for(const u of this.utterances.values())clearTimeout(u.timer);this.utterances.clear();this.client?.close();}
}
