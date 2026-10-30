import {AsyncLocalStorage} from 'node:async_hooks';
import {randomUUID} from 'node:crypto';
import {InquiryController} from './inquiry-controller.mjs';
import {ExplorationReasoner} from './reasoning.mjs';

// Opt-in, instance-local decorators. No shared module or prototype is modified.
// The scope follows a particular run across awaits, never the mutable current task.
export function attachExploration(coordinator, options) {
  const c=coordinator, scope=new AsyncLocalStorage(), restores=[];
  const reasoner=options.reasoner??new ExplorationReasoner(c.actionModel);
  const controller=new InquiryController({coordinator:c,...options});
  function wrap(object,key,make) {
    const descriptor=Object.getOwnPropertyDescriptor(object,key), original=object[key];
    object[key]=make(original);
    restores.push(()=>descriptor?Object.defineProperty(object,key,descriptor):delete object[key]);
  }
  {
    const original=c.actionModel;
    // Same model endpoint and existing model lock. Ordinary admission/selection
    // still call the original adapter; no independent planner model is started.
    wrap(c,'actionModel',()=>({cancellation:original.cancellation,
      decide(input,options){return input.request_phase==='selection'&&controller.owns(c.task?.command_id)&&c.task.task_id===input.task_id?
        controller.decide(input,reasoner,options):original.decide(input,options);}}));
  }
  wrap(c,'run',original=>function(task,...args){
    return scope.run({task},()=>original.call(this,task,...args));
  });
  wrap(c,'observe',original=>async function(...args){
    const observation=await original.apply(this,args), task=scope.getStore()?.task;
    return task?controller.filter(task,observation):observation;
  });
  const scene=Object.getOwnPropertyDescriptor(c,'initialSceneProvider');
  Object.defineProperty(c,'initialSceneProvider',{configurable:true,get(){
    return controller.owns(scope.getStore()?.task?.command_id)?null:scene.value;
  }});
  restores.push(()=>Object.defineProperty(c,'initialSceneProvider',scene));
  // The v1 submit API records text as a user utterance. Synthetic exploration
  // is explicitly labelled and must not become evidence of a human request.
  const syntheticIds=new Set();
  wrap(c.memory,'add',original=>function(entry){
    if(scope.getStore()?.synthetic && entry.speaker==='user') {
      const utterance_id=randomUUID();syntheticIds.add(utterance_id);
      return {...entry,utterance_id};
    }
    return original.call(this,entry);
  });
  wrap(c.memory,'bind',original=>function(ids,...args){
    for(let i=ids.length-1;i>=0;i--) if(syntheticIds.delete(ids[i])) ids.splice(i,1);
    return original.call(this,ids,...args);
  });
  wrap(c,'submit',original=>function(body){
    if(controller.owns(body?.command_id)) return scope.run({synthetic:true},()=>original.call(this,body));
    if(!this.commands.has(body?.command_id)) controller.onUser();
    return original.call(this,body);
  });
  wrap(c,'cancel',original=>function(...args){controller.onCancel();return original.apply(this,args);});
  const close=controller.close.bind(controller);
  controller.close=()=>{if(controller.closed)return;close();for(const restore of restores.reverse())restore();scope.disable();};
  return controller;
}

export function explorationRuntime(game,policy,options={}) {
  let current=null;
  function ensure(){
    const c=game.requireCoordinator();
    if(current?.c!==c){
      current?.close();
      current=attachExploration(c,{...options,policy,onEvent:event=>{
        game.diagnose(event.type,event);
        game.dialogue?.append('session.commentary.append',null,event.content);
        if(event.episode){
          const changes=event.episode.changes.flatMap(change=>Object.entries(change.fields).map(([k,v])=>`${k}: ${String(v.before)}→${String(v.after)}`)).join('; ');
          game.dialogue?.append('session.thinking.append',null,`관측 변화(일부): ${changes.slice(0,60)||'없음'}. 인과관계 미확정.`);
        }
      }});
    }
    return current;
  }
  const timer=setInterval(()=>{if(current && (current.c.closed || game.coordinator!==current.c)){current.close();current=null;}},500);
  timer.unref();
  return {
    get controller(){return current;},
    control(action,objective){
      if(!['start','stop','status'].includes(action))throw new Error('invalid_exploration_control');
      const controller=ensure();
      if(action==='start')controller.start(objective);
      if(action==='stop')controller.pause('manual_stop');
      return controller.snapshot();
    },
    close(){clearInterval(timer);current?.close();current=null;},
  };
}
