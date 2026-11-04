import { readFile,writeFile,readdir,stat } from 'node:fs/promises';
import {join} from 'node:path';
import { validateManifest } from '../src/procedural-coop-validator.mjs';
const path=process.argv[2];if(!path)throw Error('Usage: node scripts/validate-procedural-coop.mjs manifest.json [report.json]');
const directory=(await stat(path)).isDirectory();
const files=directory?(await readdir(path)).filter(f=>f.endsWith('.json')).sort().map(f=>join(path,f)):[path];
if(!files.length)throw Error('no manifests');
const results=[];
for(const file of files){try{const m=JSON.parse((await readFile(file,'utf8')).replace(/^\uFEFF/,''));results.push({seed:m.seed,...validateManifest(m)});}catch(e){results.push({file,valid:false,error:e.message});}}
const report=directory?{valid:results.every(r=>r.valid),generated:results.length,accepted:results.filter(r=>r.valid).length,rejected:results.filter(r=>!r.valid).length,results}:results[0];
if(process.argv[3])await writeFile(process.argv[3],JSON.stringify(report,null,2));
console.log(JSON.stringify(directory?{valid:report.valid,generated:report.generated,accepted:report.accepted,rejected:report.rejected}:report,null,2));if(!report.valid)process.exitCode=1;
