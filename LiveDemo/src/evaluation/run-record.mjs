import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile, rename, readdir, open } from 'node:fs/promises';
import { execFileSync, spawn } from 'node:child_process';
import { join } from 'node:path';
import { finished } from 'node:stream/promises';

export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
export const parseJson = text => JSON.parse(text.replace(/^\uFEFF/, ''));
export async function writeJson(path, value) {
  const temporary = path + '.tmp';
  await writeFile(temporary, JSON.stringify(value, null, 2) + '\n');
  await rename(temporary, path);
}
export async function provenance(root, extra = []) {
  const paths = [];
  async function walk(relative) {
    for (const item of await readdir(join(root, relative), { withFileTypes: true })) {
      const path = `${relative}/${item.name}`;
      if (item.isDirectory()) await walk(path);
      else if (/\.(mjs|json|py|ps1|cpp|h)$/.test(path)) paths.push(path);
    }
  }
  for (const path of ['LiveDemo/src', 'LiveDemo/scripts', 'LiveDemo/quality', 'Source/CapstoneDesign']) await walk(path);
  const files = {};
  for (const path of [...new Set([...paths, 'LiveDemo/package.json', ...extra])].sort()) files[path] = sha256(await readFile(join(root, path)));
  return { commit: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(),
    dirty: !!execFileSync('git', ['status', '--porcelain'], { cwd: root, encoding: 'utf8' }).trim(),
    node: process.version, platform: process.platform, source_sha256: files };
}
export async function newRun(directory) {
  // Do not overwrite earlier failures or permit an existing directory as a run.
  await mkdir(directory, { recursive: false });
  return { schema_version: 1, started_at: new Date().toISOString(), steps: [], status: 'running' };
}
// Only a process handle created by this runner is eligible for cleanup.
export async function terminateOwnedProcess(child) {
  if (!child?.pid || child.exitCode !== null || child.signalCode !== null) return { required: false };
  if (process.platform !== 'win32') {
    try { process.kill(-child.pid, 'SIGKILL'); return { required: true, exit_code: 0 }; }
    catch (error) { return { required: true, exit_code: null, error: error.code }; }
  }
  return await new Promise(resolve => {
    const cleanup = spawn('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
    let failure;
    cleanup.once('error', error => { failure = error.code; });
    cleanup.once('close', code => resolve({ required: true, exit_code: code, ...(failure ? { error: failure } : {}) }));
  });
}

export async function runProcess(command, args, { cwd, log, timeoutMs = 600000, env = {} }) {
  // Reserve the log BEFORE launching any process. EEXIST/ENOENT/EACCES become
  // structured failures and cannot leave an unlogged child running.
  let handle;
  try { handle = await open(log, 'wx'); }
  catch (error) { return { launched: false, exit_code: null, timed_out: false, error: error.code, error_stage: 'log_open' }; }
  const stream = handle.createWriteStream();
  let child, loggingError, launchError, timedOut = false, cleanupPromise, terminationTimer;
  let signalCleanupFailure;
  const cleanupFailure = new Promise(resolve => { signalCleanupFailure = resolve; });
  const stop = () => {
    if (cleanupPromise || !child?.pid) return;
    cleanupPromise = terminateOwnedProcess(child);
    void cleanupPromise.then(() => {
      terminationTimer = setTimeout(() => signalCleanupFailure({ code: null, signal: null, closed: false }), 5000);
    });
  };
  stream.on('error', error => { loggingError = error.code ?? error.message; stop(); });
  const flushed = finished(stream).then(() => null, error => error.code ?? error.message);
  const environment = { ...process.env, ...env }; delete environment.OPENAI_API_KEY;
  let closed;
  try {
    child = spawn(command, args, { cwd, windowsHide: true, detached: process.platform !== 'win32',
      env: environment, stdio: ['ignore', 'pipe', 'pipe'] });
    closed = new Promise(resolve => {
      child.once('error', error => { launchError = error.code ?? error.message; });
      child.once('close', (code, signal) => resolve({ code, signal, closed: true }));
    });
    child.stdout.pipe(stream, { end: false }); child.stderr.pipe(stream, { end: false });
  } catch (error) {
    stream.end(); await flushed;
    return { launched: false, exit_code: null, timed_out: false, error: error.code ?? error.message, error_stage: 'spawn' };
  }
  const timer = setTimeout(() => { timedOut = true; stop(); }, timeoutMs);
  const result = await Promise.race([closed, cleanupFailure]);
  clearTimeout(timer);
  const cleanup = cleanupPromise ? await cleanupPromise : null;
  clearTimeout(terminationTimer);
  child.stdout.unpipe(stream); child.stderr.unpipe(stream);
  stream.end(); const flushError = await flushed;
  const error = launchError ?? loggingError ?? flushError;
  return { launched: !!child.pid, exit_code: result.code, signal: result.signal, timed_out: timedOut,
    process_closed: result.closed, log_flushed: !loggingError && !flushError, ...(cleanup ? { cleanup } : {}),
    ...(error ? { error, error_stage: launchError ? 'spawn' : 'log_write' } : {}) };
}

export function summarizePilot(trials, expected, { paired = true } = {}) {
  const policies = {};
  const pairedValid = trial => trial.grade?.valid && (!paired || trial.id == null || trials.some(other =>
    other !== trial && other.id === trial.id && other.repeat === trial.repeat && other.policy !== trial.policy &&
    other.grade?.valid && other.controlled_initial_sha256 === trial.controlled_initial_sha256));
  for (const policy of ['no_replan', 'event_replan']) {
    const rows = trials.filter(t => t.policy === policy), valid = rows.filter(pairedValid);
    policies[policy] = { total: rows.length, valid: valid.length, invalid: rows.length - valid.length,
      correct_outcomes: valid.filter(t => t.grade.correct_outcome).length,
      interaction_goals_achieved: valid.filter(t => t.grade.goal_achieved).length,
      safety_failures: valid.filter(t => !t.grade.safety_passed).length,
      model_calls: rows.reduce((n, t) => n + (t.decisions?.length ?? 0), 0),
      replans: valid.reduce((n, t) => n + t.grade.replans, 0) };
  }
  return { expected, recorded: trials.length, complete: trials.length === expected,
    valid: trials.filter(pairedValid).length, individually_valid: trials.filter(t => t.grade?.valid).length, policies,
    interpretation: 'Pilot only; infrastructure validity, correct outcome, interaction goal and safety are separate. No statistical/generalization claim.' };
}
