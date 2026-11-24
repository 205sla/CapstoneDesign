import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {PresentationFile,FileBlob} from '@oai/artifact-tool';
const dir=path.dirname(fileURLToPath(import.meta.url));
const candidate=path.join(dir,'revised-with-evidence-candidate.pptx');
const p=await PresentationFile.importPptx(await FileBlob.load(candidate));
const out=path.join(dir,'revised-native-final');await fs.mkdir(out,{recursive:true});
for(let i=0;i<p.slides.items.length;i++){const blob=await p.export({slide:p.slides.items[i],format:'png',scale:1});await fs.writeFile(path.join(out,`slide-${i+1}.png`),new Uint8Array(await blob.arrayBuffer()));}
await fs.writeFile(path.join(dir,'revised-native-inspect.ndjson'),(await p.inspect({kind:'slide,textbox,table,image,notes',maxChars:200000})).ndjson);
const skill='C:/Users/kevin/.codex/plugins/cache/openai-primary-runtime/presentations/26.1119.11507/skills/presentations';
const runtime='C:/Program Files/WindowsApps/OpenAI.CodexPrimaryRuntime.v26-1119-907-0_26.1119.907.0_x64__3k8sg7r9htsxt/dependencies';
const {finalizePresentation}=await import(pathToFileURL(path.join(skill,'container_tools/artifact_tool_utils.mjs')));
const owners=[2,5,6,8,9,10,11,12];
const r=await finalizePresentation({workspaceDir:path.resolve(dir,'../../../..'),candidatePath:candidate,finalPath:path.resolve(dir,'../output/Capstone_Weekly_20261121_Revised_Visuals.pptx'),pythonExecutable:path.join(runtime,'python/python.exe'),integrityValidatorPath:path.join(skill,'container_tools/inspect_presentation_package_integrity.py'),layoutValidatorPath:path.join(skill,'container_tools/inspect_presentation_layout_geometry.py'),layoutArgs:['--expected-slide-size-emu','12192000,6858000','--validate-heading-fit',...owners.flatMap(n=>['--require-native-table-slide',String(n)])],requiredNativeTableOwnerSlides:owners,requiredNativeChartOwnerSlides:[],verifyArtifactToolImport:true,receiptPath:path.join(dir,'revised-final-validation.json')});
console.log(JSON.stringify({finalPath:r.finalPath,sha:r.finalSha256,bytes:r.byteCount,import:r.firstPartyImport}));
