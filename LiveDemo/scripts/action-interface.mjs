import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { schemas, validate } from '../src/action-interface/v2.mjs';
import { audit } from '../src/action-interface/audit.mjs';
import { example } from '../src/action-interface/examples.mjs';
const [mode, name, path] = process.argv.slice(2);
try {
  if (mode === 'export') {
    const root = new URL('../docs/coordinator/action-interface-v2/', import.meta.url);
    await mkdir(root, { recursive: true });
    for (const [key, schema] of Object.entries(schemas)) await writeFile(new URL(`${key}.schema.json`, root), JSON.stringify({ $schema: 'https://json-schema.org/draft/2020-12/schema', ...schema }, null, 2) + '\n');
    for (const [key, interaction] of [['move', null], ['interact', 'activate_once'], ['hold', 'hold']]) await writeFile(new URL(`${key}.trace.json`, root), JSON.stringify(example(interaction), null, 2) + '\n');
    console.log(JSON.stringify({ ok: true, directory: fileURLToPath(root) }));
  } else if (mode === 'validate' && name && path) {
    validate(name, JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, '')));
    console.log(JSON.stringify({ ok: true, scope: 'single message only; use audit for cross-message checks' }));
  } else if (mode === 'audit' && name) console.log(JSON.stringify(audit(JSON.parse((await readFile(name, 'utf8')).replace(/^\uFEFF/, '')))));
  else throw new Error('Usage: node scripts/action-interface.mjs export | validate <contract> <file.json> | audit <trace.json>');
} catch (e) {
  console.error(JSON.stringify({ ok: false, code: e.code ?? 'input_error', entry: e.entry, path: e.path, message: e.message })); process.exitCode = 1;
}
