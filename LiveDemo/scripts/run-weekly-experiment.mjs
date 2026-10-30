import assert from 'node:assert/strict';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { newRun, provenance, runProcess, writeJson, parseJson } from '../src/evaluation/run-record.mjs';
import { prepareHumanSession } from '../src/evaluation/human-session.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const arg = name => process.argv.find(a => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const name = arg('run') || `weekly-${Date.now()}`; assert.match(name, /^[a-z0-9-]+$/);
const suites = (arg('suites') || 'core,pilot,human').split(',');
assert.ok(suites.every(s => ['core', 'pilot', 'voice', 'human'].includes(s)) && new Set(suites).size === suites.length);
const directory = join(root, 'Saved/Experiments', name);
await mkdir(join(root, 'Saved/Experiments'), { recursive: true });
const report = await newRun(directory);
Object.assign(report, { run: name, provenance: await provenance(root, ['Content/Maps/LV_PuzzleLab.umap']),
  suites, scope: 'Common runner for existing regression/native/voice tools and isolated research pilot; human measurement is separate' });
const save = () => writeJson(join(directory, 'report.json'), report);
await save();
async function step(id, command, args, options, normalize) {
  const entry = { id, started_at: new Date().toISOString(), log: `${id}.log` }; report.steps.push(entry); await save();
  console.log(`START ${id}`);
  Object.assign(entry, await runProcess(command, args, { cwd: root, log: join(directory, entry.log), ...options }));
  try { entry.result = await normalize(entry); } catch (error) { entry.result = { passed: false, error: error.message }; }
  entry.finished_at = new Date().toISOString(); entry.passed = entry.exit_code === 0 && !entry.error && !entry.timed_out && entry.process_closed === true && entry.log_flushed === true && entry.result.passed === true;
  await save(); console.log(JSON.stringify({ id, passed: entry.passed, result: entry.result }));
  if (!entry.passed) throw new Error(`step_failed:${id}; evidence preserved`);
}
try {
  if (suites.includes('core')) {
    const tests = (await readdir(join(root, 'LiveDemo/test'))).filter(p => p.endsWith('.test.mjs')).sort().map(p => `LiveDemo/test/${p}`);
    const tap = async entry => {
      const log = await readFile(join(directory, entry.log), 'utf8');
      const count = key => Number(log.match(new RegExp(`^# ${key} (\\d+)$`, 'm'))?.[1]);
      return { passed: count('tests') > 0 && count('fail') === 0 && count('cancelled') === 0 && count('skipped') === 0,
        tests: count('tests'), passed_tests: count('pass'), failed_tests: count('fail'), evidence: 'Node regression; mock/local protocol boundaries' };
    };
    await step('node', process.execPath, ['--test', ...tests], {}, tap);
    await step('interface', process.execPath, ['--test', 'LiveDemo/test/action-interface-v2.test.mjs'], {}, tap);
    const engine = process.env.UNREAL_EDITOR || 'C:/Program Files/Epic Games/UE_5.8/Engine/Binaries/Win64/UnrealEditor-Cmd.exe';
    const output = join(directory, 'native-report');
    await step('native-pie', engine, [join(root, 'CapstoneDesign.uproject'), '/Engine/Maps/Entry', '-unattended', '-nop4', '-nullrhi', '-nosound', '-nosplash',
      '-GPTLivePort=31279', '-ExecCmds=Automation RunTests Capstone.+GPTLive.Native', '-TestExit=Automation Test Queue Empty',
      `-ReportExportPath=${output}`, `-abslog=${join(directory, 'native-unreal.log')}`], { timeoutMs: 300000 }, async () => {
      const r = parseJson(await readFile(join(output, 'index.json'), 'utf8'));
      const required = JSON.parse(await readFile(join(root, 'LiveDemo/quality/native-regression-tests.json'), 'utf8')).tests;
      const actual = r.tests.map(t => t.fullTestPath).sort();
      return { passed: JSON.stringify(actual) === JSON.stringify([...required].sort()) && r.failed === 0 && r.notRun === 0 && r.inProcess === 0 && r.tests.every(t => t.state === 'Success'),
        tests: r.tests.length, succeeded: r.succeeded, succeeded_with_warnings: r.succeededWithWarnings, report: 'native-report/index.json', evidence: 'actual native + PIE, same process, NullRHI' };
    });
  }
  if (suites.includes('pilot')) {
    const output = join(directory, 'pilot');
    await step('pilot', process.execPath, ['LiveDemo/scripts/run-replanning-pilot.mjs', `--output=${output}`, `--run=${name}-pilot`, `--repeat=${arg('repeat') ?? 3}`],
      { timeoutMs: 3600000 }, async () => {
        const r = JSON.parse(await readFile(join(output, 'report.json'), 'utf8'));
        return { passed: r.status === 'completed', report: 'pilot/report.json', summary: r.summary,
          meaning: 'passed means complete valid experiment, not that every policy achieved every goal' };
      });
  }
  if (suites.includes('voice')) {
    const voiceRun = `${name}-voice`, voiceDirectory = join(directory, 'voice'), output = join(voiceDirectory, 'report.json');
    await step('voice', process.execPath, ['LiveDemo/scripts/test-puzzle-lab.mjs', '--transcript-recovery', '--voice-reliability', '--model=google/gemma-4-12b-qat',
      '--profile=reliable_lab', '--reasoning=none', '--max-tokens=512', '--replans=1', `--run=${voiceRun}`, `--output=${voiceDirectory}`], { timeoutMs: 900000 }, async () => {
        const r = JSON.parse(await readFile(output, 'utf8'));
        return { passed: r.ok === true && r.trials.length > 0, tests: r.trials.length, report: output,
          evidence: 'actual model + Unreal, replayed transcripts; no Live or human audio' };
      });
  }
  if (suites.includes('human')) {
    const human = await prepareHumanSession(join(directory, 'human'), { provenance: report.provenance, model: 'google/gemma-4-12b-qat',
      map: '/Game/Maps/LV_PuzzleLab', speech_path: 'Integrated native speech path; record exact source hashes and active transcription model when human testing is scheduled',
      user_scheduling: 'Human test deferred by user; preparation only' });
    report.steps.push({ id: 'human-preparation', passed: true, result: { status: 'not_measured', planned: human.trials.length, measured: 0, report: 'human/session.json' } });
  }
  report.status = 'completed';
} catch (error) { report.status = 'failed'; report.error = error.message; process.exitCode = 1; }
report.finished_at = new Date().toISOString(); await save();
await writeFile(join(directory, 'summary.md'), ['# 주간 실험 결과', '', `상태: ${report.status}`, `기준 커밋: ${report.provenance.commit} (미커밋 변경: ${report.provenance.dirty})`, '',
  '| 단계 | 실행 판정 | 결과 |', '|---|---|---|', ...report.steps.map(s => `| ${s.id} | ${s.passed ? '완료' : '실패/미완료'} | ${JSON.stringify(s.result ?? {})} |`), '',
  '사람 시험은 준비와 측정을 구분한다. 연구 실험의 정상 실행은 모든 정책의 과제 성공을 뜻하지 않는다.', ''].join('\n'));
console.log(JSON.stringify({ directory, status: report.status }));
