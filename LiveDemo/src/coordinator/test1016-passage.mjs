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

const colorWords = {red:'빨간',orange:'주황',yellow:'노란',green:'초록',blue:'파란',purple:'보라'};
export function roomClue(observation) {
  const levers = observation.known_objects.filter(o => o.visibility === 'visible' && o.state?.kind === 'lever' && o.state.approach_route);
  const usable = levers.filter(o => ['ai','either','both'].includes(o.state.interaction_actor) &&
    observation.available_actions.some(a => a.target_id === o.id && a.action === 'interact'));
  for (const here of usable) {
    if (here.state.device_active === true) continue;
    const color = colorWords[here.state.color], name = color ? color+' 레버' : '레버';
    const peers = levers.filter(o => o.state.color === here.state.color && o.state.last_seen_scope === here.state.last_seen_scope);
    if (usable.filter(o => peers.includes(o)).length !== 1) continue;
    const others = peers.filter(o => o.id !== here.id);
    if (others.some(o => o.state.interaction_actor === 'ai' && o.state.approach_route === 'blocked'))
      return name+'가 더 있네. 지금 내가 걸어갈 수 있는 건 하나야.';
    if (others.some(o => o.state.interaction_actor === 'player' && o.state.device_active === false))
      return name+'가 하나씩 있네. 하나는 네 거고 하나는 내 거야.';
  }
  return null;
}

// Closed -> open is a witnessed game event. First sight, remembered doors
// and re-entering a room only establish a baseline.
export class Test1016Passage {
  constructor(dialogue) {
    this.dialogue = dialogue;
    this.gates = new Map();
    this.mentioned = new Set();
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
      if (scope !== this.scope) { this.gates.clear(); this.interrupt(); this.scope = scope; this.enteredAt=performance.now(); }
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
        if (performance.now()-this.enteredAt>2200 && !d.inputs.size && !d.output &&
            o.execution_idle && c.cooperation.canStartPassage()) {
          const clue=roomClue(o);
          const clueKey=JSON.stringify([o.map_instance_id,o.agent_context?.respawn_epoch,clue]);
          if (clue && !this.mentioned.has(clueKey)) {
            this.mentioned.add(clueKey);
            await d.deliver('room/'+scope,()=>({text:clue}));
          }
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
