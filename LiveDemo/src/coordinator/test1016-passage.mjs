import { scopeOf } from './cooperative-memory.mjs';
import {explorationOptions, JointExploration} from './joint-exploration.mjs';
import {actionReasons, independentOptions, independentSceneKey, independentWorldState} from './independent-action.mjs';
import {MechanismReactions} from './mechanism-reaction.mjs';
import {stageIntroduction} from './stage-introduction.mjs';
import {jointExitPlan,timingReason} from './joint-exit.mjs';

function doors(observation) {
  return observation.known_objects.filter(o => o.visibility === 'visible' && typeof o.state?.passage_walkable === 'boolean');
}
function isOpen(door) {
  const value = door.state['property.bDoorOpen'];
  return value === true || value === 'True';
}
export function passageCandidate(o, id) {
  return doors(o).some(d => d.id === id && isOpen(d) && d.state.passage_walkable)
    && o.available_actions.some(a => a.action === 'move_to' && a.target_id === id);
}

function blockedOwnLevers(o,roles) {
  const reserved=new Set(roles?.steps?.filter(s=>s.actor==='player').map(s=>s.target_id));
  return o.known_objects.filter(({visibility,state,id})=>visibility==='visible' && state?.kind==='lever' &&
    state.interaction_actor==='ai' && state.device_active===false && state.approach_route==='blocked' && !reserved.has(id)).map(x=>x.id);
}

export function liftOfferAvailable(observation, offer) {
  return cooperationOpportunity(observation)?.lifts.some(a=>a.target_id===offer.target_id && a.action===offer.action &&
    a.ride?.destination===offer.ride?.destination && a.ride?.party===offer.ride?.party) ?? false;
}

// Player ownership is a possible request for help, never proof of the player's route.
export function cooperationOpportunity(o, exchange = null) {
  const ai = [], player = [], blocked = [], lifts = [];
  const interactable = new Set(o.available_actions.filter(a => a.action === 'interact').map(a => a.target_id));
  for (const object of o.known_objects) {
    const state = object.state;
    if (object.visibility === 'visible' && state?.kind === 'platform' && state.movement_goal === 'stand_on_platform' &&
        state.approach_route === 'walkable') {
      for (const a of o.available_actions.filter(a => a.target_id === object.id)) {
        if (a.action === 'move_to' && state.ai_aboard === false)
          lifts.push({action:'move_to',target_id:object.id});
        if (a.action === 'ride_lift' && state.lift_route && a.arguments?.party === 'together' &&
            ['upper','lower'].includes(a.arguments.destination))
          lifts.push({action:'ride_lift',target_id:object.id,ride:{destination:a.arguments.destination,party:'together'}});
      }
    }
    if (object.visibility !== 'visible' || state?.kind !== 'lever' || state.device_active !== false) continue;
    if (state.interaction_actor === 'player') player.push(object.id);
    if (['ai','both','either'].includes(state.interaction_actor)) {
      if (interactable.has(object.id)) ai.push(object.id);
      else if (state.approach_route === 'blocked') blocked.push(object.id);
    }
  }
  const experiments = explorationOptions(o);
  if (!ai.length && !player.length && !blocked.length && !lifts.length && !exchange && !experiments.length) return null;
  ai.sort(); player.sort(); blocked.sort();
  lifts.sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)));
  return {ai, player, blocked, lifts, experiments, key:JSON.stringify([scopeOf(o), ai, player, blocked,lifts,exchange?.commitments.map(p=>p.id),experiments])};
}

