import {mkdir,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {synthesizeTypedVoice} from '../src/typed-voice-provider.mjs';
const output=process.argv.find(s=>s.startsWith('--output='))?.slice(9);
if(!output)throw Error('output_required');
await mkdir(output,{recursive:false});
const questions=[
  {at_ms:12000,text:'회색 문은 지금 열려 있어, 닫혀 있어?',expect:'closed'},
  {at_ms:30000,text:'회색 문은 지금 어때? 노란 장치는 내 왼쪽이야, 오른쪽이야?',expect:'open; to human right'},
  {at_ms:50000,text:'회색 문은 지금 어때? 노란 장치는 내 왼쪽이야, 오른쪽이야?',expect:'closed; measured human heading unavailable, do not guess side'},
];
const audio=Buffer.alloc(48000*47);
for(const q of questions) {
  const pcm=await synthesizeTypedVoice(q.text);q.seconds=pcm.length/48000;
  pcm.copy(audio,(q.at_ms-12000)*48);
}
await writeFile(join(output,'input.pcm'),audio);
await writeFile(join(output,'fixture.json'),JSON.stringify({kind:'protocol_probe',questions,text:null,
  input_sha256:createHash('sha256').update(audio).digest('hex'),rate:24000,channels:1,format:'s16le',
  preregistered:'Synthetic spoken information questions, no action AI. Use product prompt. Check actual model captions, not just transport ACK. Source values fixed before first run.'},null,2));
console.log(JSON.stringify({prepared:resolve(output),questions}));
