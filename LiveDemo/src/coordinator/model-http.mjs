import { ContractError, fail } from './contracts.mjs';

// A rejected/aborted fetch is not proof that the remote model worker stopped.
// Only a completely drained response releases the model slot. Parsing and
// semantic rejection happen afterwards and do not imply unfinished remote work.
export async function readModelResponse(fetchImpl, url, options, maxBytes) {
  let reader, receivedHeaders = false;
  try {
    const response = await fetchImpl(url, options);
    receivedHeaders = true;
    reader = response.body?.getReader();
    const chunks = []; let size = 0;
    if (reader) while (true) {
      const { value, done } = await reader.read(); if (done) break;
      size += value.length;
      if (size > maxBytes) { await reader.cancel(); fail('model_response_too_large'); }
      chunks.push(value);
    }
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
    throw failure;
  } finally { reader?.releaseLock(); }
}