// Closed -> open is a witnessed game event. First sight, remembered doors
// and re-entering a room only establish a baseline.
export class Test1016Passage {
  constructor(dialogue) {
    this.dialogue = dialogue;
    this.gates = new Map();
    this.blockedLevers=new Set();
    this.openedWork=new Set();
    this.mentioned = dialogue.coordinator.cooperation.mentionedOpportunities ??= new Set();
    this.introduced=dialogue.coordinator.cooperation.introducedRooms??=new Set();
    this.timer = setInterval(() => this.poll(), 650);
    this.timer.unref();
    void this.poll();
  }
  interrupt() { this.pending = null; this.exitGoal=null; this.experiment = null; this.continuation=null; this.openedWork.clear(); this.decision?.abort(); }
  exitPlan(o){
    return this.exitGoal && jointExitPlan(o,this.exitGoal.id,this.dialogue.coordinator.cooperation.agentMemory?.export('',[]).witnessed_patterns??[]);
  }
  timing(o,id){
    return timingReason(o,id,this.dialogue.coordinator.cooperation.agentMemory?.export('',[]).witnessed_patterns??[],
      performance.now()<(this.exchangeUntil??0));
  }
  beginExperiment(option, observation) {
    this.experiment = new JointExploration(option, observation, performance.now());
    this.experiment.revocation = this.dialogue.coordinator.cooperation.revocation;
    this.dialogue.diagnose('exploration.proposed',option);
  }
  holdForSpeech(generation) {
    this.decision?.abort();
    if(this.continuation)this.continuation.held=true;
    // The player can correct the plan or stop travel on any new turn.
    if (this.experiment) this.experiment.held = true;
    if (!this.pending) return;
    this.pending = {...this.pending, generation, waitingForMeaning:true};
  }
  resumeAfterInformation() {
    if (this.experiment) this.experiment.held = false;
    this.resumePendingCrossing();
  }
  resumePendingCrossing() {
    if(this.continuation)this.continuation.held=false;
    if (this.pending?.waitingForMeaning && this.pending.generation === this.dialogue.generation) {
      this.pending.waitingForMeaning=false;
      this.pending.expires=performance.now()+18000;
    }
  }
  close() { this.closed = true; clearInterval(this.timer); this.interrupt(); this.abort?.abort(); }
  async planNextStep(observation,signal,spokenPlan) {
    const coop=this.dialogue.coordinator.cooperation;
    if(this.closed || signal.aborted || this.pending || this.experiment || (this.decision && !this.decision.signal.aborted) ||
       !observation.execution_idle || !coop.canStartPassage() || this.scope!==scopeOf(observation)) return false;
    const options=independentOptions(observation,coop.memory.roles);
    const opportunity=cooperationOpportunity(observation,coop.exchangeContext?.(observation));
    if(!options.length && !opportunity)return false;
    return this.decideOwnTurn(observation,options,null,opportunity,signal,spokenPlan);
  }
  async proposeExit(o,goal,plan,opportunity) {
    const d=this.dialogue,c=d.coordinator,generation=d.generation;
    const controller=this.decision=new AbortController();
    const current=()=>!controller.signal.aborted && !this.closed && this.exitGoal===goal && generation===d.generation &&
      !d.inputs.size && !c.cooperation.mapTravelPaused && this.exitPlan(this.stageObservation)?.player_switch===plan.player_switch;
    try{
      const context=c.cooperation.input('world',o,[],[]);
      const choice=await c.bounded('model',signal=>c.actionModel.chooseIndependentAction({options:[],joint_exit:plan,
        scene:context.observation,dialogue:context.dialogue.slice(-8),experience:context.agentic_memory?.witnessed_patterns},
      {signal,current}),c.config.cooperativeModelTimeoutMs??c.config.modelTimeoutMs,controller.signal);
      const fresh=await c.cooperation.observe(controller.signal);
      if(choice!=='exit_sequence' || !current() || d.output || !c.cooperation.canStartPassage() ||
          this.exitPlan(fresh)?.player_switch!==plan.player_switch)return;
      goal.announced=Boolean(await d.converse('initiative',{...opportunity,joint_exit:plan},current,()=>{goal.offered=true;},true));
    }catch(error){if(current())d.diagnose('passage.plan_failed',{code:error.code??error.message});}
    finally{
      goal.speaking=false;goal.retryAt=performance.now()+8000;
      if(this.decision===controller)this.decision=null;
    }
  }
  async decideOwnTurn(o,options,key,opportunity,questionSignal,spokenPlan) {
    const d=this.dialogue,c=d.coordinator,coop=c.cooperation;
    const generation=d.generation,revocation=coop.revocation,scope=scopeOf(o);
    const controller=this.decision=new AbortController();
    const current=()=>!controller.signal.aborted && !this.closed && !this.pending &&
      !d.inputs.size && d.generation===generation && coop.revocation===revocation && !coop.mapTravelPaused &&
      !coop.voiceContinuation && coop.objective?.state!=='available' && this.scope===scope;
    try {
      const context=coop.input('world',o,[],[]);
      const blocked=blockedOwnLevers(o,coop.memory.roles);
      const bases=options.map(step=>actionReasons(o,step,context.agentic_memory?.witnessed_patterns,this.openedWork.has(step.target_id)));
      const input={options,option_reasons:bases,scene:context.observation,roles:context.ledger.roles,conversation:context.conversation_context,dialogue:context.dialogue.slice(-8),
        previous:context.recent_results,experience:context.agentic_memory?.witnessed_patterns,blocked_own_targets:blocked,
        witnessed:context.witnessed_episodes,cooperation:opportunity,newly_available_work:options.filter(a=>this.openedWork.has(a.target_id)),
        ...(spokenPlan?{spoken_plan:spokenPlan}:{})};
      const decisionSignal=questionSignal?AbortSignal.any([controller.signal,questionSignal]):controller.signal;
      const decision=await c.bounded('model',signal=>c.actionModel.chooseIndependentAction(input,{signal,current}),
        Math.min(c.config.modelTimeoutMs,c.config.cooperativeModelTimeoutMs??30000),decisionSignal);
      let choice=decision?.choice??decision;
      if (decisionSignal.aborted || !current() || this.experiment || choice==null)return;
      const fresh=await coop.observe(decisionSignal);
      const step=Object.hasOwn(options,choice)?options[choice]:null;
      const freshOptions=independentOptions(fresh,coop.memory.roles);
      const freshOpportunity=cooperationOpportunity(fresh,coop.exchangeContext?.(fresh));
      const usable=step?independentWorldState(fresh)===independentWorldState(o) &&
        freshOptions.some(a=>a.action===step.action && a.target_id===step.target_id):
        choice==='coordinate'?Boolean(freshOpportunity):true;
      if (decisionSignal.aborted || !current() || scopeOf(fresh)!==scope || !coop.canStartPassage() || !fresh.execution_idle || !usable){
        d.diagnose('cooperation.independent_withdrawn',{choice,scope,available:usable,idle:fresh.execution_idle,
          same_scope:scopeOf(fresh)===scope,interrupted:decisionSignal.aborted,can_start:coop.canStartPassage()});
        if(key)this.mentioned.delete(key);
        return;
      }
      const timing=step?.action==='interact' && this.timing(fresh,step.target_id);
      if(timing)choice='coordinate';
      let handled=false;
      if(choice==='coordinate' && freshOpportunity) {
        const coupled=timing?step.target_id:freshOpportunity.ai.find(id=>this.timing(fresh,id));
        if((!spokenPlan || coupled) && d.output){this.mentioned.delete(key);this.coordinateAfterSpeech=true;this.nextInitiativeAt=0;return;}
        const scene=coupled?{...freshOpportunity,timing:{id:coupled,reason:this.timing(fresh,coupled)}}:freshOpportunity;
        handled=spokenPlan && !coupled?true:await d.converse('initiative',scene,()=>current() && coop.canStartPassage(),undefined,true);
      } else if (/^(0|[1-9]\d*)$/.test(choice) && Object.hasOwn(options,choice)) {
        this.decision=null;
        const partner=decision.after_player;
        const freshPartner=partner && cooperationOpportunity(fresh)?.player.includes(partner) ? partner : null;
        handled=coop.startObservedAction(fresh,step.target_id,'independent_action','동료가 공동 목표에 맞게 고른 다음 행동',step.action,freshPartner,null,bases[choice][decision.reason_index??0]);
        const target=decision.when_reachable;
        if(handled && step.action==='interact' && !partner && blocked.includes(target) &&
            blockedOwnLevers(fresh,coop.memory.roles).includes(target) && c.task?.task_id)
          this.continuation={target,source:step.target_id,task:c.task.task_id,revocation};
        this.nextInitiativeAt=performance.now()+2200;
      }
      if(choice!=='coordinate' || handled)for(const option of options)this.openedWork.delete(option.target_id);
      else if(key){this.mentioned.delete(key);this.routeRetryAt=performance.now()+2200;}
      c.diagnose('cooperation.independent_choice',{choice,option:options[choice]??null,scope,source:questionSignal?'question':'idle'});
      return handled;
    } catch(error) {
      if(!controller.signal.aborted && !this.closed){
        for(const option of options)this.openedWork.delete(option.target_id);
        d.diagnose('cooperation.independent_failed',{code:error.code??error.message});
      }
      if(!this.closed && error.code!=='model_invalid_response_schema')this.mentioned.delete(key);
    } finally {
      if(controller.signal.aborted && !this.closed)this.mentioned.delete(key);
      if(this.decision===controller)this.decision=null;
    }
  }
  async poll() {
    if (this.closed || this.polling) return;
    this.polling = true;
    const d = this.dialogue, c = d.coordinator;
    const generationAtRead = d.generation;
    const abort = new AbortController();
    this.abort = abort;
    try {
      const o = c.cooperation.observe ? await c.cooperation.observe(abort.signal) : await c.observe(abort.signal);
      if (this.closed || d.generation !== generationAtRead) return;
      c.cooperation.observeLeverRoutes?.(o);
      const previousObservation=this.stageObservation;
      this.stageObservation=o;
      const scope = scopeOf(o);
      if (scope !== this.scope) {
        this.blockedLevers.clear();
        const prior=previousObservation?.agent_context, now=o.agent_context;
        const shared=previousObservation?.map_instance_id===o.map_instance_id &&
          prior?.observation_session===now?.observation_session && prior?.respawn_epoch===now?.respawn_epoch
          ? doors(o).filter(door=>prior?.active_scope_ids?.includes(door.state.last_seen_scope) &&
              now?.active_scope_ids?.includes(door.state.last_seen_scope)) : [];
        const gates=new Map(shared.filter(door=>this.gates.has(door.id)).map(door=>[door.id,this.gates.get(door.id)]));
        const pending=this.pending,goal=this.exitGoal;
        const exchanged=now?.respawn_epoch>0 && now.respawn_epoch===now.position_exchange_epoch &&
          prior?.respawn_epoch+1===now.respawn_epoch && previousObservation.map_instance_id===o.map_instance_id &&
          prior.observation_session===now.observation_session;
        this.interrupt(); this.scope = scope; this.gates=gates;
        this.exchangeUntil=exchanged?performance.now()+20000:0;
        if(goal && (shared.some(x=>x.id===goal.id) || exchanged && doors(o).some(x=>x.id===goal.id && isOpen(x))))this.exitGoal=goal;
        if(pending && gates.has(pending.id))this.pending={...pending,scope,routeObserved:false};
        this.reactions=new MechanismReactions();
        this.nextInitiativeAt=0;
      }
      const autonomous=typeof c.actionModel?.chooseIndependentAction==='function';
      const options=autonomous?independentOptions(o,c.cooperation.memory.roles):[];
      const reachable=new Set(options.filter(a=>a.action==='interact').map(a=>a.target_id));
      const arrived=c.operation;
      if(arrived?.status==='completed' && arrived.action?.action==='move_to' && arrived.result?.confirmed &&
          arrived.result.arrived && arrived.task_id===c.task?.task_id && c.task?.source?.startsWith('voice') &&
          arrived.operation_id!==this.lastDirectedArrival){
        this.lastDirectedArrival=arrived.operation_id;
        for(const id of reachable)this.openedWork.add(id);
      }
      for(const id of this.openedWork)if(!reachable.has(id))this.openedWork.delete(id);
      for(const id of this.blockedLevers)if(reachable.has(id))this.openedWork.add(id);
      this.blockedLevers=new Set(autonomous?blockedOwnLevers(o,c.cooperation.memory.roles):[]);
      this.reactions.sample(o.known_objects,performance.now(),Boolean(d.output || d.inputs.size || c.cooperation.busy || c.cooperation.users?.length));
      const next = new Map();
      for (const door of doors(o)) {
        const open = isOpen(door);
        next.set(door.id, open);
        if (open && this.gates.get(door.id) === false && !c.cooperation.mapTravelPaused){
          this.pending = { id: door.id, scope, generation: d.generation, waitingForMeaning:d.inputs.size>0, expires: performance.now()+18000 };
          this.exitGoal={id:door.id};
        }
      }
      this.gates = next;
      if(this.exitGoal && (!next.get(this.exitGoal.id) || c.cooperation.mapTravelPaused))this.exitGoal=null;
      if(this.exitGoal && !this.pending && passageCandidate(o,this.exitGoal.id) && !d.inputs.size)
        this.pending={id:this.exitGoal.id,scope,generation:d.generation,expires:performance.now()+18000};
      if(d.resumeRespawnQuestion?.(o))return;
      const exchange=c.cooperation.exchangeNotice;
      if(exchange && exchange.scope===scope && performance.now()-exchange.at<6500 && !d.inputs.size && !d.output){
        c.cooperation.exchangeNotice=null;
        void d.deliver('exchange/'+scope,()=>({text:'어, 우리 자리 바뀌었어!'}),
          ()=>!this.closed && this.scope===scope);
        return;
      }
      const event = this.pending;
      const exit=this.exitPlan(o);
      if(exit && this.exitGoal.announced && !event)return;
      if(exit && !this.exitGoal.announced && !this.exitGoal.speaking && !d.output && !d.inputs.size &&
          !this.decision && c.cooperation.canStartPassage() && performance.now()>=(this.exitGoal.retryAt??0)){
        const goal=this.exitGoal, opportunity=cooperationOpportunity(o,c.cooperation.exchangeContext?.(o));
        if(opportunity && autonomous){
          goal.speaking=true;
          void this.proposeExit(o,goal,exit,opportunity);
          return;
        }
      }
      if (event || c.cooperation.mapTravelPaused ||
          (this.experiment && this.experiment.revocation !== c.cooperation.revocation)) this.experiment = null;
      if (this.experiment) {
        const trial = this.experiment;
        const result = trial.sample(o,performance.now());
        if (result === 'expired') this.experiment = null;
        else if (!trial.held && !d.inputs.size && !d.output && o.execution_idle &&
                 !c.cooperation.voiceContinuation && !c.cooperation.memory?.roles &&
                 c.cooperation.canStartPassage() && result !== 'waiting') {
          this.experiment = null;
          const moved = result === 'walkable' && c.cooperation.startExplorationMove(o,trial);
          if (moved || result === 'blocked') {
            d.diagnose('exploration.result',{event:trial.event,source:trial.source,destination:trial.destination,result,moved});
            void d.deliver('exploration/'+trial.event,()=>({text:moved?'어, 길 열렸어! 건너갈게.':'내 쪽은 아직 길이 막혀 있어. 네 쪽은 어때?'}),
              ()=>!this.closed && this.scope===trial.scope);
          }
        }
        return;
      }
      {
        const rooms=o.agent_context?.active_scope_ids??[];
        const boundary=JSON.stringify([o.map_instance_id,o.agent_context?.observation_session,[...rooms].sort()]);
        if(boundary!==this.introBoundary){
          this.introBoundary=boundary;
          const added=rooms.filter(id=>!previousObservation?.agent_context?.active_scope_ids?.includes(id));
          this.entryRoom=previousObservation && added.length===1?added[0]:null;
        }
        const intro=stageIntroduction(o,this.introduced,this.entryRoom);
        if(intro)this.entryRoom=intro.room;
        if(intro && !this.reactions.pending.size && (this.introRetryKey!==intro.key || performance.now()>=this.introRetryAt) && !this.decision && !d.output && !d.inputs.size && !c.cooperation.busy && !c.cooperation.openQuestion &&
           !c.cooperation.mapTravelPaused && this.introAttempt!==intro.key){
          this.introAttempt=intro.key;
          const generation=d.generation;
          void d.deliver('stage/'+intro.key,()=>({text:intro.text}),()=>!this.closed &&
            this.stageObservation.map_instance_id===o.map_instance_id &&
            this.stageObservation.agent_context?.observation_session===o.agent_context?.observation_session &&
            this.stageObservation.agent_context?.active_scope_ids?.includes(intro.room) &&
            !c.cooperation.mapTravelPaused,()=>{
              d.diagnose('stage.audio_started',{room:intro.room});
            }).then(played=>{
              if(played){
                this.introduced.add(intro.key);
                d.diagnose('stage.introduced',{room:intro.room,text:intro.text});
              }else if(this.introAttempt===intro.key){
                this.introAttempt=null;
                this.introRetryKey=intro.key;
                this.introRetryAt=performance.now()+(generation===d.generation?10000:3000);
                if(d.lastKey==='stage/'+intro.key)d.lastKey=null;
              }
            });
          if(!event)return;
        }
      }
      if(!event){
        const speechAllowsWork=!d.output || d.planSpeech===d.output || d.readOnlyOutput===d.output || d.lastKey?.startsWith('fact/') || d.lastKey?.startsWith('mechanism/') ||
          (d.lastKey?.startsWith('moving/') && c.operation?.status==='completed') ||
          (d.lastKey==='conversation/reply' && (!d.unanswered || d.unanswered.informationOnly));
        const ready=o.execution_idle && !d.inputs.size && !c.cooperation.voiceContinuation &&
          c.cooperation.objective?.state!=='available' && c.cooperation.canStartPassage();
        const follow=this.continuation;
        if(follow && !follow.held && ready && speechAllowsWork){
          const op=c.operation;
          if(c.task?.task_id!==follow.task || c.cooperation.revocation!==follow.revocation ||
              op?.task_id!==follow.task || op.status!=='completed' || !op.result?.confirmed || !op.result.interaction_applied ||
              op.action?.target_id!==follow.source || !o.known_objects.some(x=>x.id===follow.target &&
                x.visibility==='visible' && x.state?.interaction_actor==='ai' && x.state.device_active===false) ||
              o.known_objects.some(x=>x.visibility==='visible' && x.state?.player_aboard===true))this.continuation=null;
          else if(this.openedWork.has(follow.target) && reachable.has(follow.target) && !this.timing(o,follow.target)){
            this.continuation=null;
            if(c.cooperation.startObservedAction(o,follow.target,'independent_action','길이 열린 뒤 이어서 맡은 레버 조작','interact',null,follow.source,
                actionReasons(o,{target_id:follow.target},[],true)[0])){
              d.diagnose('cooperation.route_continued',{source:follow.source,target:follow.target});
              return;
            }
          }
        }
        if(!d.output)this.coordinateAfterSpeech=false;
        const urgent=this.openedWork.size>0 && performance.now()>=(this.routeRetryAt??0) && !this.coordinateAfterSpeech && speechAllowsWork && ready && !this.decision;
        if (performance.now()>=(this.reactionRetryAt??0) && !d.inputs.size && !d.output && !c.cooperation.busy && !c.cooperation.users?.length &&
            !c.cooperation.openQuestion && !c.cooperation.voiceContinuation) {
          const reaction=this.reactions.take(performance.now());
          if(reaction) {
            const key='mechanism/'+scope+'/'+o.observation_revision+'/'+reaction.text;
            void d.deliver(key,()=>({text:reaction.text}),
              ()=>!this.closed && scope===this.scope && reaction.valid()).then(played=>{
                if(played)reaction.heard();
                else if(!this.closed && scope===this.scope && reaction.valid()){
                  this.reactionRetryAt=performance.now()+1500;
                  reaction.retry();
                }
              });
            if(!urgent)return;
          }
        }
        const opportunity = cooperationOpportunity(o,c.cooperation.exchangeContext?.(o));
        this.opportunityKey = opportunity?.key;
        const lastUser=autonomous && c.memory?.utterances.findLast(u=>u.speaker==='user')?.utterance_id;
        const key=autonomous?JSON.stringify([independentSceneKey(o,options),opportunity?.key,lastUser,this.lastDirectedArrival]):opportunity?.key;
        if (key !== this.sceneKey) {
          this.sceneKey = key;
          this.changedAt = performance.now();
        }
        const available = () => !this.closed && !this.pending && !d.inputs.size &&
          !c.cooperation.voiceContinuation && (autonomous || !c.cooperation.memory?.roles) &&
          c.cooperation.objective?.state !== 'available' && c.cooperation.canStartPassage();
        if ((opportunity || options.length) && !this.decision && o.execution_idle && available() &&
            (urgent || (!d.output || (options.length && d.readOnlyOutput===d.output && !this.coordinateAfterSpeech)) &&
              performance.now() - this.changedAt > 2200 && performance.now() >= (this.nextInitiativeAt ?? 0)) &&
            !this.mentioned.has(key)) {
          this.mentioned.add(key);
          if (this.mentioned.size > 128) this.mentioned.delete(this.mentioned.values().next().value);
          this.nextInitiativeAt = performance.now() + 15000;
          if(autonomous) { void this.decideOwnTurn(o,options,key,opportunity);return; }
          // Keep sampling while the model speaks. A door opening takes priority.
          const generation = d.generation;
          let began = false;
          const current = () => available() && this.opportunityKey === opportunity.key;
          void Promise.resolve(d.converse('initiative', opportunity, current, () => { began = true; }))
            .then(played => {
              // Yield to the microphone. An unheard, interrupted turn can be reconsidered.
              if (!played && !began && generation !== d.generation) this.mentioned.delete(opportunity.key);
            });
        }
        return;
      }
      // Time spent resolving a concurrent request must not consume a witnessed opening.
      if (d.inputs.size || c.cooperation.busy || c.cooperation.users?.length || c.cooperation.provisional)
        event.expires=performance.now()+18000;
      if (!next.get(event.id) || event.generation !== d.generation || performance.now() > event.expires || c.cooperation.mapTravelPaused) {
        d.diagnose('passage.withdrawn',{door:event.id,open:next.get(event.id),paused:c.cooperation.mapTravelPaused,
          generation_changed:event.generation!==d.generation,expired:performance.now()>event.expires});
        this.pending=null; return;
      }
      if (event.waitingForMeaning || d.inputs.size || !c.cooperation.canStartPassage() || !passageCandidate(o,event.id)) return;
      // The second observation authorizes travel even if speech is busy or stalled.
      if (event.routeObserved) {
        if (c.cooperation.startPassage(o,event.id)) {
          event.started=true;
          this.exitGoal=null;
          this.lastPassage = {door:event.id, map:o.map_instance_id, epoch:o.agent_context?.respawn_epoch};
          this.pending = null;
        }
        return;
      }
      event.routeObserved = true;
      if (d.output) return;
      const current = () => !this.closed && (this.pending === event || event.started) && this.scope === event.scope &&
        this.gates.get(event.id) && d.generation === event.generation && !c.cooperation.mapTravelPaused;
      const previous = this.lastPassage;
      const anotherDoor = previous && previous.door !== event.id && previous.map === o.map_instance_id &&
        previous.epoch === o.agent_context?.respawn_epoch;
      const invitation = this.exitGoal?.offered ? '이제 여기서 출구까지 갈 수 있어. 내가 먼저 건널게.' :
        anotherDoor ? '여기도 열렸어. 같이 넘어가자!' : '문 열렸네. 다음 구역으로 가자!';
      void d.deliver('door/'+event.id+'/'+o.observation_revision, () => ({text:invitation}), current);
    } catch (error) {
      if (!this.closed && this.lastError !== (error.code ?? error.message)) {
        this.lastError = error.code ?? error.message;
        d.diagnose('passage.observation_failed',{code:this.lastError});
      }
    } finally { this.polling = false; }
  }
}
