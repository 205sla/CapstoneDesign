import { ContractError, fail } from './contracts.mjs';

// In-process tracing only. Strip this symbol before fetch; an owned transport
// adapter may receive the trace as its third argument, never as HTTP data.
export const modelRequestTrace = Symbol('modelRequestTrace');

// A rejected/aborted fetch is not proof that the remote model worker stopped.
// Only a completely drained response releases the model slot. Parsing and
// semantic rejection happen afterwards and do not imply unfinished remote work.
export async function readModelResponse(fetchImpl, url, options, maxBytes) {
  const { [modelRequestTrace]: trace, ...request } = options;
  const started = performance.now();
  let stage = 'awaiting_response_headers', size = 0;
  const emit = (event, data = {}) => {
    try { trace?.emit?.(event, { layer: trace.layer ?? 'transport', elapsed_ms: Math.round(performance.now()-started), stage, received_bytes: size, ...data }); }
    catch { /* diagnostics cannot change transport */ }
  };
  const onAbort = () => emit('model.http_abort_requested', { remote_stop_confirmed: false });
  const waiting = trace ? setInterval(() => emit('model.http_wait'), 5000) : null;
  waiting?.unref?.(); request.signal?.addEventListener('abort', onAbort, { once: true });
  emit('model.http_started', { request_bytes: typeof request.body === 'string' ? Buffer.byteLength(request.body) : null });
  let reader, receivedHeaders = false;
  try {
    const response = trace ? await fetchImpl(url, request, trace) : await fetchImpl(url, request);
    receivedHeaders = true;
    stage = 'reading_response_body';
    const requestId = response.headers?.get('x-request-id');
    emit('model.http_headers', { status: response.status,
      provider_request_id: typeof requestId === 'string' && /^[A-Za-z0-9_.:-]{1,200}$/.test(requestId) ? requestId : null });
    reader = response.body?.getReader();
    const chunks = [];
    if (reader) while (true) {
      const { value, done } = await reader.read(); if (done) break;
      size += value.length;
      if (!chunks.length) emit('model.http_first_body_chunk');
      if (size > maxBytes) { await reader.cancel(); fail('model_response_too_large'); }
      chunks.push(value);
    }
    stage = 'body_complete'; emit('model.http_completed', { status: response.status });
    return { ok: response.ok, text: Buffer.concat(chunks).toString('utf8') };
  } catch (error) {
    // These connection-establishment errors prove this HTTP request never
    // reached a model worker. An offline local server can be started and retried.
    const cause = error?.cause;
    // Node may aggregate IPv6/IPv4 attempts with an initial connect timeout.
    // The aggregate's first code alone cannot establish what every attempt did.
    const connectionFailed = cause instanceof AggregateError ?
      cause.errors.length > 0 && cause.errors.every(attempt => attempt?.syscall === 'connect') :
      ['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'UND_ERR_CONNECT_TIMEOUT'].includes(cause?.code);
    const notSent = !receivedHeaders && connectionFailed;
    const failure = error instanceof ContractError ? error : new ContractError(notSent ? 'model_connection_failed' : 'model_transport_unconfirmed');
    failure.remoteWorkUnconfirmed = !notSent;
    emit('model.http_failed', { code: failure.code, received_response_headers: receivedHeaders,
      signal_aborted: Boolean(request.signal?.aborted), remote_work_unconfirmed: failure.remoteWorkUnconfirmed,
      cause_code: /^[A-Za-z0-9_]{1,100}$/.test(cause?.code ?? '') ? cause.code : null });
    throw failure;
  } finally { clearInterval(waiting); request.signal?.removeEventListener('abort', onAbort); reader?.releaseLock(); }
}
