import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {manifest,simulate,validateTrace,validateGrammar} from './rule-discovery.mjs';

const [command,path,...files] = process.argv.slice(2);
if (!['pilot','check','import','combine'].includes(command) || !path) {
  console.error('Usage: node training-prep/rule-discovery-cli.mjs pilot OUTPUT_DIRECTORY\n       node training-prep/rule-discovery-cli.mjs check TRACE.json\n       node training-prep/rule-discovery-cli.mjs import OUTPUT_DIRECTORY ENGINE_TRACE.json ...\n       node training-prep/rule-discovery-cli.mjs combine OUTPUT_DIRECTORY TRACE.json ...');
  process.exitCode = 1;
} else if (command === 'check') {
  const trace = JSON.parse(await readFile(path,'utf8'));
  const rows = validateTrace(trace);
  console.log(JSON.stringify({source:trace.source,decisions:rows.length,valid:true}));
} else {
  const directory = resolve(path);
  // Existing runs are never overwritten. A failed run keeps its partial evidence.
  await mkdir(directory,{recursive:false});
  const report = {grammar:validateGrammar(),episodes:0,decisions:0,sources:{},
    status:'pilot_candidates_pending_review',accepted:[],rejected:[]};
  const traces = [];
  if (command === 'pilot') {
    for (let index=0; index<20; index++) {
      const spec = manifest(1000+index,['R1','R2','R3'][index%3]);
      for (let order=0; order<2; order++) traces.push(simulate(spec,order));
    }
  } else {
    if (!files.length) throw new Error('engine trace files required');
    for (const file of files) {
      try {
        const trace = JSON.parse(await readFile(file,'utf8'));
        if (command === 'import' && trace.source !== 'unreal') throw new Error('expected unreal source');
        validateTrace(trace);
        traces.push(trace);
      } catch (error) {
        report.rejected.push({file,error:error.message});
      }
    }
  }
  const rows = [], ids = new Set();
  for (const trace of traces) {
    if (ids.has(trace.episode_id)) throw new Error('duplicate episode ID');
    ids.add(trace.episode_id);
    const decisions = validateTrace(trace);
    const name = `trace-${report.episodes}.json`;
    await writeFile(join(directory,name),JSON.stringify(trace,null,2),{flag:'wx'});
    rows.push(...decisions);
    report.accepted.push({file:name,episode_id:trace.episode_id,group_id:trace.manifest.group_id});
    report.episodes++;
    report.sources[trace.source] = (report.sources[trace.source] ?? 0)+1;
  }
  report.decisions = rows.length;
  report.unique_inputs = new Set(rows.map(row=>JSON.stringify(row.input))).size;
  await writeFile(join(directory,'candidates.jsonl'),rows.map(row=>JSON.stringify(row)).join('\n')+'\n',{flag:'wx'});
  await writeFile(join(directory,'report.json'),JSON.stringify(report,null,2),{flag:'wx'});
  const {accepted,...summary} = report;
  console.log(JSON.stringify(summary,null,2));
  if (report.rejected.length) process.exitCode = 1;
}
