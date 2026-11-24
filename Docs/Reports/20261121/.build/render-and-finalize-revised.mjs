import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {Presentation} from '@oai/artifact-tool';
const dir=path.dirname(fileURLToPath(import.meta.url));
const workspaceDir=path.resolve(dir,'../../../..');
const data=JSON.parse(await fs.readFile(path.join(dir,'revised-preview-models.json'),'utf8'));
for(const which of ['before','after']){
 const p=Presentation.create({slideSize:{width:1280,height:720}});
 for(const m of data[which]){
  const s=p.slides.add();s.background.fill=m.background;
  for(const q of m.shapes){if(!q.text)continue;const sh=s.shapes.add({geometry:'textbox',position:q,fill:'none',line:{fill:'none',width:0}});sh.text=q.text;sh.text.style={fontFamily:'Malgun Gothic',typeface:'Malgun Gothic',fontSize:q.size,bold:q.bold,color:q.color,insets:0,verticalAlignment:'top',autoFit:'none'};}
  for(const q of m.tables){const t=s.tables.add({rows:q.rows.length,columns:q.rows[0].length,left:q.left,top:q.top,width:q.width,height:q.height,columnWidths:q.widths,values:q.rows.map(r=>r.map(c=>c.text))});t.borders.assign({fill:'#D8E2EC',width:1});for(let r=0;r<q.rows.length;r++)for(let c=0;c<q.rows[0].length;c++){const a=q.rows[r][c],b=t.getCell(r,c);b.fill=a.fill;b.text.style={fontFamily:'Malgun Gothic',fontSize:a.size,color:a.color,bold:a.bold,insets:9,verticalAlignment:'middle'};}}
  for(const q of m.images)s.images.add({blob:await fs.readFile(q.path),contentType:'image/png',position:q,fit:'contain'});
 }
 const out=path.join(dir,'revised-'+which);await fs.mkdir(out,{recursive:true});
 for(let i=0;i<p.slides.items.length;i++){const blob=await p.export({slide:p.slides.items[i],format:'png',scale:1});await fs.writeFile(path.join(out,`slide-${i+1}.png`),new Uint8Array(await blob.arrayBuffer()));}
 console.log('Preview models rendered',which,p.slides.items.length);
}
const skill='C:/Users/kevin/.codex/plugins/cache/openai-primary-runtime/presentations/26.1119.11507/skills/presentations';
const runtime='C:/Program Files/WindowsApps/OpenAI.CodexPrimaryRuntime.v26-1119-907-0_26.1119.907.0_x64__3k8sg7r9htsxt/dependencies';
const {finalizePresentation}=await import(pathToFileURL(path.join(skill,'container_tools/artifact_tool_utils.mjs')));
const owners=[2,5,6,8,9,10,11,12];
const result=await finalizePresentation({workspaceDir,candidatePath:path.join(dir,'revised-with-evidence-candidate.pptx'),finalPath:path.resolve(dir,'../output/Capstone_Weekly_20261121_Revised_Evidence.pptx'),pythonExecutable:path.join(runtime,'python/python.exe'),integrityValidatorPath:path.join(skill,'container_tools/inspect_presentation_package_integrity.py'),layoutValidatorPath:path.join(skill,'container_tools/inspect_presentation_layout_geometry.py'),layoutArgs:['--expected-slide-size-emu','12192000,6858000','--validate-heading-fit',...owners.flatMap(n=>['--require-native-table-slide',String(n)])],requiredNativeTableOwnerSlides:owners,requiredNativeChartOwnerSlides:[],verifyArtifactToolImport:false,receiptPath:path.join(dir,'revised-validation.json')});
console.log(JSON.stringify({finalPath:result.finalPath,sha:result.finalSha256,bytes:result.byteCount}));
