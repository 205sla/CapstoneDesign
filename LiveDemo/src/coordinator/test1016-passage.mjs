import { scopeOf } from './cooperative-memory.mjs';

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

// Player ownership is a possible request for help, never proof of the player's route.
export function cooperationOpportunity(o) {
  const ai = [], player = [], blocked = [];
  const interactable = new Set(o.available_actions.filter(a => a.action === 'interact').map(a => a.target_id));
  for (const object of o.known_objects) {
    const state = object.state;
    if (object.visibility !== 'visible' || state?.kind !== 'lever' || state.device_active !== false) continue;
    if (state.interaction_actor === 'player') player.push(object.id);
    if (['ai','both','either'].includes(state.interaction_actor)) {
      if (interactable.has(object.id)) ai.push(object.id);
      else if (state.approach_route === 'blocked') blocked.push(object.id);
    }
  }
  if (!ai.length && !player.length && !blocked.length) return null;
  ai.sort(); player.sort(); blocked.sort();
  return {ai, player, blocked, key:JSON.stringify([scopeOf(o), ai, player, blocked])};
}

// Closed -> open is a witnessed game event. First sight, remembered doors
// and re-entering a room only establish a baseline.
export class Test1016Passage {
  constructor(dialogue) {
    this.dialogue = dialogue;
    this.gates = new Map();
    this.mentioned = dialogue.coordinator.cooperation.mentionedOpportunities ??= new Set();
    this.timer = setInterval(() => this.poll(), 650);
    this.timer.unref();
    void this.poll();
  }
  interrupt() { this.pending = null; }
  holdForSpeech(generation) {
    if (!this.pending) return;
    this.pending = {...this.pending, generation, waitingForMeaning:true, speaking:false};
  }
  resumeAfterInformation() {
    if (this.pending?.waitingForMeaning && this.pending.generation === this.dialogue.generation) {
      this.pending.waitingForMeaning=false;
      this.pending.expires=performance.now()+18000;
    }
  }
  close() { this.closed = true; clearInterval(this.timer); this.interrupt(); this.abort?.abort(); }
  async poll() {
    if (this.closed || this.polling) return;
    this.polling = true;
    const d = this.dialogue, c = d.coordinator;
    const abort = new AbortController();
    this.abort = abort;
    try {
      const o = await c.observe(abort.signal);
      c.cooperation.agentMemory?.observe(o);
      if (this.closed) return;
      c.cooperation.observeLeverRoutes?.(o);
      const scope = scopeOf(o);
      if (scope !== this.scope) { this.gates.clear(); this.interrupt(); this.scope = scope; }
      const next = new Map();
      for (const door of doors(o)) {
        const open = isOpen(door);
        next.set(door.id, open);
        if (open && this.gates.get(door.id) === false && !c.cooperation.mapTravelPaused)
          this.pending = { id: door.id, scope, generation: d.generation, waitingForMeaning:d.inputs.size>0, expires: performance.now()+18000 };
      }
      this.gates = next;
      const event = this.pending;
      if (!event) {
        const opportunity = cooperationOpportunity(o);
        if (opportunity?.key !== this.opportunityKey) {
          this.opportunityKey = opportunity?.key;
          this.changedAt = performance.now();
        }
        const available = () => !this.closed && !this.pending && !d.inputs.size &&
          !c.cooperation.voiceContinuation && !c.cooperation.memory?.roles &&
          c.cooperation.objective?.state !== 'available' && c.cooperation.canStartPassage();
        if (opportunity && !d.output && o.execution_idle && available() &&
            performance.now() - this.changedAt > 2200 && performance.now() >= (this.nextInitiativeAt ?? 0) &&
            !this.mentioned.has(opportunity.key)) {
          this.mentioned.add(opportunity.key);
          if (this.mentioned.size > 128) this.mentioned.delete(this.mentioned.values().next().value);
          this.nextInitiativeAt = performance.now() + 15000;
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
      const hearingTurn = event.waitingForMeaning && (d.inputs.size || c.cooperation.busy || c.cooperation.users?.length);
      if (!next.get(event.id) || event.generation !== d.generation || (!hearingTurn && performance.now() > event.expires) || c.cooperation.mapTravelPaused) { this.interrupt(); return; }
      if (event.waitingForMeaning || d.inputs.size || d.output || !c.cooperation.canStartPassage() || !passageCandidate(o,event.id)) return;
      if (event.announced) {
        if (c.cooperation.startPassage(o,event.id)) {
          this.lastPassage = {door:event.id, map:o.map_instance_id, epoch:o.agent_context?.respawn_epoch};
          this.pending = null;
        }
        return;
      }
      if (event.speaking) return;
      event.speaking = true;
      const current = () => !this.closed && this.pending === event && d.generation === event.generation && !c.cooperation.mapTravelPaused;
      // Sampling continues during synthesis. A closing door or a new player
      // turn invalidates the utterance and its pending crossing together.
      const previous = this.lastPassage;
      const anotherDoor = previous && previous.door !== event.id && previous.map === o.map_instance_id &&
        previous.epoch === o.agent_context?.respawn_epoch;
      const invitation = anotherDoor ? '여기도 열렸어. 같이 넘어가자!' : '문 열렸네. 다음 구역으로 가자!';
      void d.deliver('door/'+event.id+'/'+o.observation_revision, () => ({text:invitation}), current)
        .then(played => {
          if (!current()) return;
          if (played) event.announced = true;
          else this.interrupt();
        });
    } catch (error) {
      if (!this.closed && this.lastError !== (error.code ?? error.message)) {
        this.lastError = error.code ?? error.message;
        d.diagnose('passage.observation_failed',{code:this.lastError});
      }
    } finally { this.polling = false; }
  }
}
