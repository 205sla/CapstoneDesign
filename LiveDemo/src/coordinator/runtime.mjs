import { randomUUID } from 'node:crypto';
import { Coordinator } from './coordinator.mjs';
import { coordinatorConfig } from './config.mjs';
import { GameDialogueAdapter } from './dialogue-adapter.mjs';
import { MockWorld, MockActionModel } from './mock.mjs';
import { HttpActionModel, UnrealGameTransport } from './adapters.mjs';
import { fail } from './contracts.mjs';
import { InitialSceneBridgeProvider, InitialSceneFileProvider } from './initial-scene.mjs';
import { ChatActionModel, discoveredChatModel } from './chat-action-model.mjs';

/** Composition root; session/model/world changes never change coordinator logic. */
export class CoordinatorRuntime {
  constructor({ env = {}, onChange = () => {}, actionModel = null } = {}) {
    this.config = coordinatorConfig(env); this.onChange = onChange; this.injectedModel = actionModel;
    if (this.config.mode === 'mock') this.startMock();
  }
  startMock() {
    this.world?.close(); this.world = new MockWorld();
    this.start({ map_instance_id: randomUUID(), observer_id: 'mock_companion' }, this.world, this.world);
  }
  start(worldContext, observationProvider, actionExecutor) {
    if (this.coordinator?.modelUnsettled) fail('previous_model_work_unresolved');
    this.coordinator?.close();
    this.observationProvider = observationProvider; this.actionExecutor = actionExecutor; this.worldContext = worldContext;
    const actionModel = this.injectedModel ?? (this.config.modelUrl ? this.config.modelProtocol === 'chat_completions' ?
      new ChatActionModel({ url: this.config.modelUrl, model: this.config.modelId, maxBytes: this.config.maxInputBytes, timeoutMs: this.config.modelTimeoutMs + 10000 }) :
      new HttpActionModel({ url: this.config.modelUrl, maxBytes: this.config.maxInputBytes }) : this.bridgeModel ??
      (this.config.mode === 'mock' ? new MockActionModel() : { decide: async () => fail('action_model_not_configured') }));
    this.modelKind = actionModel instanceof ChatActionModel ? 'chat_completions' : this.injectedModel ? 'injected' : this.config.modelUrl ? 'contract_http' : this.config.mode === 'mock' ? 'mock' : 'unconfigured';
    this.coordinator = new Coordinator({ context: { session_id: randomUUID(), ...worldContext }, observationProvider,
      actionModel, actionExecutor, config: this.config,
      initialSceneProvider: this.config.initialScene ? new InitialSceneFileProvider(this.config.initialScene) :
        this.bridgeInitialScene ? new InitialSceneBridgeProvider(this.bridgeInitialScene) : null });
    this.inputCommands = new Map(); this.lastGameCommand = null;
    this.coordinator.on('update', () => { this.publishGameStatus(); this.onChange(); });
    this.publishGameStatus();
    this.onChange();
  }
  attachUnreal(socket, hello) {
    if (this.config.mode !== 'unreal') return;
    const game = hello.game;
    if (!game || game.schema_version !== 1 || !['map_instance_id', 'observer_id'].every((key) => typeof game[key] === 'string' && /^[A-Za-z0-9_.:-]{1,100}$/.test(game[key]))) return;
    const bridgeScene = ('initial_scene' in game || 'initial_scene_puzzle_ids' in game) ?
      { snapshot: game.initial_scene, puzzleIds: game.initial_scene_puzzle_ids, mapInstanceId: game.map_instance_id } : null;
    if (bridgeScene) new InitialSceneBridgeProvider(bridgeScene);
    // A Live session owns its transcript/delegation IDs. End it explicitly when
    // the game changes instead of leaving its executor bound to the old world.
    this.dialogue?.invalidate('game_reconnected');
    if (this.coordinator?.modelUnsettled) fail('previous_model_work_unresolved');
    this.transport?.close();
    this.bridgeInitialScene = bridgeScene ? structuredClone(bridgeScene) : null;
    this.bridgeModel = !this.injectedModel && !this.config.modelUrl && this.config.modelProtocol !== 'contract' ?
      discoveredChatModel(game.action_model ? { ...game.action_model, model: this.config.modelId ?? game.action_model.model } : null) : null;
    if (this.bridgeModel) this.bridgeModel.timeoutMs = this.config.modelTimeoutMs + 10000;
    this.transport = new UnrealGameTransport(socket, { timeoutMs: this.config.observationTimeoutMs });
    this.start({ map_instance_id: game.map_instance_id, observer_id: game.observer_id }, this.transport.observationProvider, this.transport.actionExecutor);
    this.transport.on('input', (message) => this.gameInput(message));
  }
  publishGameStatus(error = null) {
    if (!this.transport || this.transport.socket.readyState !== 1 || !this.coordinator) return;
    const { context, task, closed, modelUnsettled } = this.coordinator;
    this.transport.send({ type: 'game.coordinator.status', ...context, closed,
      state: task?.state ?? 'ready', question: task?.question ?? null, phase: task?.phase ?? null,
      error: error ?? task?.error ?? null, model_unsettled: modelUnsettled,
      command_id: this.lastGameCommand ?? null, action: this.coordinator.operation?.action.action ?? null });
  }
  gameInput(message) {
    const c = this.coordinator;
    if (!c || message.session_id !== c.context.session_id || message.map_instance_id !== c.context.map_instance_id ||
        message.observer_id !== c.context.observer_id || message.schema_version !== 1) return;
    try {
      if (typeof message.command_id !== 'string' || !/^[A-Za-z0-9_.:-]{1,100}$/.test(message.command_id) ||
          !['submit', 'cancel'].includes(message.kind)) fail('invalid_game_input');
      const signature = JSON.stringify([message.kind, message.text]);
      if (this.inputCommands.has(message.command_id)) {
        if (this.inputCommands.get(message.command_id) !== signature) fail('command_id_conflict');
        this.publishGameStatus(); return;
      }
      if (this.inputCommands.size >= this.config.maxCommands) fail('session_command_capacity');
      this.inputCommands.set(message.command_id, signature); this.lastGameCommand = message.command_id;
      if (message.kind === 'cancel') this.cancel();
      else this.submit({ command_id: message.command_id, text: message.text });
      this.publishGameStatus();
    } catch (error) { this.publishGameStatus(error.code ?? 'game_input_failed'); }
  }
  snapshot() {
    return { mode: this.config.mode, evidence: this.config.mode === 'mock' ? 'mock_world' : 'unreal_adapter',
      model: this.modelKind ?? 'unconfigured',
      state: this.coordinator?.snapshot() ?? null, dialogue: this.dialogue?.snapshot() ?? null };
  }
  requireCoordinator() {
    if (this.config.mode === 'off') fail('coordinator_disabled');
    if (!this.coordinator || this.coordinator.closed) fail('game_not_connected');
    return this.coordinator;
  }
  createDialogue({ send, onChange, onInvalidated }) {
    if (this.config.mode === 'off') return null;
    this.dialogue?.dispose();
    if (!this.coordinator || this.coordinator.closed) {
      if (!this.observationProvider) fail('game_not_connected');
      this.start(this.worldContext, this.observationProvider, this.actionExecutor);
    }
    const coordinator = this.requireCoordinator();
    const adapter = new GameDialogueAdapter({ coordinator, send, onInvalidated, config: this.config,
      onChange: () => { onChange?.(); this.onChange(); },
      onDispose: () => {
        if (this.dialogue !== adapter) return;
        this.dialogue = null;
        // Stop current work but retain its ACK/model tracking and text input.
        // Only a game/runtime shutdown owns coordinator.close().
        if (!coordinator.closed && coordinator.task && !['completed', 'failed', 'cancelled'].includes(coordinator.task.state)) coordinator.cancel();
        this.publishGameStatus(); this.onChange();
      } });
    this.dialogue = adapter;
    return adapter;
  }
  confirm(body) { if (!this.dialogue) fail('voice_not_connected'); return this.dialogue.confirm(body); }
  submit(body) { return this.requireCoordinator().submit(body); }
  cancel() { return this.requireCoordinator().cancel(); }
  advance(phase) { if (this.config.mode !== 'mock') fail('mock_only'); return this.world.advance(phase); }
  restart() {
    if (this.dialogue && !this.dialogue.closed) fail('close_voice_before_restart');
    if (this.coordinator?.modelUnsettled) fail('previous_model_work_unresolved');
    if (this.coordinator?.operation && !['completed', 'failed', 'cancelled'].includes(this.coordinator.operation.status)) fail('cancel_and_confirm_before_restart');
    if (this.config.mode === 'mock') { this.coordinator?.close(); this.startMock(); }
    else if (this.observationProvider) this.start(this.worldContext, this.observationProvider, this.actionExecutor);
    else fail('game_not_connected');
    return this.snapshot();
  }
  close() { this.dialogue?.dispose(); this.coordinator?.close(); this.transport?.close(); this.world?.close(); }
}
