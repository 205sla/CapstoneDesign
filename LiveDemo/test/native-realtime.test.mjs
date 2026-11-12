import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {NativeRealtimeSession,realtimeRoleSessionConfig} from '../src/native-realtime-session.mjs';
import {NativeLiveSession} from '../src/native-live-session.mjs';
class Socket extends EventEmitter {
 readyState=1;bufferedAmount=0;sent=[];
 send(raw){this.sent.push(JSON.parse(raw));}
 receive(e){this.emit('message',Buffer.from(JSON.stringify(e)));}
 close(){this.readyState=3;this.emit('close');}terminate(){this.close();}
}
test('Realtime role session uses its own protocol, waits for config ACK, and carries PCM without a third reasoning backend',async()=>{
 const socket=new Socket(),events=[],handled=[];let url;
 const adapter={start(){},handle:e=>handled.push(e),dispose(){},discardPendingRequest(){},diagnose(){}};
 const session=new NativeRealtimeSession({env:{COORDINATOR_MODE:'unreal'},onEvent:e=>events.push(e),
  socketFactory:u=>{url=u;return socket;},dialogueFactory:()=>adapter});
 assert.ok(session instanceof NativeLiveSession);
 const promise=session.create('synthetic-realtime-key');
 socket.receive({type:'session.created',session:{id:'realtime1'}});
 assert.equal(session.state,'connecting');assert.ok(url.startsWith('wss://api.openai.com/v1/realtime?model='));
 assert.deepEqual(socket.sent[0],{type:'session.update',session:realtimeRoleSessionConfig()});
 socket.receive({type:'session.updated',session:{id:'realtime1'}});await promise;
 session.appendAudio('AAA=');assert.equal(socket.sent.at(-1).type,'input_audio_buffer.append');
 socket.receive({type:'response.output_audio.delta',delta:'AAA='});assert.equal(events.at(-1).type,'audio.output');
 session.setMuted(true);const count=socket.sent.length;session.appendAudio('AAA=');assert.equal(socket.sent.length,count);
 await session.close();assert.equal(session.state,'closed');assert.ok(!socket.sent.some(e=>e.type==='session.start'||e.type==='session.close'));
});
test('Realtime config requires explicit interpretation responses instead of automatic speech-time action guessing',()=>{
 const config=realtimeRoleSessionConfig();assert.equal(config.audio.input.turn_detection.create_response,false);
 assert.equal(config.tools.length,1);assert.equal(config.tools[0].name,'interpret_cooperative_turn');
 assert.equal(config.audio.input.format.rate,24000);assert.equal(config.audio.output.format.rate,24000);
 assert.equal(config.delegation,undefined);
});

test('Realtime barge-in clears playback and rejects old deltas until a new response',async()=>{
 const socket=new Socket(),events=[];
 const adapter={activeResponse:{id:'old'},pendingSpeech:new Set(),cancelledResponses:new Set(),start(){},dispose(){},diagnose(){},
 handle(e){if(e.type==='input_audio_buffer.speech_started'){this.pendingSpeech.add(e.item_id);this.cancelledResponses.add('old');}
 else if(e.type==='response.created')this.activeResponse={id:e.response.id};}};
 const session=new NativeRealtimeSession({env:{COORDINATOR_MODE:'unreal'},onEvent:e=>events.push(e),socketFactory:()=>socket,dialogueFactory:()=>adapter});
 const p=session.create('synthetic-key');socket.receive({type:'session.created',session:{id:'rt'}});socket.receive({type:'session.updated'});await p;
 socket.receive({type:'input_audio_buffer.speech_started',item_id:'user2'});
 assert.equal(events.at(-1).type,'audio.clear');
 socket.receive({type:'response.output_audio.delta',response_id:'old',delta:'AAA='});assert.equal(events.length,1);
 adapter.pendingSpeech.clear();adapter.activeResponse={id:null};
 socket.receive({type:'response.created',response:{id:'new'}});
 socket.receive({type:'response.output_audio.delta',response_id:'old',delta:'AAA='});assert.equal(events.length,1);
 socket.receive({type:'response.output_audio.delta',response_id:'new',delta:'AAA='});assert.equal(events.at(-1).type,'audio.output');
 assert.equal(session.state,'connected');await session.close();
});
