import {fork} from 'node:child_process';
import {fileURLToPath} from 'node:url';

// Own process, one in-flight request and one replaceable pending request per source.
// A stalled model/worker can never await or backpressure the voice transport.
export class ExpressionClient {
  constructor({apiKey,onResult=()=>{},onStatus=()=>{},spawn=fork}) {
    Object.assign(this,{onResult,onStatus,sequence:0,closed:false,pending:new Map(),active:null});
    try {
      this.child=spawn(fileURLToPath(new URL('./worker.mjs',import.meta.url)),[],{windowsHide:true,stdio:['ignore','ignore','ignore','ipc'],execArgv:[],
        env:{SystemRoot:process.env.SystemRoot??'',PATH:process.env.PATH??''}});
      this.child.on('error',()=>this.fail('expression_worker_failed'));
      this.child.on('exit',()=>this.fail('expression_worker_exited'));
      this.child.on('message',m=>{
        if(this.closed||!this.active||m?.request_id!==this.active.request_id)return;
        const active=this.active;clearTimeout(this.watchdog);this.active=null;
        if(m.type==='result')this.onResult({...m,...active.identity});
        else this.onStatus(m.code??'expression_unavailable',active.identity);
        this.pump();
      });
      this.child.send({type:'init',api_key:apiKey},error=>{if(error)this.fail('expression_worker_failed');});
    }catch{this.fail('expression_worker_failed');}
  }
  submit(identity,text){if(this.closed)return;this.pending.set(identity.source==='user'?'user':'ai',{identity,text,request_id:++this.sequence});this.pump();}
  pump(){
    if(this.closed||this.active||!this.pending.size)return;
    const source=this.pending.has('ai')?'ai':'user';this.active=this.pending.get(source);this.pending.delete(source);
    this.watchdog=setTimeout(()=>this.fail('expression_worker_timeout'),3200);this.watchdog.unref?.();
    try{this.child.send({type:'analyze',request_id:this.active.request_id,text:this.active.text,source:this.active.identity.source??'ai'},error=>{if(error)this.fail('expression_worker_failed');});}
    catch{this.fail('expression_worker_failed');}
  }
  fail(code){if(this.closed)return;this.onStatus(code);this.close();}
  close(){if(this.closed)return;this.closed=true;clearTimeout(this.watchdog);this.active=null;this.pending.clear();this.child?.kill();}
}
