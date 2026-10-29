import { readFile, readdir, stat, writeFile, mkdir } from 'node:fs/promises';
import { resolve, join, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyzeVoiceSession, voiceSessionMarkdown } from '../src/coordinator/voice-session-report.mjs';

const arg = name => process.argv.find(value=>value.startsWith(`--${name}=`))?.slice(name.length+3);
if (!arg('input')) throw new Error('Use --input=<GameplayDiagnostics run directory> [--output=<report.json>]');
const source = resolve(arg('input')), info = await stat(source);
const paths = info.isDirectory() ? (await readdir(source)).filter(name=>/^events-\d+\.jsonl$/.test(name)).sort().map(name=>join(source,name)) : [source];
if (!paths.length) throw new Error('no_diagnostic_events');
const rows = [], errors = [];
for (const path of paths) {
  const lines = (await readFile(path,'utf8')).split('\n');
  for (let i=0;i<lines.length;i++) if (lines[i].trim()) {
    try { rows.push(JSON.parse(lines[i])); } catch { errors.push(`parse_error:${basename(path)}:${i+1}`); }
  }
}
const report = analyzeVoiceSession(rows,errors);
report.source_files = paths;
const output = arg('output') ? resolve(arg('output')) : join(fileURLToPath(new URL('../../Saved/VoiceReliability/', import.meta.url)), `${basename(source)}.json`);
await mkdir(dirname(output),{recursive:true});
await writeFile(output,JSON.stringify(report,null,2)+'\n');
await writeFile(output.replace(/\.json$/i,'')+'.md',voiceSessionMarkdown(report));
console.log(JSON.stringify({output,totals:report.totals,coverage:report.coverage.input_ledger,warnings:report.warnings},null,2));
if (report.coverage.integrity === 'incomplete' || report.coverage.unaccounted_input_events?.length) process.exitCode=1;
