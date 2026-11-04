// Read-only availability checks. Never generate tokens, load a model, or retry
// a game command. A model list alone does not prove the model is loaded.
export class ActionModelStatus {
  constructor({ onChange = () => {}, intervalMs = 3000, timeoutMs = 1500, fetchImpl = fetch } = {}) {
    Object.assign(this, { onChange, intervalMs, timeoutMs, fetch: fetchImpl });
    this.generation = 0;
    this.value = { state: 'checking', label: '확인 중', tone: 'pending', model: null, checked_at: null };
  }
  snapshot() { return { ...this.value }; }
  update(state, label, tone, model = this.value.model) {
    const changed = [state, label, tone, model].some((v, i) => v !== [this.value.state, this.value.label, this.value.tone, this.value.model][i]);
    this.value = { state, label, tone, model, checked_at: new Date().toISOString() };
    if (changed) this.onChange(this.snapshot());
  }
  configure({ kind, url, model = null, probe = null }) {
    this.close();
    if (kind === 'off') return this.update('off', '사용 안 함', 'pending', model);
    if (kind === 'mock' || kind === 'injected') return this.update('mock', '시험용 모델 · 연결 확인 제외', 'pending', model);
    if (kind === 'unconfigured') return this.update('unconfigured', '모델 설정 대기', 'pending', model);
    if(kind==='openai'&&typeof probe==='function'){
      this.target={probe,model};this.update('checking','API 연결 확인 중','pending',model);void this.poll(this.generation);return;
    }
    let parsed;
    try { parsed = new URL(url); } catch { /* unsupported configuration */ }
    if (kind !== 'chat_completions' || !parsed || !['http:', 'https:'].includes(parsed.protocol) ||
        !['127.0.0.1', 'localhost', '[::1]'].includes(parsed.hostname) || parsed.username || parsed.password ||
        parsed.search || parsed.hash || !parsed.pathname.endsWith('/chat/completions') || !model)
      return this.update('unsupported', '자동 연결 확인 미지원', 'pending', model);
    const models = new URL(parsed); models.pathname = parsed.pathname.replace(/\/chat\/completions$/, '/models');
    this.target = { models: models.href, nativeModels: new URL('/api/v1/models', parsed).href, model };
    this.update('checking', '확인 중', 'pending', model);
    void this.poll(this.generation);
  }
  async json(url, signal) {
    const response = await this.fetch(url, { method: 'GET', signal, redirect: 'error' });
    if (!response.ok) {
      await response.body?.cancel();
      throw Object.assign(new Error('http_error'), { status: response.status });
    }
    const reader = response.body?.getReader(), chunks = []; let size = 0;
    try {
      if (!reader) throw new Error('empty_response');
      while (true) {
        const { done, value } = await reader.read(); if (done) break;
        size += value.length;
        if (size > 256 * 1024) { await reader.cancel(); throw new Error('response_too_large'); }
        chunks.push(value);
      }
      return JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } finally { reader?.releaseLock(); }
  }
  async poll(generation) {
    const target = this.target, controller = new AbortController();
    this.controller = controller;
    const timeout = setTimeout(() => controller.abort(), this.timeoutMs);
    timeout.unref?.();
    let result;
    try {
      if(target.probe){result=await target.probe(controller.signal)?['connected','API 연결됨 · 모델 사용 가능','good']:['model_missing','API 모델을 찾을 수 없음','bad'];}
      else {
      const body = await this.json(target.models, controller.signal);
      if (!Array.isArray(body.data)) throw new Error('invalid_response');
      if (!body.data.some(item => item?.id === target.model))
        result = ['model_missing', '서버 연결됨 · 설정한 모델을 찾을 수 없음', 'bad'];
      else {
        result = ['connected_unverified', '서버 연결됨 · 모델 로드 미확인', 'pending'];
        // LM Studio's compatible /v1/models may include downloaded, unloaded
        // models (JIT). Only its loaded_instances is evidence for a green badge.
        try {
          const native = await this.json(target.nativeModels, controller.signal);
          const item = native.models?.find(item => item?.key === target.model ||
            item?.loaded_instances?.some(instance => instance.id === target.model));
          if (Array.isArray(item?.loaded_instances)) result = item.loaded_instances.length
            ? ['connected', '연결됨 · 모델 준비됨', 'good']
            : ['model_unloaded', '서버 연결됨 · 모델 로드 필요', 'pending'];
        } catch { /* A compatible server may not implement LM Studio metadata. */ }
      }
      }
    } catch (error) {
      result = controller.signal.aborted ? ['timeout', '응답 없음 · AI 서버 확인', 'bad'] :
        error.status === 401 || error.status === 403 ? ['auth_required', '인증 오류 · AI 서버 설정 확인', 'bad'] :
        error.status ? ['server_error', `서버 오류 (HTTP ${error.status})`, 'bad'] :
        error.cause ? ['disconnected', '연결 안 됨 · AI 서버를 켜세요', 'bad'] :
        ['invalid_response', '모델 상태 확인 실패 · AI 서버 확인', 'bad'];
    } finally { clearTimeout(timeout); }
    if (generation !== this.generation) return;
    this.update(...result, target.model);
    this.timer = setTimeout(() => { void this.poll(generation); }, this.intervalMs);
    this.timer.unref?.();
  }
  close() {
    this.generation++;
    clearTimeout(this.timer);
    this.controller?.abort();
  }
}
