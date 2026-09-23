import OpenAI from 'openai';

function isPermissionBlocked(error) {
  const pending = [error];
  const visited = new Set();
  // Node may put EACCES/EPERM inside AggregateError.errors rather than cause.code.
  while (pending.length && visited.size < 32) {
    const current = pending.shift();
    if (!current || typeof current !== 'object' || visited.has(current)) continue;
    visited.add(current);
    if (['EACCES', 'EPERM'].includes(current.code)) return true;
    if (current.cause) pending.push(current.cause);
    if (Array.isArray(current.errors)) pending.push(...current.errors.slice(0, 16));
  }
  return false;
}

export function classifyOpenAIError(error) {
  // Check subclasses first: both connection errors inherit from APIError but have no HTTP status.
  if (error instanceof OpenAI.APIConnectionTimeoutError)
    return { code: 'openai_timeout', status: 504 };
  if (error instanceof OpenAI.APIConnectionError)
    return { code: isPermissionBlocked(error) ? 'openai_network_blocked' : 'openai_connection_failed', status: 503 };
  if (error instanceof OpenAI.APIError && Number.isInteger(error.status) && error.status >= 400 && error.status <= 599)
    return { code: `openai_http_${error.status}`, status: error.status };
  // Never expose raw error messages, request headers, credentials, or machine-specific paths.
  return { code: 'live_connection_failed', status: 502 };
}
