import { readFile, access } from 'node:fs/promises';
import { resolve } from 'node:path';
import { addHumanEntry, prepareHumanSession } from '../src/evaluation/human-session.mjs';
import { writeJson } from '../src/evaluation/run-record.mjs';
const arg = name => process.argv.find(a => a.startsWith(`--${name}=`))?.slice(name.length + 3);
if (process.argv[2] === 'prepare') {
  if (!arg('output')) throw new Error('output_required');
  await prepareHumanSession(resolve(arg('output')), { note: 'Standalone preparation; record commit/model before measurement' });
} else if (process.argv[2] === 'record') {
  if (!arg('session') || !arg('entry')) throw new Error('session_and_entry_required');
  const sessionPath = resolve(arg('session'));
  const entry = JSON.parse(await readFile(resolve(arg('entry')), 'utf8'));
  if (entry.status !== 'not_measured') for (const path of entry.evidence ?? []) await access(resolve(path));
  const session = addHumanEntry(JSON.parse(await readFile(sessionPath, 'utf8')), entry);
  await writeJson(sessionPath, session);
  console.log(JSON.stringify({ status: session.status, measured: session.trials.filter(t => t.status !== 'not_measured').length, total: session.trials.length }));
} else throw new Error('usage: human-eval.mjs prepare --output=DIR | record --session=FILE --entry=FILE');
