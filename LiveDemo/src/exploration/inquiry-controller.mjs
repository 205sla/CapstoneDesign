import {randomUUID} from 'node:crypto';
import {assessTarget,validatePolicy} from './policy.mjs';
import {publicObjects,planningContext,validatePlan} from './reasoning.mjs';
const done=new Set(['completed','failed','cancelled']);

export class InquiryController {
  constructor(options){
    const {coordinator,policy,onEvent=()=>{},intervalMs=1500}=options;
    this.c=coordinator;this.policy=structuredClone(validatePolicy(policy));this.onEvent=onEvent;
    this.enabled=false;this.seen=new Set();this.commands=new Map();this.episodes=[];this.steps=0;this.state='paused';
    // Stop proposing NEW autonomous work, but let the coordinator's admission
    // model decide whether an incoming utterance replaces an owned action.
    this.onUser=()=>this.pause('player_request',false);
    this.onCancel=()=>this.pause('player_cancel',false);
    this.onCommand=command=>{
      if(!this.active || command.task_id!==this.c.task?.task_id || !this.owns(this.c.task.command_id)) return;
      this.active.target_id=command.action.target_id;this.state='probing';
    };
    this.onUpdate=event=>{
      if(!this.active || !this.owns(this.c.task?.command_id) || event.task_id!==this.c.task.task_id) return;
      if(done.has(event.state)) {this.active.terminal=structuredClone(event);this.active.endedAt=Date.now();this.state='observing_result';}
      else if(['asking','failed','unknown','unchanged'].includes(event.state)) this.pause(event.state,false);
    };
    coordinator.on('execution_command',this.onCommand);coordinator.on('update',this.onUpdate);
    this.timer=setInterval(()=>void this.tick(),intervalMs);this.timer.unref?.();
    this.objective='다음 구역으로 진행하기 위해 현재 막힌 곳을 확인하고 해결 방법을 탐색한다.';
    this.mode='inquiry';this.plans=[];this.counts=new Map();this.settleMs=options.settleMs??2000;
    this.sessionKey=null;
  }
  start(objective){
    if(this.c.task?.state==='asking'&&this.owns(this.c.task.command_id))this.active=null;
    if(objective!==undefined){
      if(typeof objective!=='string'||!objective.trim()||objective.length>500)throw new Error('invalid_exploration_objective');
      if(this.active&&!this.active.terminal)throw new Error('stop_exploration_before_changing_objective');
      this.objective=objective.trim();
    }
    if(this.closed)return;this.enabled=true;this.state='watching';void this.tick();
  }
  owns(id){return this.commands.has(id);}
  event(type,content,detail={}){this.lastEvent={type,event_id:randomUUID(),content,...detail};this.onEvent(this.lastEvent);}
  snapshot(){return {enabled:this.enabled,state:this.state,steps:this.steps,seen:this.seen.size,episodes:structuredClone(this.episodes),last_event:this.lastEvent??null,mode:this.mode,objective:this.objective,plans:structuredClone(this.plans),session_key:this.sessionKey};}
  pause(reason,cancel=true){
    this.enabled=false;this.state=reason;
    if(cancel&&this.active&&this.owns(this.c.task?.command_id)&&!done.has(this.c.task?.state)&&this.c.task?.state!=='unknown')this.c.cancel();
  }
  close(){this.closed=true;clearInterval(this.timer);this.c.off('execution_command',this.onCommand);this.c.off('update',this.onUpdate);}
  candidates(observation){
    if(observation.map_id!=='puzzle_lab')return [];
    return observation.available_actions.filter(a=>{
      const o=observation.known_objects.find(o=>o.id===a.target_id);
      if(!o)return false;
      const permissions=assessTarget(this.policy,o).allowed_intents;
      if((this.counts.get(`${a.action}:${a.target_id}`)??0)>=this.policy.budget.max_probes_per_target)return false;
      return (a.action==='interact'&&['lever','button'].includes(o.state?.kind)&&permissions.includes('activate_once'))||
        (a.action==='move_to'&&permissions.includes('approach'));
    });
  }
  filter(task,observation){
    if(!this.owns(task.command_id))return observation;
    const copy=structuredClone(observation),scope=this.commands.get(task.command_id);
    const sameSession=this.sessionKey===`${this.c.context.session_id}:${observation.agent_context?.observation_session??''}`;
    copy.available_actions=this.enabled&&sameSession?this.candidates(copy).filter(a=>scope.has(a.candidate_id)):[];
    return copy;
  }
  async decide(input,reasoner,options){
    const context=planningContext(input,this),plan=await reasoner.plan(context,options);
    if(!plan||options?.signal?.aborted||!this.enabled||this.closed||this.active?.task_id&&this.active.task_id!==input.task_id)return null;
    validatePlan(plan,context);
    if(!this.active)return null;
    // Bind evidence to the actual model observation, not an older polling tick.
    this.active.before=structuredClone(input.observation);this.active.task_id=input.task_id;this.active.plan=structuredClone(plan);
    this.plans.push({task_id:input.task_id,...structuredClone(plan)});if(this.plans.length>20)this.plans.shift();
    this.event('exploration.hypothesis','탐색 가설(미확정): '+plan.hypothesis,{plan});
    const identity=Object.fromEntries(['schema_version','session_id','map_instance_id','request_id','task_id','task_epoch','observation_revision'].map(k=>[k,input[k]]));
    if(plan.kind==='ask')return {...identity,kind:'ask',question:plan.question};
    const candidate=input.observation.available_actions.find(a=>a.candidate_id===plan.candidate_id);
    this.active.action={action:candidate.action,target_id:candidate.target_id};
    return {...identity,kind:'action',candidate_id:candidate.candidate_id,action:{action:candidate.action,target_id:candidate.target_id,arguments:candidate.arguments}};
  }
  async tick(){
    if(this.busy||this.closed||this.c.closed)return;
    this.busy=true;
    try{
      if(this.enabled&&this.active&&!this.active.terminal&&Date.now()-this.active.startedAt>this.policy.budget.max_ms){this.pause('budget_expired');return;}
      if(!this.enabled&&!this.active?.terminal)return;
      if(this.c.modelUnsettled||(this.c.operation&&!done.has(this.c.operation.status)))return;
      if(!this.active&&(this.c.admission||(this.c.task&&!done.has(this.c.task.state)&&!(this.owns(this.c.task.command_id)&&this.c.task.state==='asking'))))return;
      const observation=await this.c.observe(new AbortController().signal);
      if(this.closed||this.c.closed)return;
      const key=`${this.c.context.session_id}:${observation.agent_context?.observation_session??''}`;
      if(this.sessionKey!==null&&this.sessionKey!==key){
        this.pause('observation_session_changed',false);this.episodes=[];this.plans=[];this.commands.clear();this.counts.clear();this.seen.clear();this.steps=0;this.active=null;this.sessionKey=key;return;
      }
      this.sessionKey=key;
      if(this.active?.terminal){
        const active=this.active;
        if(Date.now()-active.endedAt<this.settleMs)return;
        const fresh=observation.observation_revision>active.before.observation_revision;
        if(!fresh&&Date.now()-active.endedAt<5000)return;
        const before=publicObjects(active.before),after=publicObjects(observation),changes=[];
        for(const object of after){
          const prior=before.find(o=>o.id===object.id);if(!prior)continue;
          const fields={};
          for(const [key,value] of Object.entries(object.state))if(Object.hasOwn(prior.state,key)&&prior.state[key]!==value)fields[key]={before:prior.state[key],after:value};
          if(Object.keys(fields).length)changes.push({target_id:object.id,fields});
        }
        const episode={id:`experiment-${this.episodes.length+1}`,task_id:active.terminal.task_id,target_id:active.target_id??null,
          action:active.action??null,plan:active.plan??null,status:active.terminal.state,result:active.terminal.result??null,
          before_revision:active.before.observation_revision,after_revision:observation.observation_revision,fresh,
          before,after,changes:fresh?changes:[],missing_after:before.filter(o=>!after.some(p=>p.id===o.id)).map(o=>o.id),
          observation_window_ms:Date.now()-active.endedAt,causality:'not_established',confounders:'other_actor_activity_not_controlled'};
        this.episodes.push(episode);
        if(active.action){const key=`${active.action.action}:${active.action.target_id}`;this.counts.set(key,(this.counts.get(key)??0)+1);}
        this.event('exploration.result','실험 결과를 관측했습니다. 상태 변화와 인과 가설을 구분해 설명하세요.',{episode});
        this.active=null;this.state=this.enabled?'watching':'paused';return;
      }
      if(!this.enabled||!observation.execution_idle)return;
      if(this.steps>=this.policy.budget.max_steps){this.pause('step_budget',false);return;}
      publicObjects(observation).forEach(o=>this.seen.add(o.id));
      const command_id=randomUUID();this.commands.set(command_id,new Set(this.candidates(observation).map(a=>a.candidate_id)));
      this.active={command_id,before:structuredClone(observation),startedAt:Date.now()};this.steps++;this.state='deciding';
      this.c.submit({command_id,text:`[자율 탐색 작업: 플레이어 발화가 아님] ${this.objective} 현재 관측과 이번 세션의 실험으로 가설을 평가하고 다음 실험 하나를 선택하라. 부족한 정보나 협동이 필요하면 질문하라.`});
    }catch(error){this.event('exploration.error','탐색을 보류했습니다.',{error:error.code??error.message});this.pause('error');}
    finally{this.busy=false;}
  }
}
