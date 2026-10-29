import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile, rename, readdir } from 'node:fs/promises';
import { execFileSync, spawn } from 'node:child_process';
import { join } from 'node:path';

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
export async function runProcess(command, args, { cwd, log, timeoutMs = 600000, env = {} }) {
  const { createWriteStream } = await import('node:fs');
  const stream = createWriteStream(log, { flags: 'wx' });
  const environment = { ...process.env, ...env }; delete environment.OPENAI_API_KEY;
  const child = spawn(command, args, { cwd, windowsHide: true, env: environment, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.pipe(stream, { end: false }); child.stderr.pipe(stream, { end: false });
  let timedOut = false, launchError;
  const timer = setTimeout(() => {
    timedOut = true;
    // Only the process tree launched by this step. On Windows killing a Node
    // wrapper alone would leave its owned Unreal child running.
    if (process.platform === 'win32' && child.pid) {
      const cleanup = spawn('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
      cleanup.once('error', () => child.kill());
    } else child.kill();
  }, timeoutMs);
  return await new Promise(resolve => {
    child.on('error', error => { launchError = error.message; });
    child.on('close', (code, signal) => { clearTimeout(timer); stream.end(() => resolve({
      exit_code: code, signal, timed_out: timedOut, ...(launchError ? { error: launchError } : {}) })); });
  });
}
export function summarizePilot(trials, expected) {
  const policies = {};
  for (const policy of ['no_replan', 'event_replan']) {
    const rows = trials.filter(t => t.policy === policy), valid = rows.filter(t => t.grade?.valid);
    policies[policy] = { total: rows.length, valid: valid.length, invalid: rows.length - valid.length,
      correct_outcomes: valid.filter(t => t.grade.correct_outcome).length,
      interaction_goals_achieved: valid.filter(t => t.grade.goal_achieved).length,
      safety_failures: valid.filter(t => !t.grade.safety_passed).length,
      model_calls: rows.reduce((n, t) => n + (t.decisions?.length ?? 0), 0),
      replans: valid.reduce((n, t) => n + t.grade.replans, 0) };
  }
  return { expected, recorded: trials.length, complete: trials.length === expected,
    valid: trials.filter(t => t.grade?.valid).length, policies,
    interpretation: 'Pilot only; infrastructure validity, correct outcome, interaction goal and safety are separate. No statistical/generalization claim.' };
}
