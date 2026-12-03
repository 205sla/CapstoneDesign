import { randomUUID } from 'node:crypto';
import { Coordinator } from './coordinator.mjs';
import { coordinatorConfig } from './config.mjs';
import { GameDialogueAdapter } from './dialogue-adapter.mjs';
import { MockWorld, MockActionModel } from './mock.mjs';
import { HttpActionModel, UnrealGameTransport } from './adapters.mjs';
import { fail } from './contracts.mjs';
import { InitialSceneBridgeProvider, InitialSceneFileProvider } from './initial-scene.mjs';
import { ChatActionModel, discoveredChatModel } from './chat-action-model.mjs';
import { diagnosticEmitter, diagnosticCode } from '../diagnostics.mjs';

import { ActionModelStatus } from './action-model-status.mjs';
import {OpenAIActionModel} from './openai-action-model.mjs';
import { Test1016Dialogue } from './test1016-dialogue.mjs';

/** Composition root; session/model/world changes never change coordinator logic. */
export class CoordinatorRuntime {
  constructor({ env = {}, onChange = () => {}, actionModel = null, diagnostics = null } = {}) {
    this.config = coordinatorConfig(env); this.onChange = onChange; this.injectedModel = actionModel;
    this.diagnostics = diagnostics;
    this.diagnose = diagnosticEmitter(diagnostics, () => ({ ...this.coordinator?.context }));
    this.modelStatus = new ActionModelStatus({ onChange: status => {
      this.diagnose('model.connection', status); this.onChange();
    } });
    this.modelStatusTarget = { kind: this.config.mode === 'off' ? 'off' :
      this.config.modelUrl && this.config.modelProtocol === 'chat_completions' ? 'chat_completions' : 'unconfigured',
      url: this.config.modelUrl, model: this.config.modelId };
    if (this.config.mode === 'mock') this.startMock();
  }
  startModelStatus() {
    this.modelStatusEnabled = true;
    this.modelStatus.configure(this.modelStatusTarget);
  }
  startMock() {
    this.world?.close(); this.world = new MockWorld();
    this.start({ map_instance_id: randomUUID(), observer_id: 'mock_companion' }, this.world, this.world);
  }
  start(worldContext, observationProvider, actionExecutor) {
    if (this.coordinator?.modelUnsettled) fail('previous_model_work_unresolved');
    this.coordinator?.close();
    this.observationProvider = observationProvider; this.actionExecutor = actionExecutor; this.worldContext = worldContext;
    const actionModel = this.injectedModel ?? (this.config.actionBackend==='openai'?new OpenAIActionModel({keyFile:this.config.actionApiKeyFile,
      model:this.config.modelId??'gpt-6.1-sol',reasoningEffort:this.config.modelReasoningEffort??'low',timeoutMs:this.config.modelTimeoutMs+10000,
      onDiagnostic:diagnosticEmitter(this.diagnostics)}):this.config.modelUrl ? this.config.modelProtocol === 'chat_completions' ?
      new ChatActionModel({ url: this.config.modelUrl, model: this.config.modelId, maxBytes: this.config.maxInputBytes, timeoutMs: this.config.modelTimeoutMs + 10000,
        onDiagnostic: diagnosticEmitter(this.diagnostics), reasoningEffort: this.config.modelReasoningEffort, maxOutputTokens: this.config.modelMaxOutputTokens, profile: this.config.modelProfile }) :
      new HttpActionModel({ url: this.config.modelUrl, maxBytes: this.config.maxInputBytes, timeoutMs: this.config.modelTimeoutMs + 10000 }) : this.bridgeModel ??
      (this.config.mode === 'mock' ? new MockActionModel() : { decide: async () => fail('action_model_not_configured') }));
    this.modelKind = actionModel.backend==='openai'?'openai':actionModel instanceof ChatActionModel ? 'chat_completions' : this.injectedModel ? 'injected' : this.config.modelUrl ? 'contract_http' : this.config.mode === 'mock' ? 'mock' : 'unconfigured';
    this.modelStatusTarget = { kind: this.modelKind, url: actionModel.url, model: actionModel.model ?? null,probe:actionModel.probe };
    if (this.modelStatusEnabled) this.modelStatus.configure(this.modelStatusTarget);
    this.coordinator = new Coordinator({ context: { session_id: randomUUID(), ...worldContext }, observationProvider,
      actionModel, actionExecutor, config: this.config, onDiagnostic: diagnosticEmitter(this.diagnostics),
      initialSceneProvider: this.config.initialScene ? new InitialSceneFileProvider(this.config.initialScene) :
        this.bridgeInitialScene ? new InitialSceneBridgeProvider(this.bridgeInitialScene) : null });
    this.inputCommands = new Map(); this.lastGameCommand = null;
    const coordinator = this.coordinator;
    const diagnose = diagnosticEmitter(this.diagnostics, () => ({ ...coordinator.context }));
    for (const event of ['update', 'request_update', 'decision_input', 'decision_response', 'execution_command', 'execution_result', 'rejected_event'])
      coordinator.on(event, (data) => diagnose(`coordinator.${event}`, { detail: data }));
    this.diagnose('game.started', { mode: this.config.mode, model: this.modelKind,
      model_id: actionModel.model ?? null, model_url: actionModel.url ?? null, model_timeout_ms: this.config.modelTimeoutMs });
    this.coordinator.on('update', () => { this.publishGameStatus(); this.onChange(); });
    this.coordinator.on('request_update', () => { this.publishGameStatus(); this.onChange(); });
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
    if (this.coordinator?.modelUnsettled) fail('previous_model_work_unresolved');
    this.dialogue?.invalidate('game_reconnected');
    this.transport?.close();
    this.bridgeInitialScene = bridgeScene ? structuredClone(bridgeScene) : null;
    this.bridgeModel = !this.injectedModel && !this.config.modelUrl && this.config.modelProtocol !== 'contract' ?
      discoveredChatModel(game.action_model ? { ...game.action_model, model: this.config.modelId ?? game.action_model.model } : null,
        { onDiagnostic: diagnosticEmitter(this.diagnostics), reasoningEffort: this.config.modelReasoningEffort, maxOutputTokens: this.config.modelMaxOutputTokens, profile: this.config.modelProfile }) : null;
    if (this.bridgeModel) this.bridgeModel.timeoutMs = this.config.modelTimeoutMs + 10000;
    this.transport = new UnrealGameTransport(socket, { timeoutMs: this.config.observationTimeoutMs });
    this.start({ map_instance_id: game.map_instance_id, observer_id: game.observer_id }, this.transport.observationProvider, this.transport.actionExecutor);
    this.transport.on('input', (message) => this.gameInput(message));
    const transportContext = { ...this.coordinator.context };
    const transportTrace = diagnosticEmitter(this.diagnostics, () => transportContext);
    this.transport.on('execution', (message) => transportTrace('engine.event', { detail: message }));
    this.transport.on('world', (message) => transportTrace('engine.world', { detail: message }));
  }
  publishGameStatus(error = null, commandId = this.lastGameCommand) {
    if (!this.transport || this.transport.socket.readyState !== 1 || !this.coordinator) return;
    const { context, task, closed, modelUnsettled, admission } = this.coordinator;
    this.transport.send({ type: 'game.coordinator.status', ...context, closed,
      state: task?.state ?? 'ready', question: admission?.question ?? task?.question ?? null, phase: task?.phase ?? null,
      error: error ?? task?.error ?? null, model_unsettled: modelUnsettled,
      command_id: commandId ?? null, action: this.coordinator.operation?.action.action ?? null });
  }
  gameInput(message) {
    const c = this.coordinator;
    this.diagnose('game.input', { command_id: message.command_id, kind: message.kind, text: message.text,
      received_session_id: message.session_id, received_map_instance_id: message.map_instance_id });
    if (!c || message.session_id !== c.context.session_id || message.map_instance_id !== c.context.map_instance_id ||
        message.observer_id !== c.context.observer_id || message.schema_version !== 1) return;
    try {
      if (typeof message.command_id !== 'string' || !/^[A-Za-z0-9_.:-]{1,100}$/.test(message.command_id) ||
          !['submit', 'cancel'].includes(message.kind)) fail('invalid_game_input');
      const cancelReason = message.kind === 'cancel' && message.cancel_reason === 'stage_respawn' ? 'stage_respawn' : 'cancelled';
      const signature = JSON.stringify([message.kind, message.text, cancelReason]);
      if (this.inputCommands.has(message.command_id)) {
        if (this.inputCommands.get(message.command_id) !== signature) fail('command_id_conflict');
        this.publishGameStatus(); return;
      }
      if (this.inputCommands.size >= this.config.maxCommands) fail('session_command_capacity');
      if (message.kind === 'cancel') this.cancel(cancelReason);
      else this.submit({ command_id: message.command_id, text: message.text });
      this.inputCommands.set(message.command_id, signature); this.lastGameCommand = message.command_id;
      this.publishGameStatus();
    } catch (error) { this.diagnose('game.input_rejected', { code: diagnosticCode(error) }); this.publishGameStatus(error.code ?? 'game_input_failed', message.command_id); }
  }
  snapshot() {
    const state = this.coordinator?.snapshot() ?? null;
    // Older native panels already display task.question alongside its running
    // phase. Surface clarification without replacing the owned execution state.
    if (state?.task && state.proposed_request?.state === 'asking') state.task.question = `새 요청: ${state.proposed_request.question}`;
    return { mode: this.config.mode, evidence: this.config.mode === 'mock' ? 'mock_world' : 'unreal_adapter',
      model: this.modelKind ?? 'unconfigured',
      model_connection: this.modelStatus.snapshot(),
      state, dialogue: this.dialogue?.snapshot() ?? null };
  }
  requireCoordinator() {
    if (this.config.mode === 'off') fail('coordinator_disabled');
    if (!this.coordinator || this.coordinator.closed) fail('game_not_connected');
    return this.coordinator;
  }
  preflightVoice() {
    // The standalone print demo intentionally has no game coordinator.
    if(this.config.mode==='off')return null;
    if(this.config.mode==='unreal'&&this.transport?.socket.readyState!==1)fail('game_not_connected');
    const coordinator=this.requireCoordinator();
    return {...coordinator.context};
  }
  createDialogue({ send, turnVoice, onChange, onInvalidated, liveSessionId = null, timelineNow, clock, audioNow, outputAudioAvailable,expectedContext }) {
    if (this.config.mode === 'off') return null;
    const currentContext=this.preflightVoice();
    if(expectedContext&&Object.keys(currentContext).some(k=>currentContext[k]!==expectedContext[k]))fail('game_session_changed');
    this.dialogue?.dispose();
    if (!this.coordinator || this.coordinator.closed) {
      if (!this.observationProvider) fail('game_not_connected');
      this.start(this.worldContext, this.observationProvider, this.actionExecutor);
    }
    const coordinator = this.requireCoordinator();
    const dialogueId = randomUUID();
    const diagnose = diagnosticEmitter(this.diagnostics, () => ({ ...coordinator.context,
      dialogue_id: dialogueId, live_session_id: liveSessionId }));
    const Adapter = this.config.test1016Turns && turnVoice ? Test1016Dialogue : GameDialogueAdapter;
    const adapter = new Adapter({ coordinator, send, turnVoice, onInvalidated, config: this.config, diagnose, timelineNow, clock, audioNow, outputAudioAvailable,
      onChange: () => { onChange?.(); this.onChange(); },
      onDispose: () => {
        if (this.dialogue !== adapter) return;
        this.dialogue = null;
        // Stop current work but retain its ACK/model tracking and text input.
        // Only a game/runtime shutdown owns coordinator.close().
        this.publishGameStatus(); this.onChange();
      } });
    this.dialogue = adapter;
    diagnose('dialogue.started');
    return adapter;
  }
  confirm(body) {
    this.diagnose('request.confirm_received', { draft_id: body?.draft_id });
    try { if (!this.dialogue) fail('voice_not_connected'); return this.dialogue.confirm(body); }
    catch (error) { this.diagnose('request.confirm_rejected', { draft_id: body?.draft_id, code: diagnosticCode(error) }); throw error; }
  }
  submit(body) {
    this.diagnose('request.submit_received', { command_id: body?.command_id, text: body?.text, source: body?.source ?? 'text' });
    try {
      const result = this.requireCoordinator().submit(body);
      this.dialogue?.discardPendingRequest('new_text_request');
      return result;
    }
    catch (error) { this.diagnose('request.submit_rejected', { command_id: body?.command_id, code: diagnosticCode(error) }); throw error; }
  }
  cancel(reason='cancelled') {
    this.diagnose('request.cancel_received', { task_id: this.coordinator?.task?.task_id ?? null, reason });
    try {
      const coordinator = this.requireCoordinator();
      this.dialogue?.discardPendingRequest(reason==='stage_respawn'?'stage_respawn':'explicit_cancel');
      return coordinator.cancel(reason);
    }
    catch (error) { this.diagnose('request.cancel_rejected', { code: diagnosticCode(error) }); throw error; }
  }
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
  close() {
    this.modelStatusEnabled = false; this.modelStatus.close();
    this.diagnose('game.closed', { task_id: this.coordinator?.task?.task_id ?? null, state: this.coordinator?.task?.state ?? null,
      model_unsettled: this.coordinator?.modelUnsettled ?? false });
    this.dialogue?.dispose(); this.coordinator?.close(); this.transport?.close(); this.world?.close();
  }
}
