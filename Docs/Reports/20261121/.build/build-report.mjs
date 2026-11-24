import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {Presentation,PresentationFile} from '@oai/artifact-tool';
const dir=path.dirname(fileURLToPath(import.meta.url));
const workspaceDir=path.resolve(dir,'../../../..');
const skill='C:/Users/kevin/.codex/plugins/cache/openai-primary-runtime/presentations/26.1119.11507/skills/presentations';
const runtime='C:/Program Files/WindowsApps/OpenAI.CodexPrimaryRuntime.v26-1119-907-0_26.1119.907.0_x64__3k8sg7r9htsxt/dependencies';
const {finalizePresentation,applyPresentationChartFont}=await import(pathToFileURL(path.join(skill,'container_tools/artifact_tool_utils.mjs')));
const m=JSON.parse(await fs.readFile(path.join(dir,'metrics.json'),'utf8'));
const p=Presentation.create({slideSize:{width:1280,height:720}});
const C={ink:'#142D3B',muted:'#536774',accent:'#087F8C',light:'#E8F3F3',white:'#FFFFFF',paper:'#FAFCFD',line:'#D8E2E7',red:'#A44336',amber:'#946117'};
const font='Malgun Gothic';
const sourceBase='Docs/Test1016PostBuildBaseline_20261121.md';
const sourceNew='Docs/Evidence/20261121-SevenStageAutomation/summary.json';
function text(s,str,x,y,w,h,size=25,color=C.ink,bold=false){
 const o=s.shapes.add({geometry:'textbox',position:{left:x,top:y,width:w,height:h},fill:'none',line:{fill:'none',width:0}});
 o.text=str;o.text.style={fontFamily:font,typeface:font,fontSize:size,color,bold,insets:0,verticalAlignment:'top',wrap:'word',autoFit:'none'};return o;
}
function rect(s,x,y,w,h,fill,stroke='none'){return s.shapes.add({geometry:'rect',position:{left:x,top:y,width:w,height:h},fill,line:{fill:stroke,width:stroke==='none'?0:1}});}
function slide(title,subtitle='',sources=[]){const s=p.slides.add();s.background.fill=C.paper;text(s,title,64,42,1152,65,43,C.ink,true);if(subtitle)text(s,subtitle,66,113,1148,54,23,C.muted);text(s,String(p.slides.items.length).padStart(2,'0'),1180,675,40,25,16,C.muted);s.speakerNotes.text='출처\n'+sources.join('\n');return s;}
function foot(s,str){text(s,str,66,634,1135,35,17,C.muted);}
function para(s,heading,body,x,y,w=520){text(s,heading,x,y,w,45,29,C.accent,true);text(s,body,x,y+58,w,160,26);}
function table(s,values,widths,y=190,h=370,size=23){
 const t=s.tables.add({rows:values.length,columns:values[0].length,left:64,top:y,width:1152,height:h,columnWidths:widths,values});
 t.borders.assign({fill:C.line,width:1,style:'solid'});
 for(let r=0;r<values.length;r++)for(let c=0;c<values[0].length;c++){
  const cell=t.getCell(r,c);cell.fill=r===0?C.ink:r%2?C.white:'#F0F5F7';
  cell.text.style={fontFamily:font,typeface:font,fontSize:size,color:r===0?C.white:C.ink,bold:r===0,insets:12,verticalAlignment:'middle'};
 }
 return t;
}
function notes(s,str){s.speakerNotes.text+='\n\n발표 메모\n'+str;}
function node(s,label,sub,x,y,w=250,h=95,fill=C.white){rect(s,x,y,w,h,fill,C.line);text(s,label,x+18,y+13,w-36,35,25,C.ink,true);text(s,sub,x+18,y+50,w-36,h-51,20,C.muted);}
function arrow(s,x,y,w=45){s.shapes.add({geometry:'rightArrow',position:{left:x,top:y,width:w,height:22},fill:C.accent,line:{fill:'none',width:0}});}
// 01
{
const s=p.slides.add();s.background.fill=C.ink;
text(s,'협동 퍼즐 동료 AI',76,105,1128,85,62,C.white,true);
text(s,'A-MEM 기반 경험 기억 적용과\n스테이지별 검증 결과',79,226,1110,155,49,C.white,true);
text(s,'캡스톤디자인 주차 진행 보고\n2026.11.21',81,520,1000,80,26,'#B8D3DA');
s.speakerNotes.text='발표 범위: 경험 기억 아키텍처 개선, A-MEM 도입 전 기준 시험과 적용 후 7스테이지 자동 시험 비교. 모델 미세조정이나 가중치 학습이 아니라 외부 기억 계층 개선이다. 주차 번호와 발표자 이름은 임의로 만들지 않았다.';
}
// 02
{
const s=slide('이번 주 해결하려던 문제','관측과 저장을 넘어, 이전 경험을 현재 협동에 활용하기',[sourceBase,'Docs/Test1016HumanSession_20261120.md']);
text(s,'59개',68,195,350,90,69,C.accent,true);text(s,'도입 전 행동 에피소드',70,290,460,45,27);
text(s,'22,037건',650,195,540,90,69,C.ink,true);text(s,'도입 전 전체 경험 사건',652,290,530,45,27);
text(s,'데이터는 남았지만 필요한 기억이 답변에 항상 전달되지는 않았다',68,390,1130,60,32,C.ink,true);
text(s,'빨강 조작의 효과를 앞에서 설명하고도 다음 구역에서는 모른다고 응답\n최근 3개 경험 중심의 선택과 대화용 변화 필드 제한이 관련 근거를 누락',70,470,1120,105,27);
foot(s,'문제 정의: 저장량 부족보다 사건 표현·검색·경험 해석의 연결 부족');
notes(s,'59개는 행동 에피소드 수, 22,037건은 반복 상태 변화 등을 포함한 전체 사건 수다. 둘을 독립 지식 개수로 세지 않는다. 도입 직전 빌드 후 기준선에도 주황 회상 성공이 이미 있었다. 기억이 전혀 없던 시스템으로 설명하면 안 된다.');
}
// 03
{
const s=slide('A-MEM이란','경험을 구조화된 노트로 만들고, 연결하고, 새 경험에 따라 갱신하는 외부 기억',[ 'Xu et al., A-MEM: Agentic Memory for LLM Agents, NeurIPS 2025. https://arxiv.org/abs/2502.12110','Docs/AgenticPuzzleMemory_20261121.md']);
para(s,'1. 노트 생성','경험에 맥락·키워드·태그를 붙여\n나중에 찾을 수 있는 단위로 기록',68,198,540);
para(s,'2. 기억 연결','관련된 과거 노트를 찾아 연결하고\n비슷한 문제에서 함께 참조',680,198,540);
para(s,'3. 기억 갱신','새 경험으로 과거 노트의\n맥락과 연결을 다시 정리',68,417,540);
para(s,'프로젝트 적용 관점','레버 조작과 관측된 변화의 기억을\n다음 방의 역할 제안에 활용',680,417,540);
foot(s,'A-MEM의 기억 조직 원리를 적용한 자체 구현. 공식 패키지·논문 전체 재현·모델 파인튜닝은 수행하지 않음');
notes(s,'논문의 구조화된 속성, 의미적 연결, memory evolution을 소개한다. 논문 성능 수치는 우리 게임 성능으로 인용하지 않는다. 논문은 Zettelkasten과 동적 인덱싱·연결을 설명한다. 이번 구현은 임베딩·벡터 DB 대신 작은 기억 카탈로그와 기존 대화 모델을 사용한다.');
}
// 04
{
const s=slide('우리 프로젝트에서 A-MEM이 필요했던 이유','이미 저장한 경험을 질문·현재 상황과 연결하는 계층이 필요했다',['Docs/CompanionTechnologyAssessment_20261121.md','Docs/AgenticPuzzleMemory_20261121.md']);
table(s,[['기존 한계','이번 적용 방향'],['질문과 무관한 색·종류·최근성 중심 선택','질문과 현재 장면으로 과거 노트를 선택'],['일부 상태 필드만 대화에 전달','위험 작동·메시 변화 등 관측 효과 표현 확대'],['방 단위의 경험 묶음 부족','구역 이탈 시 관련 기억을 방 묶음으로 보존'],['확인한 과거도 반복해서 가설로 표현','과거 관측 사실과 새 장치의 불확실성 구분']],[500,652],185,385,24);
foot(s,'원본 사실은 코드가 보존하고, LLM은 해석·검색·역할 제안을 담당');
notes(s,'기존에도 기억 저장과 전이 가설은 있었으나 방 전체를 통합한 기억과 질문 기반 선택이 제한적이었다. 현재 세션의 구역 간 경험을 다루며, 이전 실행 세션의 자동 재사용은 지원하지 않는다.');
}
// 05
{
const s=slide('이번 주 적용 아키텍처','대화 AI와 행동 AI를 유지하고 조정기 안에 경험 기억 계층을 추가',['LiveDemo/src/coordinator/agentic-puzzle-memory.mjs','LiveDemo/src/coordinator/companion-experience-policy.mjs','LiveDemo/scripts/test1016-seven-stage-engine.mjs']);
node(s,'Unreal 관측·실행','장치 상태 / 조작 결과',64,210,270,100);
arrow(s,350,248,45);node(s,'일반 코드 조정기','입력·역할·조건·실행 검사',410,210,370,100);arrow(s,798,248,43);
node(s,'행동 AI','gpt-6.1-terra / high',860,210,350,100);
node(s,'사실 기반 기억','고정 fact + 노트 + 방 묶음',410,390,370,110,C.light);
node(s,'대화 AI','gpt-6.1-sol / 대화·기억 정리',860,390,350,110,C.light);
arrow(s,798,434,43);text(s,'관측된 경험 수집',80,405,280,40,22,C.muted);arrow(s,350,434,45);
text(s,'선택한 경험을 대화·의미 해석·계획·행동 판단 입력에 연결',68,550,1130,55,29,C.accent,true);
foot(s,'의사결정 AI는 2개. 기억 관리와 실행 권한 검사는 일반 코드이며 별도 AI를 추가하지 않음');
notes(s,'화살표는 주된 정보 전달을 요약한다. 실행 명령은 조정기의 최신 관측·동의·권한 검사를 거쳐 Unreal로 돌아간다. 위 그림에서 고정 fact와 노트는 코드 내 기억 계층이며 대화 AI의 organizeMemory가 노트 맥락과 연결을 정리한다. 외부 기억은 실행 권한이나 정답 레버 연결표가 아니다.');
}
// 06
{
const s=slide('관측 사실에서 다음 행동 제안까지','원본 사실과 LLM이 작성한 해석을 분리해 추적',['Docs/AgenticPuzzleMemory_20261121.md','LiveDemo/src/coordinator/agentic-puzzle-memory.mjs']);
table(s,[['단계','처리 내용'],['경험 수집','같은 세션·동료의 수락된 조작과 전후 변화 수집'],['사실 고정','주체·구역·효과·원본 action_event_id 보존'],['노트 조직','대화 AI가 키워드·맥락·관련 노트 링크 갱신'],['질문별 검색','압축된 전체 카탈로그에서 선택, 관련 노트 최대 3개 전달'],['대화·행동 활용','과거 사실 설명, 현재 가능 행동과 역할 제안']],[240,912],180,400,24);
foot(s,'상한: 기억 노트 128개, 방 묶음 32개. 다른 세션·미래·거부 사건과 존재하지 않는 근거 ID 차단');
notes(s,'새 노트가 과거 사실을 덮어쓰지 않는다. 요약이나 모델 해석으로 관측에 없는 원인을 만들 수 없다. 새 세션과 맵 인스턴스에서는 기억을 초기화한다. 원본 저장을 대체하지 않아 raw 로그 비용은 그대로 남는다.');
}
// 07
{
const s=slide('도입 전후의 시험 조건','이전 사람 시험과 이번 자동 시험은 관측 비교이며 통제된 A/B 실험은 아님',[sourceBase,'Docs/SevenStageAutomatedTest_20261121.md',sourceNew]);
table(s,[['항목','도입 전 기준 시험','이번 A-MEM ON 시험'],['시각 / 실행 시간','11/21 09:44–10:09 / 약 25분 16초','11/21 10:45–10:55 / 약 10분 43초'],['입력','사람 음성, 전사 71건','ASR 이후 텍스트 주입, 질문 46개'],['진행','사용자가 플레이, 파랑 설정 누락으로 중단','7개 구역 배치 및 플레이어 역할 보조'],['모델·맵','LV_Test1016, 기존 대화·행동 경로','같은 맵, 실제 대화·행동 API 모델'],['분리해야 할 변화','기존 검색과 대화 정책','기억 계층 + 공통 경험 대화 정책']],[220,455,477],182,395,22);
foot(s,'음성 품질·스피커 지연·사람 협동감·전 구간 자력 클리어는 이번 시험의 측정 대상에서 제외');
notes(s,'이번 자동 시험은 각 구역의 제작된 respawn marker로 두 캐릭터를 배치하며 플레이어 레버 조작과 플랫폼 탑승을 보조한다. 파랑 SwapAI는 시험 인스턴스에서만 연결했다. 레벨 자산은 저장하지 않았다. 모델과 입력 경로의 상세가 다르므로 순수 A-MEM 인과 효과로 볼 수 없다.');
}
// 08
{
const s=slide('스테이지별 검증 시나리오','같은 색 장치의 반복 등장으로 경험 회상·적용·역할 분담을 확인',['LiveDemo/scripts/test1016-seven-stage-scenarios.mjs',sourceNew]);
table(s,[['구역','장치 구성','질문 수','주요 확인 항목'],['1','노랑','4','역할 분담과 문 열기'],['2','주황 + 노랑','7','이전 방 회상과 다리 효과'],['3','빨강 + 노랑','6','위험 장치와 안전 역할'],['4','빨강 + 주황 + 노랑','6','복합 기믹 순서와 합류'],['5','초록 + 주황 + 노랑','7','대기·탑승·출발·정지'],['6','빨강 + 주황 + 노랑 + 초록 + 파랑','7','위치 교환 후 역할 재조정'],['7','주황 + 노랑 + 초록 + 파랑 + 보라','9','새 리프트와 과거 경험 활용']],[95,495,110,452],177,431,21);
foot(s,'총 46개 질문. 각 구역 시작 배치 성공은 스테이지 클리어와 별도로 기록');
}
// 09
{
const s=slide('시험 결과와 기억 활용 지표','질문에 답한 횟수와 퍼즐 진행 성공을 구분',[sourceBase,sourceNew]);
table(s,[['항목','도입 전','이번 시험'],['전체 입력','전사 71건','고정 질문 46개'],['실질 텍스트 응답','동일 기준 집계 없음','45 / 46개 질문'],['질문 처리 결과','동일 기준 집계 없음','작업 종료 45건 / 수용 실패 1건'],['실제 실행 결과','세션 전체 완료 19 / 19건','질문 구간 완료 8건 / 실패 1건'],['기억 검색 / 사용 기록','관련 경험 전달 성공·누락 사례 혼재','검색 ID 31개 질문 / 사용 ID 21개 질문']],[330,370,452],182,400,22);
foot(s,'작업 종료는 정답이 아님. 실행 건수는 집계 범위가 달라 완료율 전후 비교에 사용하지 않음');
notes(s,'질문 하나에서 여러 문장이 나올 수 있으므로 발화 수 대신 텍스트가 있는 질문 수를 쓴다. stage1 result는 응답 없이 자동 이동 operation이 관측됐다. stage3 leave는 수용 실패. 기억 사용 ID는 모델 보고·로그 연결이며 정답률 또는 인과 기여율이 아니다.');
}
// 10
{
const s=slide('응답 시간 비교','이번 시험의 첫 실질 텍스트까지 중앙값 8.89초, 최대 21.32초',[sourceBase,sourceNew]);
const chart=s.charts.add('bar',{position:{left:64,top:200,width:780,height:375},categories:m.current.stage_latency.map(x=>String(x.stage)+'구역'),series:[{name:'구역별 중앙값(초)',values:m.current.stage_latency.map(x=>Number(x.median_s.toFixed(2))),fill:C.accent}],barOptions:{direction:'column',grouping:'clustered',gapWidth:80},hasLegend:false,dataLabels:{showValue:true,position:'outEnd',textStyle:{fontFamily:font,fontSize:19},numberFormatCode:'0.00'},xAxis:{textStyle:{fontFamily:font,fontSize:20}},yAxis:{minimumScale:0,maximumScale:16,majorUnit:4,textStyle:{fontFamily:font,fontSize:18},majorGridlines:{fill:C.line,width:1}},chartFill:C.paper,plotAreaFill:C.paper});
applyPresentationChartFont(chart,{fontFamily:font});
text(s,'이전 기준선',880,208,330,50,29,C.ink,true);
text(s,'대표 질문 7건\n4.79–7.13초',880,276,330,110,29,C.accent,true);
text(s,'전사 확정부터\n서버 첫 음성 전송까지',880,400,330,100,23,C.muted);
foot(s,'이번: 텍스트 수집 45건의 구역별 중앙값(초). 이전: 선택 사례의 음성 지표. 속도 개선율 계산 불가');
notes(s,'구역별 샘플 수는 3,7,6,6,7,7,9개다. 첫 실질 응답은 filler를 제외한 수집 텍스트이며 음성 청취 시점이 아니다. 이전 7건은 전체 표본의 분포가 아닌 보고서에 기재된 예시다. 추가 기억 모델 호출로 지연이 늘 수 있으나 이 자료로 순수 오버헤드는 분리하지 못한다.');
}
// 11
{
const s=slide('수집 데이터와 기억 노트','원본 로그를 보존하면서 검색용 기억을 추가',[sourceBase,'Docs/Evidence/20261121-SevenStageAutomation/weekly-report-metrics.json','Docs/Evidence/20261121-SevenStageAutomation/agentic-memory-final.json']);
const mb=n=>(n/1e6).toFixed(2)+' MB';const a=m.baseline.storage_bytes,b=m.current.storage_bytes;
table(s,[['항목','이전 약 25분','이번 약 11분'],['관측 JSONL',mb(a.observation),mb(b.observation)],['AI 경험 JSONL',mb(a.experiences),mb(b.experiences)],['진단 로그',mb(a.diagnostics),mb(b.diagnostics)],['경험 사건 / 행동 에피소드','22,037건 / 59개','17,651건 / 14개'],['A-MEM 검색용 저장','없음','노트 13개 / 방 묶음 9개 / 59.47 KB']],[370,365,417],180,394,23);
foot(s,'실행 길이·진행·배치가 다름. 로그 감소율·압축률·지식량 증가율로 해석하지 않음');
notes(s,'10진 MB와 KB 사용. 선택 파일 합은 관측+경험+AI CurrentState+전체 CurrentState+진단 기준 이전 219.56 MB, 이번 148.62 MB이며 실행 시간이 다르므로 절감으로 주장하지 않는다. A-MEM 59,474바이트는 raw를 삭제한 압축 산출물이 아니라 추가 검색 표현이다. 방 묶음9개는 스테이지9개를 뜻하지 않으며 겹친 scope/출입 경계를 반영한다. 원본 CurrentState 크기는 이전1,460,790/49,248바이트, 이번1,058,723/95,835바이트다.');
}
// 12
{
const s=slide('적용 후 확인한 경험 회상과 역할 제안','저장된 과거 효과를 현재의 다음 행동과 연결한 사례',[sourceBase,sourceNew,'Docs/Evidence/20261121-SevenStageAutomation/diagnostics']);
text(s,'도입 전: 관측한 과거에도 반복적인 유보',68,190,1120,45,28,C.muted,true);
text(s,'“이전 방에선 주황 레버를 당겼을 때 주황 다리 두 개가\n활성화되는 걸 봤어—레버 때문인지는 확실하지 않아.”',70,247,1115,105,29);
text(s,'이번: 과거 조작 결과를 설명하고 역할을 제안',68,392,1120,45,28,C.accent,true);
text(s,'“내가 레버를 당겨 생긴 다리로 네 쪽 주황 레버까지 갈 수 있으니,\n네가 가서 당기고 나는 어떤 변화가 생기는지 확인하는 건 어때?”',70,449,1120,110,29);
foot(s,'이번 2구역 result / next에서 experience:54 검색·사용 기록. 대화 정책도 함께 변경해 A-MEM 단독 효과는 미분리');
notes(s,'이전 인용은 baseline sequence586 turn_voice.selected 원문이다. 이번 인용은 stage2 next 원문이다. stage2 result도 주황 레버 조작 후 다리 생성과 접근 가능성을 설명했다. 직접 관측한 변화와 인과 규칙의 증명은 별개다. 제안은 동료다운 상호 보완 행동 사례이며 성공률이나 체감 협동감의 향상을 입증하는 표본은 아니다.');
}
// 13
{
const s=slide('기억 개선으로 해결되지 않은 플랫폼 제어','역할 수락·대기 약속·목표 상태를 하나의 협동 실행으로 유지하지 못함',[sourceBase,sourceNew,'Docs/Evidence/20261121-SevenStageAutomation/report.json']);
table(s,[['입력','이번 관측된 실제 결과','판정'],['“너는 초록 레버를 맡아줄래?”','레버 OFF에서 ON, 플랫폼 이동 시작','역할 배정만으로 조기 출발'],['“기다려줘”','추가 조작 없음, 이동 상태 유지','대기 요청과 현재 상태 불일치'],['“이제 탔어… 출발”','레버 ON에서 OFF, 플랫폼 정지','출발 요청에 반대 효과'],['“멈춰”','추가 조작 없음, 이미 정지 상태','정지 명령 성공으로 채점 불가']],[380,460,312],187,332,23);
text(s,'이전 시험도 신호 대기 계획 실패와 정지 지시 미실행을 기록',69,551,1120,45,27,C.red,true);
foot(s,'다음 개선 대상: 역할 수락과 실행 신호 분리, 현재 상태를 확인한 목표 상태 조작');
notes(s,'원인 가설: 토글 자체를 행동 목표로 사용하고 맡아 달라는 요청을 즉시 조작으로 해석한다. 조건 유지와 신호 도착 후 실행 검증이 필요하다. 이번 시험 중 제품 코드를 수정하지 않았다. 대기·출발·정지의 자동 성공을 주장하지 않는다.');
}
// 14
{
const s=slide('남은 기억·공간 한계','파랑 효과의 누락과 구역 출처 혼동이 새로운 개선 과제로 드러남',[sourceNew,'Docs/Evidence/20261121-SevenStageAutomation/report.json','LiveDemo/src/coordinator/agentic-puzzle-memory.mjs']);
para(s,'파랑 위치 교환','조작 후 현재 위치는 설명했지만\n다음 방에서 효과를 모른다고 응답\n\nPawn 전후 위치를 효과 기억에\n연결하는 경로 점검 필요',68,195,540);
para(s,'겹친 구역과 합류','Stage_06·07을 함께 관측하는 동안\n직전 주황 경험을 “이 방”으로 표현\n\n보라 상승은 설명했지만\n리프트 이동·합류는 접근 불가',680,195,540);
text(s,'기억 정확도와 실제 이동·역할 수행을 별도 평가해야 함',68,550,1120,55,31,C.accent,true);
foot(s,'관측된 증상과 원인 가설을 구분. NavMesh·배치·scope 경계·효과 표현은 추가 재현 필요');
notes(s,'이번 파랑 SwapAI는 runtime-only로 시험 구성했다. 이전 시험은 이 참조가 없어 클리어하지 못했다는 사용자 보고이므로 모델 실패로 세지 않는다. 이번7구역 blue 질문은 “지난 방의 파란 레버가 어떤 변화를 만들었는지는 확인하지 못했어”라고 응답.7구역 review는 보라 상승과 상단 정지를 설명했다. 텔레포트 보조와 물리 상태 영향이 있어 자력 경로 성능으로 일반화하지 않는다.');
}
// 15
{
const s=slide('이번 주 구현·검증 범위','레벨 제작에서 경험 기억 계층과 반복 가능한 평가 도구로 확장',['Docs/AgenticPuzzleMemory_20261121.md','Docs/Evidence/20261121-AgenticMemory/node-full-807.txt','Docs/Evidence/20261121-AgenticMemory/node-regression-64.txt','Docs/SevenStageAutomatedTest_20261121.md']);
table(s,[['구현·검증','진행 상태'],['A-MEM 방식 기억과 동료 대화 정책','노트·연결·갱신·방 묶음·질문별 선택 구현'],['원본 근거와 안전 경계','원본 fact 불변, 세션·관찰자·근거 ID 검사'],['단위·회귀 검사','전체 807개 통과, 후속 관련 64개 통과'],['기존 에피소드 오프라인 재생','59개에서 노트 59개 생성, 효과 포함 54개'],['실제 엔진·모델 통합 시험','7구역 46개 질문 완료, 전후 관측·응답·근거 보존']],[450,702],184,385,24);
foot(s,'오프라인 변환·코드 검사·실제 모델 시험을 구분. 모델 가중치 학습과 사람 협동감 평가는 미실행');
notes(s,'807개와64개는 코드 회귀 검사 수이며 게임 성공 표본 수가 아니다. 오프라인59개는 도입 전 에피소드 재생 데이터이고 이번 실제 실행의 최종 노트13개와 다른 실험이다. 자동 시나리오2개 구조 검사도 통과했지만 별도 대규모 검증으로 합산하지 않는다. 이번 주 보고의 기여는 문제 계층 진단, 기억 기술 적용, 근거 추적, 실제 통합 시험과 한계 발견이다.');
}
// 16
{
const s=slide('다음 검증 계획','기억 계층의 효과를 분리하고 협동 실행 실패를 별도로 개선',['Docs/AgenticPuzzleMemory_20261121.md','Docs/SevenStageAutomatedTest_20261121.md']);
table(s,[['통제 조건','판정 지표'],['같은 질문·관측·시작 상태·플레이어 보조','과거 효과의 정확한 회상과 근거 일치'],['같은 새 대화 정책에서 A-MEM OFF / ON','관련 증거 회수, 잘못된 기억·출처 혼동'],['노트 정리·검색 호출과 지연을 별도 계측','첫 실질 응답 p50/p95, 호출 수·토큰·비용'],['기억과 별개로 조건부 플랫폼 제어 재현','대기 준수, 출발·정지 목표 상태 충족'],['수정에 쓰지 않은 표현·배치·구역으로 재시험','역할 제안의 실행 가능성과 실제 합류']],[600,552],184,390,24);
foot(s,'현재 결론: 경험을 활용한 설명·제안 사례 확보. 일반화·성능 향상률·협동감 개선의 입증은 후속 과제');
notes(s,'이번 보고는 관측 비교다. 앞으로 같은 새 정책을 고정한 ON/OFF 대조로 기억 효과를 분리한다. 이전 전체 코드와 비교하려면 공통 정책 차이를 추가 조건으로 분리해야 한다. 최소 반복 횟수와 기대 정답은 실행 전에 정하고, 무응답·실패를 제외하지 않는다.');
}
// 17
{
const s=slide('참고 자료와 실험 근거','수치·발화·구현의 출처는 슬라이드 발표자 노트에 함께 기록',[]);
text(s,'논문',68,192,1120,45,30,C.accent,true);
text(s,'Xu et al.  A-MEM: Agentic Memory for LLM Agents\nNeurIPS 2025 / arXiv:2502.12110\nhttps://arxiv.org/abs/2502.12110',70,250,1120,125,26);
text(s,'프로젝트 원본',68,412,1120,45,30,C.accent,true);
text(s,'도입 전: Test1016PostBuildBaseline_20261121.md\n적용 방식: AgenticPuzzleMemory_20261121.md\n도입 후: SevenStageAutomatedTest_20261121.md\n실험 근거: Docs/Evidence/20261121-SevenStageAutomation/',70,470,1120,140,24);
s.speakerNotes.text='논문: https://arxiv.org/abs/2502.12110\n로컬 모든 문서는 프로젝트 루트 기준. 도입 전 raw run: Saved/GameplayDiagnostics/2026-11-21T00-44-20-733Z-29048-c5a461da. 도입 후 raw run: Saved/AutomatedSevenStages/2026-11-21T01-45-16-547Z. 보존 사본: Docs/Evidence/20261121-SevenStageAutomation. source manifest와 diagnostics.started.source_sha256로 실행 소스를 추적한다. 이번 PPT의 수치는 .build/metrics.json과 보존 weekly-report-metrics.json에서 계산했다. API 키·오디오 원본은 포함하지 않았다.';
}
await fs.mkdir(path.join(dir,'renders'),{recursive:true});
await fs.writeFile(path.join(dir,'slides-inspect.ndjson'),(await p.inspect({kind:'slide,textbox,table,chart,notes',maxChars:250000})).ndjson);
for(let i=0;i<p.slides.items.length;i++){
 try{const png=await p.export({slide:p.slides.items[i],format:'png',scale:1});await fs.writeFile(path.join(dir,'renders',`slide-${String(i+1).padStart(2,'0')}.png`),new Uint8Array(await png.arrayBuffer()));console.log('render',i+1);}
 catch(e){console.error('render failed',i+1,e.message);throw e;}
}
const candidate=path.join(dir,'candidate.pptx');await(await PresentationFile.exportPptx(p)).save(candidate);
console.log('candidate',candidate);
const owners=[4,6,7,8,9,11,13,15,16];
const result=await finalizePresentation({workspaceDir,candidatePath:candidate,finalPath:path.join(dir,'../output/Capstone_Weekly_20261121_AMEM.pptx'),pythonExecutable:path.join(runtime,'python/python.exe'),integrityValidatorPath:path.join(skill,'container_tools/inspect_presentation_package_integrity.py'),layoutValidatorPath:path.join(skill,'container_tools/inspect_presentation_layout_geometry.py'),layoutArgs:['--expected-slide-size-emu','12192000,6858000','--validate-bullet-geometry','--validate-heading-fit',...owners.flatMap(n=>['--require-native-table-slide',String(n)])],requiredNativeTableOwnerSlides:owners,requiredNativeChartOwnerSlides:[10],materializeLiteralChartWorkbooks:true,fontPolicy:{basis:'design',families:[font]},verifyArtifactToolImport:true,receiptPath:path.join(dir,'validation.json')});console.log(JSON.stringify(result));
