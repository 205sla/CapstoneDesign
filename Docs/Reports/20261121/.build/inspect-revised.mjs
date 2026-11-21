import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {PresentationFile,FileBlob} from '@oai/artifact-tool';
const dir=path.dirname(fileURLToPath(import.meta.url));
const source='C:/Users/kevin/OneDrive/문서/카카오톡 받은 파일/Capstone_Weekly_20261121_Revised/Capstone_Weekly_20261121_Revised.pptx';
const p=await PresentationFile.importPptx(await FileBlob.load(source));
await fs.mkdir(path.join(dir,'revised-before'),{recursive:true});
await fs.writeFile(path.join(dir,'revised-inspect.ndjson'),(await p.inspect({kind:'slide,shape,textbox,table,image,chart,notes',maxChars:200000})).ndjson);
for(let i=0;i<p.slides.items.length;i++){
 const s=p.slides.items[i];const png=await p.export({slide:s,format:'png',scale:1});
 await fs.writeFile(path.join(dir,'revised-before',`slide-${i+1}.png`),new Uint8Array(await png.arrayBuffer()));
 console.log(i+1,s.size,JSON.stringify(s.shapes.items.map(x=>({id:x.id,text:String(x.text),position:x.position}))));
}
