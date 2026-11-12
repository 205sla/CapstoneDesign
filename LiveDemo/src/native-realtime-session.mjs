import WebSocket from 'ws';
import { NativeLiveSession, decodePCM } from './native-live-session.mjs';
import { validateApiKey } from './live-session.mjs';
import { roleTool } from './coordinator/structured-role.mjs';
import { roleDialogueInstructions } from './coordinator/realtime-role-dialogue.mjs';

export function realtimeRoleSessionConfig() {
  return {type:'realtime',instructions:roleDialogueInstructions,output_modalities:['audio'],
    tools:[roleTool],tool_choice:'auto',audio:{
      input:{format:{type:'audio/pcm',rate:24000},transcription:{model:'gpt-4o-mini-transcribe',language:'ko'},
        turn_detection:{type:'server_vad',threshold:0.5,prefix_padding_ms:300,silence_duration_ms:600,create_response:false,interrupt_response:false}},
      output:{format:{type:'audio/pcm',rate:24000},voice:'marin'}}};
}

// Same native PCM transport and game executor. Realtime events deliberately do
// not pass through the legacy Live transcript/delegation recovery adapter.
export class NativeRealtimeSession extends NativeLiveSession {
  constructor(options){super(options);this.realtimeModel=options.env?.REALTIME_DIALOGUE_MODEL||'gpt-realtime';}
  snapshot(){return {...super.snapshot(),backend:'realtime_roles',model:this.realtimeModel,command_transcription:'dialogue_tool_call'};}
  async create(apiKey){
    apiKey=validateApiKey(apiKey);this.timelineStartedAt=performance.now();this.update('connecting');
    try {
      await new Promise((resolve,reject)=>{
        this.rejectStartup=reject;
        this.startTimer=setTimeout(()=>reject(new Error('openai_timeout')),this.startupTimeoutMs);
        this.socket=this.socketFactory(`wss://api.openai.com/v1/realtime?model=${encodeURIComponent(this.realtimeModel)}`,
          {headers:{Authorization:`Bearer ${apiKey}`},handshakeTimeout:15000,maxPayload:2*1024*1024});
        this.socket.on('unexpected-response',(_req,response)=>{response.resume();reject(new Error(`openai_http_${response.statusCode}`));});
        this.socket.on('message',data=>{
          let event;try{event=JSON.parse(data.toString());}catch{return;}
          if(event.type==='session.created'&&this.state==='connecting'){
            this.id=event.session.id;this.send({type:'session.update',session:realtimeRoleSessionConfig()});
          } else if(event.type==='session.updated'&&this.state==='connecting'){
            try{this.executor=this.createExecutor();this.markStarted();resolve(this.snapshot());}catch(error){reject(error);}
          } else if(event.type==='error'){
            if(this.executor?.handleProtocolError?.(event))return;
            this.error=/^[a-z0-9_]+$/i.test(event.error?.code??'')?event.error.code:'realtime_error';
            if(this.state==='connecting')reject(new Error(this.error));
            else {this.onEvent({type:'error',code:this.error});this.executor?.fail(this.error);}
          } else if(event.type==='input_audio_buffer.speech_started'){
            this.blockedResponse = this.executor?.activeResponse;
            this.audioInterrupted = true;
            this.onEvent({type:'audio.clear',reason:'user_speech'});
          } else if(event.type==='response.created'){
            // Only a response requested after the speech boundary can reopen output.
            this.audioInterrupted = Boolean(this.executor?.pendingSpeech?.size ||
              this.executor?.activeResponse === this.blockedResponse);
          } else if(event.type==='response.output_audio.delta'&&this.state==='connected'){
            if(this.audioInterrupted || this.executor?.cancelledResponses?.has(event.response_id))return;
            try{
              const bytes=decodePCM(event.delta,1500000);this.outputBytes+=bytes.length;
              for(let i=0;i<bytes.length;i+=48000)this.onEvent({type:'audio.output',audio:bytes.subarray(i,i+48000).toString('base64')});
            }catch{this.error='invalid_output_pcm';this.onChange();}
          } else if(event.type==='response.output_audio_transcript.delta'){
            this.onEvent({type:'transcript',speaker:'ai',delta:event.delta});
            this.executor?.diagnose('dialogue.output_transcript',{response_id:event.response_id,delta:event.delta});
          } else if(event.type==='conversation.item.input_audio_transcription.completed'){
            this.onEvent({type:'transcript',speaker:'user',delta:event.transcript});
          } else if(event.type==='response.done')this.usage=event.response.usage??this.usage;
          Promise.resolve(this.executor?.handle(event)).catch(()=>{this.error='dialogue_event_failed';this.executor?.fail(this.error);});
        });
        this.socket.on('error',error=>{this.error||=['EACCES','EPERM'].includes(error.code)?'openai_network_blocked':'openai_connection_failed';reject(new Error(this.error));});
        this.socket.on('close',()=>{
          clearTimeout(this.startTimer);this.executor?.dispose();
          const planned=this.state==='closing';this.finalized=planned;
          if(!planned)this.error||='realtime_disconnected';
          this.update(planned?'closed':'disconnected');this.resolveClosed(planned);reject(new Error(this.error??'session_closed'));
        });
      });return this.snapshot();
    }catch(error){this.error=/^[a-z0-9_]+$/i.test(error.message)?error.message:'realtime_connection_failed';this.socket?.terminate();this.update('error');throw new Error(this.error);}
    finally{clearTimeout(this.startTimer);this.rejectStartup=null;apiKey='';}
  }
  appendAudio(audio){
    if(this.state!=='connected'||this.muted)return;
    const bytes=decodePCM(audio);if(this.socket.bufferedAmount>192000)throw new Error('audio_backpressure');
    this.inputBytes+=bytes.length;this.send({type:'input_audio_buffer.append',audio});
  }
  setMuted(muted){
    if(typeof muted!=='boolean')throw new Error('invalid_mute');
    if(this.state!=='connected')return;this.muted=muted;
    if(muted){this.send({type:'input_audio_buffer.clear'});this.executor?.discardPendingRequest('microphone_muted');}
    this.onChange();
  }
  async close(){
    if(['closed','disconnected'].includes(this.state))return this.snapshot();
    this.update('closing');this.executor?.dispose();clearTimeout(this.startTimer);
    this.rejectStartup?.(new Error('session_cancelled'));
    if(this.socket?.readyState===WebSocket.OPEN)this.socket.close();else this.socket?.terminate();
    const timeout=setTimeout(()=>this.socket?.terminate(),2000);timeout.unref?.();
    await Promise.race([this.closed,new Promise(resolve=>setTimeout(resolve,2100))]);clearTimeout(timeout);
    return this.snapshot();
  }
}
