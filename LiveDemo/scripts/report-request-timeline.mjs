import {writeRequestReport} from '../src/request-timeline-report.mjs';
const dir=process.argv[2];if(!dir)throw Error('Usage: node scripts/report-request-timeline.mjs <diagnostic run directory>');
console.log(JSON.stringify(await writeRequestReport(dir)));
