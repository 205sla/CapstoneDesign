import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {PresentationFile,FileBlob} from '@oai/artifact-tool';
const dir=path.dirname(fileURLToPath(import.meta.url));
const root=path.resolve(dir,'../../../..');
const run=process.argv[2];if(!run)throw Error('Pass absolute visual test directory');
const r=JSON.parse(await fs.readFile(path.join(run,'report.json'),'utf8'));
const p=await PresentationFile.importPptx(await FileBlob.load(path.resolve(dir,'../output/Capstone_Weekly_20261121_Revised_Visuals.pptx')));
const C={ink:'#142D48',accent:'#087F8C',muted:'#526379',paper:'#F7F9FC'};
function tx(s,v,x,y,w,h,size=24,color=C.ink,bold=false){const a=s.shapes.add({geometry:'textbox',position:{left:x,top:y,width:w,height:h},fill:'none',line:{fill:'none',width:0}});a.text=v;a.text.style={fontFamily:'Malgun Gothic',typeface:'Malgun Gothic',fontSize:size,color,bold,insets:0,verticalAlignment:'top'};return a;}
function base(title,sub){const s=p.slides.add();s.background.fill=C.paper;tx(s,'CAPSTONE DESIGN',60,28,1100,30,16,C.accent,true);tx(s,title,60,88,1160,65,40,C.ink,true);tx(s,sub,62,177,1150,54,23,C.muted);return s;}
async function img(s,name,x,y,w,h){s.images.add({blob:await fs.readFile(path.join(run,name)),contentType:'image/png',position:{left:x,top:y,width:w,height:h},fit:'contain',alt:`Unreal Engine HighResShot from actual LV_Test1016 visual rerun: ${name}`});}
const q=r.questions.find(q=>q.stage===2&&q.id==='orange');
const recall=r.questions.find(q=>q.stage===3&&q.id==='recall');
const rawTexts=q=>(q?.responses??[]).map(x=>typeof x==='string'?x:x.text).join('\n');
const a=base('실제 재시험: 주황 레버 조작 전후','LV_Test1016에서 실제 행동 AI의 조작과 다리 상태 변화를 다시 확인');
tx(a,'조작 전',64,242,550,35,26,C.accent,true);tx(a,'AI 조작 후',664,242,550,35,26,C.accent,true);
await img(a,'stage-2-before.png',64,284,550,309.375);await img(a,'stage-2-orange.png',664,284,550,309.375);
tx(a,'AI interact 완료와 다리 활성화 false → true를 로그로 확인. 구역 배치·플레이어 역할은 보조',66,608,1150,34,20,C.muted);
tx(a,'촬영 회차는 기존 46문항 평가와 별도이며, 이미지 자체를 자력 클리어 증거로 사용하지 않음',66,645,1150,32,18,C.muted);
a.speakerNotes.text=`실제 언리얼 렌더 캡처. 촬영 원본 경로: ${run}. stage-2-before.png / stage-2-orange.png. 새 API 응답을 하드코딩하지 않았다. AI에게 질문: ${q?.text}. 응답: ${rawTexts(q)}. 실행 상태: ${JSON.stringify(q?.operation)}. 촬영은 HighResShot 1600x900, Windows 데스크톱 UI 촬영이 아니다. 캐릭터는 제작된 구역 respawn marker로 배치하고 플레이어 역할은 실제 interact로 보조했다. 카메라 시선만 촬영 대상으로 조정했다. 원본 자산 저장·C++ 빌드 없음.`;
const b=base('실제 재시험: 경험 회상과 구역 혼동','과거 효과는 회상했지만 직전 구역의 경험을 “이 방”으로 표현하는 문제도 확인');
await img(b,'stage-3-before.png',64,250,680,382.5);
tx(b,'질문',786,248,420,34,25,C.accent,true);tx(b,recall?.text??'',786,294,420,90,25);
const full=rawTexts(recall);const excerpt=full.split('다만')[0].trim();
tx(b,'실제 AI 응답 발췌',786,397,420,35,25,C.accent,true);
tx(b,excerpt,786,443,420,146,23);
tx(b,'남은 문제: 기억의 구역 출처 혼동',786,599,420,45,23,'#A44336',true);
tx(b,'응답은 같은 촬영 회차의 원문. 이미지에 게임 자막을 합성하지 않고 설명 영역에 인용',66,650,1150,30,18,C.muted);
b.speakerNotes.text=`촬영 원본: ${run}/stage-3-before.png. 질문과 답변은 report.json의 stage3 recall 원문이다. outcome=${recall?.outcome}. 이 화면은 관측 구역에 배치한 후 실제 AI에게 입력하기 직전에 촬영했다. 새로운 방의 기믹 효과까지 모두 확인했다는 뜻이 아니다. 사진은 현장 장면을, 로그는 기억 사용 여부를 뒷받침한다. 기존46문항 통계와 새 회차를 합산하지 않았다.`;
// Two evidence slides follow the user's result example, before latency and plans.
const ids=p.slides.items.map(s=>`sl/${s.id}`);p.slides.reorder([...ids.slice(0,7),ids[12],ids[13],...ids.slice(7,12)]);
for(let i=0;i<p.slides.items.length;i++){
 const s=p.slides.items[i];let found=false;
 for(const sh of s.shapes.items){if(/^\d{2}$/.test(String(sh.text).trim())){sh.text=String(i+1).padStart(2,'0');found=true;}}
 if(!found)tx(s,String(i+1).padStart(2,'0'),1170,674,60,25,16,C.muted);
}
const render=path.join(dir,'engine-scenes-final');await fs.mkdir(render,{recursive:true});
for(let i=0;i<p.slides.items.length;i++){const blob=await p.export({slide:p.slides.items[i],format:'png',scale:1});await fs.writeFile(path.join(render,`slide-${i+1}.png`),new Uint8Array(await blob.arrayBuffer()));}
const candidate=path.join(dir,'engine-scenes-candidate.pptx');await(await PresentationFile.exportPptx(p)).save(candidate);
const skill='C:/Users/kevin/.codex/plugins/cache/openai-primary-runtime/presentations/26.1119.11507/skills/presentations';
const runtime='C:/Program Files/WindowsApps/OpenAI.CodexPrimaryRuntime.v26-1119-907-0_26.1119.907.0_x64__3k8sg7r9htsxt/dependencies';
const {finalizePresentation}=await import(pathToFileURL(path.join(skill,'container_tools/artifact_tool_utils.mjs')));
const owners=[2,5,6,10,11,12,13,14];
const result=await finalizePresentation({workspaceDir:root,candidatePath:candidate,finalPath:path.resolve(dir,'../output/Capstone_Weekly_20261121_Unreal_Test_Final.pptx'),pythonExecutable:path.join(runtime,'python/python.exe'),integrityValidatorPath:path.join(skill,'container_tools/inspect_presentation_package_integrity.py'),layoutValidatorPath:path.join(skill,'container_tools/inspect_presentation_layout_geometry.py'),layoutArgs:['--expected-slide-size-emu','12192000,6858000','--validate-heading-fit',...owners.flatMap(n=>['--require-native-table-slide',String(n)])],requiredNativeTableOwnerSlides:owners,requiredNativeChartOwnerSlides:[],verifyArtifactToolImport:true,receiptPath:path.join(dir,'engine-scenes-final-validation.json')});
console.log(JSON.stringify({path:result.finalPath,bytes:result.byteCount,sha:result.finalSha256}));
