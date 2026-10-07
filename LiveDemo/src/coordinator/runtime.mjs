import { randomUUID } from 'node:crypto';
import { Coordinator } from './coordinator.mjs';
import { coordinatorConfig } from './config.mjs';
import { GameDialogueAdapter } from './dialogue-adapter.mjs';
import { MockWorld, MockActionModel } from './mock.mjs';
import { HttpActionModel, UnrealGameTransport } from './adapters.mjs';
import { fail } from './contracts.mjs';
import { InitialSceneBridgeProvider, InitialSceneFileProvider } from './initial-scene.mjs';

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
    const actionModel = this.injectedModel ?? (this.config.modelUrl ? new HttpActionModel({ url: this.config.modelUrl, maxBytes: this.config.maxInputBytes }) :
      this.config.mode === 'mock' ? new MockActionModel() : { decide: async () => fail('action_model_not_configured') });
    this.coordinator = new Coordinator({ context: { session_id: randomUUID(), ...worldContext }, observationProvider,
      actionModel, actionExecutor, config: this.config,
      initialSceneProvider: this.config.initialScene ? new InitialSceneFileProvider(this.config.initialScene) :
        this.bridgeInitialScene ? new InitialSceneBridgeProvider(this.bridgeInitialScene) : null });
    this.coordinator.on('update', this.onChange);
    this.onChange();
  }
  attachUnreal(socket, hello) {
    if (this.config.mode !== 'unreal') return;
    const game = hello.game;
    if (!game || game.schema_version !== 1 || !['map_instance_id', 'observer_id'].every((key) => typeof game[key] === 'string' && /^[A-Za-z0-9_.:-]{1,100}$/.test(game[key]))) return;
    const bridgeScene = ('initial_scene' in game || 'initial_scene_puzzle_ids' in game) ?
      { snapshot: game.initial_scene, puzzleIds: game.initial_scene_puzzle_ids, mapInstanceId: game.map_instance_id } : null;
    if (bridgeScene) new InitialSceneBridgeProvider(bridgeScene);
    this.dialogue?.dispose(); this.transport?.close();
    this.bridgeInitialScene = bridgeScene ? structuredClone(bridgeScene) : null;
    this.transport = new UnrealGameTransport(socket, { timeoutMs: this.config.observationTimeoutMs });
    this.start({ map_instance_id: game.map_instance_id, observer_id: game.observer_id }, this.transport.observationProvider, this.transport.actionExecutor);
  }
  snapshot() {
    return { mode: this.config.mode, evidence: this.config.mode === 'mock' ? 'mock_world' : 'unreal_adapter',
      model: this.injectedModel ? 'injected' : this.config.modelUrl ? 'contract_http' : this.config.mode === 'mock' ? 'mock' : 'unconfigured',
      state: this.coordinator?.snapshot() ?? null, dialogue: this.dialogue?.snapshot() ?? null };
  }
  requireCoordinator() {
    if (this.config.mode === 'off') fail('coordinator_disabled');
    if (!this.coordinator || this.coordinator.closed) fail('game_not_connected');
    return this.coordinator;
  }
  createDialogue({ send, onChange }) {
    if (this.config.mode === 'off') return null;
    this.dialogue?.dispose();
    if (!this.coordinator || this.coordinator.closed) {
      if (!this.observationProvider) fail('game_not_connected');
      this.start(this.worldContext, this.observationProvider, this.actionExecutor);
    }
    const coordinator = this.requireCoordinator();
    const adapter = new GameDialogueAdapter({ coordinator, send, config: this.config,
      onChange: () => { onChange?.(); this.onChange(); },
      onDispose: () => { coordinator.close(); if (this.dialogue === adapter) this.dialogue = null; this.onChange(); } });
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
