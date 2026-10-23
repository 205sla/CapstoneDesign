# 2026-09-30 조정기 검증 기록

**2026-10-21 관련 경험 검색 전달:** Node v24.19.0 전체 **139개 통과 / 0 실패**. [실행 로그](../../../Docs/Evidence/RelatedExperience20261021/node-tests.txt), [변경·BP 설정·시험 범위](../../../Docs/AgentVolumeMemory_20261016.md). 이전 방 에피소드의 모델 입력 전달, 후보 유지, 잘못된/중복/미래 기록 거절, 크기 제한·누락 수, 구형 계약 호환을 추가 확인했다. 실제 모델 응답·Unreal 게임은 실행하지 않았으며 C++ 수집/검색 시험은 작성만 했다. 첫 실행은 샌드박스의 localhost 연결 차단으로 실패해 허용된 로컬 통신 시험을 재실행했다. 설치 엔진 파일은 UE 5.8.2 / CL 56702186, 기준 Git HEAD는 `08663898048137d2a9a40e2e8e2e18a9515b34df`다. 사용자가 빌드한다.

**2026-10-16 AI별 Volume 관찰·기억:** Node v24.22.0 전체 회귀 **135개 통과 / 0 실패**, 계약 스키마 재생성. AI별 경험 전달, 전역 로그·initial_scene 우회 차단, 범위 밖 기억, 잘못된 context fallback 금지와 기억 객체 행동 후보 차단을 오프라인 모의 입력으로 확인했다. [구현·BP 설정·검증 범위](../../../Docs/AgentVolumeMemory_20261016.md), [실행 로그](../../../Docs/Evidence/AgentVolumeMemory20261016/node-tests.txt). 사용자 요청으로 이번 C++ 빌드·Unreal 네이티브 시험·실제 모델/Live 시험은 실행하지 않았다. 아래 과거 빌드 성공과 구분한다.

**최신 — 2026-10-08 I 키 패널:** [시험 범위·근거](PANEL_SHORTCUT_20261008.md). Editor/Game Win64 Development 빌드 성공, 실제 경민 맵 PIE 단축키 시험 1개와 기존 네이티브 3개 통과(패널 시험에 NavMesh 경고 1개), Node 117개, 기존 `-GPTLiveCoordinator -GPTLiveNoVoice` 실제 엔진 회귀 10개 통과. 일반 실행·첫 I 활성화·숨기기/복원·중복 방지·커서 복원·입력칸 보호·연결/자막 유지와 off 환경에서 자동 서버의 unreal 모드를 확인했다. NullRHI/키 주입 시험이며 화면 픽셀·사람 키보드/마이크·새 Live 유료 호출은 검증하지 않았다. 별도로 20:58 사용자 로그에서 수동 확정 2회와 발판 유지·문 통과 완료가 기록된 것을 확인했다. 팀원 원본/맵 변경 없음. 사용자 요청으로 이 시험본을 진단 로그·전사 수정과 함께 main 반영 대상으로 묶었다. 이하 게시/미검증 표기는 각 시험 당시 기준이다.

**최신 — 2026-10-08 긴 대화 뒤 요청 미접수 수정:** [실제 로그 원인·수정·재시험](VOICE_TRANSCRIPT_RETENTION_FIX_20261008.md). 사용자 Live 이벤트 **175개**를 같은 순서/시각으로 재생해 동일한 거절 **33회**를 재현했고, 발화 단위 보관 수정 후 **0회**, 요청 후보 생성·AI 응답 중 유지 확인. Node **117개 통과**. 실제 Live·Qwen·Unreal 시험 `transcript-retention-01`은 첫 요청 전 실제 전사 조각 **64개**를 넘긴 뒤 확정·이동/유지·취소·재요청·문 통과·완료/정상 종료까지 **9개 항목 통과**. 합성 음성·자동 확정/플레이어 입력이며 수정 후 사람 마이크/수동 확정 재검증은 남아 있다. 팀원 C++·맵 변경과 엔진 재빌드는 없다. 아래 113개는 로그 추가 당시 결과다.

**최신 — 2026-10-08 사람 플레이 진단 로그:** [구현·재현·사용법](DIAGNOSTICS.md). Node **113개 전부 통과**(기존 107 + 진단 6). 실제 로컬 native WebSocket/HTTP를 통해 모의 Live·모의 모델/게임의 확정→실행→종료 기록을 확인했고, 별도 실제 CLI 시험에서 강제 종료 전후 17개 레코드·13,508바이트가 같았다. 키/PCM 제외·파일 회전/상한·쓰기 실패 시 게임 유지도 검증했다. 이번에는 Live API·Qwen·Unreal·사람 마이크를 재시험하지 않았고 C++ 변경·재빌드·main 게시도 하지 않았다. 확정 후보 처리 규칙은 그대로다.

**최신 — 2026-10-08 Opus 5.5 검토 후 최종 코드:** [판정과 수정 기록](OPUS55_REVIEW_20261008.md). Node **107개**, 실제 Qwen+Unreal **24개**(`real-qwen-opus55-final`), 실제 Chrome/모의 Live **12개**, Unreal 네이티브 자동화 **3개**, Editor/Game Win64 Development 빌드가 통과했다. HTTP 중단·접속 실패·취소 경합·진행 알림·음성 재연결 실패를 수정 전후로 구분해 남겼다. 이번 새 수정의 Live API·사람 장치는 재시험하지 않았다.

**최신 — 2026-10-08 재검토의 두 문제 수정:** [시점 정보·문자 경계 수정](VIEW_CONTEXT_FIXES_20261008.md) 후 Node **96개**, 실제 Qwen+Unreal **24개**, Editor/Game Win64 Development 빌드를 통과했다. 실행 중 시점 변화는 허용하고 대상 비활성·이동·후보 재등장 시 오래된 명령은 거부했다. 이번 Live API·사람 장치 시험은 미실행이며 아래 음성 8개는 앞선 결과다.

**최신 — 2026-10-08 키 갱신 후:** [실제 Live 음성 재시험](LIVE_GAMEPLAY_TEST.md) 8개 항목, Node 92개, 실패 입력 등을 사용한 실제 Qwen 재현 3개 통과. 음성 유지·대화·취소·재지시·문 통과·완료 안내·정상 종료를 확인했다. 한국어 합성 음성과 자동 게임 입력을 사용했으며 사람 마이크·청취는 미검증이다. 아래 89/19/5와 401은 앞선 시험 당시 결과다.

앞선 검토 후 수정 결과는 [2026-10-08 검토 후 조정기 수정](REVIEW_FIXES_20261008.md)을 따른다. 우리 코드에서 세션 수명·취소·전사 순서·동기 ACK와 시험 순서를 보완했다. **Node 89개·실제 Qwen+엔진 19개·브라우저 5개 통과**, 팀원 코드 변경 없음. 실제 Live 음성 전체 통합은 여전히 미검증이다. [수정 전 Claude CLI 검토](CLAUDE_REVIEW_20261008.md)는 당시 문제와 비판적 판정을 보존한 기록이다.

앞선 실행 결과는 [2026-10-08 GPT Live 실플레이 시험](LIVE_GAMEPLAY_TEST.md)에 있다. 실제 맵 연결 이후 Live 인증 HTTP 401로 중단됐으며 음성 왕복 성공이 아니다. 오류 처리·취소 표현 수정 후 Node 79개 통과. 아래 SJY 모델·실행기 통합과 과거 날짜의 미검증 상태는 각 시험 당시 기준이다.

시작 기준: `youngho/test-gpt-live-unreal`, HEAD `f03a175c455efab6c05c499e6fb08d2e6eb6cf21`, origin 추적 정보보다 1커밋 앞섬. 시작 시 변경 파일 없음. 기존 저장소에서 작업했으며 복제 프로젝트/새 레벨/새 브랜치/커밋/push를 만들지 않았다.

문서 폴더의 AGENTS/README, 9/19 두 AI 구성·역할 확정과 의사결정 기록, 9/24 설계, 9/28 진행안, 최신 9/28 노션 사본의 9/23 회의록을 소스와 대조했다. 맵은 여전히 L_Main/L_GPTLiveDemo 두 개이며 팀원의 퍼즐/모델 주소는 없다. 사용자가 연결 정보가 없으니 쉽게 교체하도록 구현해 달라고 답했다.

기존 NATIVE_TEST_RESULTS의 최신 9/22 기록은 실제 사람 마이크 시험을 포함한다. README 하단의 과거 미검증 문구만으로 현재 음성 기반을 판단하지 않았다. 이번 새 게임 경로에서 과거 시험을 새 실측 결과로 재사용하지 않았다.

## 실행 결과

| 실행 | 결과 | 검증한 범위 |
|---|---|---|
| `npm test` / `node --test ...` | **55개 통과**, 0 실패 | 기존 34개 + 조정기/어댑터/음성/계약 21개. 외부 모델과 게임/음성 서비스는 모의 |
| `npm run demo:coordinator` | 통과 | 요청 + 사용자/AI 대화 + 관측 → 모의 판단 → 모의 실행 → 유지·통과·완료 |
| `npm run contracts:export` 및 계약 테스트 | 통과 | JSON Schema/정상/잘못된 버전/질문/실패 샘플과 코드 정의 일치 |
| `npm run test:coordinator-ui` | **5개 통과** | 실제 headless Chrome, 모의 관측/판단/실행. 접수·유지·통과·질문·HTML 비실행 |
| `npm run test:browser` | **11개 통과** | 기존 웹 UI 회귀. 실제 Chrome, 합성 마이크/모의 Live·Unreal |
| Editor Win64 Development 빌드 | 통과 | 새 GameComponent/기존 공유 소켓/음성 패널 C++ 컴파일·링크 |
| Game Win64 Development 빌드 | 통과 | 게임 타깃 컴파일·링크. Shipping 패키징은 아님 |
| `npm run test:unreal` | 통과 | 실제 Unreal 3문구 출력, 실제 ACK/로그/GPU 화면, 중복/충돌/만료/검증/연결 단절·복구 |
| `npm run test:locks` | **4조합 통과** | 실제 화면/콘솔 각각 잠금·해제, 실제 픽셀·로그, 중복 처리/소켓 잠금 변경 차단 |
| Unreal `GPTLive.Native.RuntimeKey` | 통과 | 합성 키로 메모리 수명·삭제 회귀 |
| Unreal `GPTLive.Native.StreamingPCM` | 통과 | PCM 변환/스트리밍 경계 회귀 |
| `git diff --check` | 통과 | 변경 파일 공백 검사 |

현재 설치 엔진은 **5.8.3, changelist 58210709**다. 기존 문서의 5.8.2와 달라 이번 Editor/Game 결과는 5.8.3 기준으로 기록한다. C++ 도구는 MSVC 14.44.35225 / Windows SDK 10.0.22621.0. 설치 SDK는 openai 7.15.0이며 업그레이드하지 않았다. 기존 브라우저 회귀에서 확인한 Chrome은 154.0.8037.92다.

### 새 자동 테스트가 확인하는 것

- 동일 판단 입력에 요청·양쪽 화자·출처·관측 본문이 들어가고 AI의 도착 발언이 게임 사실이 되지 않는다.
- 모호한 대상은 질문, 임의 함수/대상/인수/버전/다른 세션은 실행 거부.
- 지시 수정/취소 직후 느린 이전 응답 폐기, 모델 호출 직렬화, 취소를 무시하는 모델 대기.
- 모델 로컬 timeout/HTTP abort를 원격 종료로 취급하지 않고 후속 호출을 보류.
- command_id 중복/충돌, 중복/역순 결과, 종결 후 결과가 다시 실행/완료를 만들지 않음.
- 관측 실패/시간 초과/오래된 관측/숨은 행동 대상 차단. 관련 없는 revision 변화 허용, 대상·guard·인스턴스 변화 거부.
- 실행 전송 실패/연결 단절/진행·취소 timeout은 결과 미확인. 새 ID 자동 재시도 차단. 실제 늦은 종결로만 해소.
- accepted → moving → holding → waiting_for_player → 실제 통과 후 completed 구분. 도착만으로 완료 거부.
- 세션 종료 시 구독·타이머·메모리·대기 정리, 다른 세션의 응답 거부, 보관 상한과 중복방지 장부 상한.
- 다른 객체 ID/별도 모의 모델 주입, 기존 enum 의미 매핑.
- 실제 로컬 HTTP 모델 fixture와 WebSocket Unreal fixture를 통해 동일 입력/추적 ID가 왕복. 같은 소켓에서 기존 print도 동작.
- 공식 모양의 Live 전사·위임 이벤트를 모의 주입. 조각/위임만으로는 실행되지 않고 화면 토큰 확정 뒤에만 판단. 수정으로 이전 후보 무효, 인사 미판단.
- Native/브라우저 게임 모드는 client delegation 하나. 판단 promise 대기와 발판 유지 중 합성 PCM 입력/출력 및 새 자막이 계속 처리됨. 출력용 Responses 백엔드/response.create를 추가 호출하지 않음.

## 증거 위치

실행 증거의 원본은 Git에서 제외되는 `Saved` 아래다. 2026-09-30 학기 자료 정리에서 아래 주요 결과와 보고서가 참조하는 로그·화면을 [날짜별 검증 근거](../../../../게임캡스톤디자인/진행기록/20260930_조정기개발/근거/README.md)에 별도로 보존했다. 파일별 원래 위치·보관 경로·SHA-256은 그 폴더의 보관정보에 있다. 재실행 기록은 아니며, `Saved` 결과가 이후 바뀌면 보존본과 구분한다. 공통 계약/샘플/테스트/안내는 소스와 함께 관리한다.

| 위치 (저장소 루트 기준) | 내용 |
|---|---|
| `Saved/Coordinator/node-tests.tap` | Node 55개 결과 원문 |
| `Saved/Coordinator/mock-roundtrip.json` | 한 요청의 전체 판단 입력/응답/실행/결과와 시각·추적 ID |
| `Saved/Coordinator/ui-report.json`, `coordinator-holding.png` | 새 화면 5시나리오와 실제 Chrome 렌더 |
| `Saved/Coordinator/build-editor.log`, `build-game.log` | 실제 빌드 결과 |
| `Saved/Coordinator/native-automation.log`, `automation/` | 기존 음성 기반 2개 Unreal 자동 시험 결과 |
| `Saved/GPTLiveDemo/unreal-report.json` | 이번 실제 출력/연결 회귀 결과 |
| `Saved/GPTLiveDemo/output-locks-report.json` | 이번 실제 잠금 네 조합 결과 |
| `Saved/GPTLiveDemo/browser-report.json` | 기존 웹 데모 11시나리오 결과 |

처음 Editor 빌드는 제한된 실행 환경에서 종료 코드 1로 끝났으며, 사용자 캐시의 UnrealBuildTool 로그 접근 거부를 확인했다. 승인된 빌드 실행으로 Editor/Game을 다시 빌드해 성공했다. 설정/캐시를 삭제하거나 엔진을 재설치하지 않았다.

새 화면 첫 검증은 접힌 details의 본문을 visible로 기다린 테스트 코드 때문에 시간 초과했다. details를 펼친 후 검증하도록 고쳐 5개 모두 통과했다. Unreal 시작 로그의 엔진 내부 self-test 진단과 실제 대상 테스트 결과를 구분하며, 대상 2개의 `Result={Success}`와 종료 코드 0을 확인했다.

## 실제 연결 완료와 남은 범위

**이번에 실제 실행한 것:** 로컬 HTTP/WebSocket 송수신, Chrome 렌더/조작, Unreal 빌드, 기존 Unreal 문자 출력·실제 ACK·잠금·연결 복구, 기존 PCM/키 메모리 자동 시험.

**이번에 모의로 확인한 것:** 퍼즐 관측, 행동 판단 모델, 발판 이동/접촉/유지/플레이어 통과, 새 client delegation 전사/음성 서비스, 음성 중 동시 처리. HTTP 수신 fixture는 실제 모델이 아니다. 합성 PCM 카운터는 물리 마이크나 사람의 청취 결과가 아니다.

**아직 실제 연결하지 않은 것:** 경민의 퍼즐 필터, 준영의 모델 API/실제 추론, 실제 AI 동료 이동/상호작용, 새 게임 모드의 실제 GPT-Live API·마이크·스피커·끼어들기 종단 시연. 새 GameComponent의 Blueprint 함수도 실제 팀원 게임에 바인딩하지 않았다. 기본 CanExecuteGameAction은 false로 미구현 실행을 막는다.

필요한 정보와 수정 위치는 [팀원 연결 안내](INTEGRATION.md)에 있다. 실제 모듈을 받으면 같은 입력·응답 ID로 모델 수신 로그와 Unreal 동작 로그를 연결해 시연한다. 미합의 지연 수치를 성공 기준으로 만들지 않았으며, 새 모델 비교·장기 기억 DB·다단계 계획·선제 제안·범용 예약 작업은 구현 범위 밖이다.

## 후속 확인 — 2026-10-01 main 반영 준비

사용자가 최신 main을 가져와 충돌을 해결하고 작업을 main에 올리도록 요청했다. 첫 fetch에서 `origin/main`은 `7e4a1e84425d2563585ec853a758ead815a01d65`였고, 기존 작업 브랜치의 선행 커밋은 `938af4e`, `f03a175` 두 개였다. 원격 main만의 추가 커밋은 없었다.

- Node 자동 시험 **55개 통과, 실패 0개**.
- 조정기 화면 **5개**, 기존 브라우저 화면 **11개 통과**. Chrome 154.0.8037.92, 외부 모델·게임·음성 서비스는 모의다.
- `git diff --check`, `git lfs fsck --objects --pointers` 통과.
- 이 확인에서 C++/실제 Unreal 실행을 다시 변경하거나 재시험하지 않았다. 해당 빌드·실행 근거는 위 9/30 결과를 따른다. 실제 팀원 통합 상태도 그대로다.

새 Node 결과 원문은 `Saved/MainSync20261001/node-tests.tap`, 화면 결과는 기존 Saved 위치에 생성했다. 커밋·원격 반영 결과와 선별 보존본은 프로젝트 문서의 10/1 main 반영 기록에서 이어서 관리한다. 이 절은 과거 9/30 시험 당시의 미커밋 상태를 소급 변경하지 않는다.

## 후속 확인 — 2026-10-07 경민 초기 JSON 호환

사용자가 경민 코드를 기준으로 조정기를 점검하되 우리 코드만 수정하도록 요청했다. GitHub main·kyungmin `7d46381f7e525a069c7b733f7d4159a93b557daf`의 Exporter/ContextComponent/ContextVolume를 직접 읽어 확인했다. 로컬 HEAD는 `869708e`로 유지했다. 두 커밋 사이 LiveDemo 원본 차이는 없으며, 기존 미커밋 안내 문서 내용도 유지하고 후속 안내를 추가했다.

초기 v2 그래프를 `decision_input.initial_scene`에 선택적으로 넣는 읽기 전용 연결부를 추가했다. 초기 파일을 v1 현재 관측으로 바꾸거나 행동 후보·실행 완료 증거로 사용하지 않는다. [분석·설정·남은 항목](KYUNGMIN_COMPATIBILITY.md)에 판단 근거가 있다.

- Node **68개 통과, 실패 0개**: 기존 55개와 새 호환 시험 13개.
- 새 시험: v2 형식·초기 전용 구분, 퍼즐 선택·범위 밖 관계 제외, 중복/충돌 ID, 한글 ID 보존, 잘못된 맵·형식·크기·파일·해시 거부, 읽기 취소, 모델 호출 전 실패, 실행 직전 guard 변경 거부.
- 실제 로컬 HTTP 송수신: 초기 그래프·사용자/AI 대화·현재 관측이 같은 판단 입력에 도달하고 모의 실행 접수→유지→통과 완료로 이어짐. HTTP 서버의 응답 모델과 게임/실행 상태는 fixture다.
- `node --check`, 계약 스키마 재생성·원본 일치 시험, 변경 공백·로컬 문서 링크 검사 통과.
- 경민의 `Source`, `Content`, `Config`, 프로젝트 설정과 Unreal 플러그인은 수정하지 않았다. 커밋·push·실제 main 병합은 수행하지 않았다.

`test/fixtures/kyungmin-initial-scene.v2.json`은 확인한 C++ 출력 구조를 옮긴 **합성 예제**다. 실제 `Saved/AI/InitialGameState.json` 실행 산출물·LFS 맵·Blueprint 내부·현재 게임 상태·Unreal 빌드·준영 모델/API·실제 음성 종단은 이번에 검증하지 않았다. 기존 Unreal 빌드 성공 기록을 이번 변경의 실제 팀원 통합 결과로 재사용하지 않는다.

시험 원본은 `Saved/CoordinatorCompatibility20261007/node-tests-final.tap`이다. 구현 중간 66개 통과 로그도 `node-tests.tap`에 보존했다. [날짜별 분석·보존 근거](../../../../게임캡스톤디자인/진행기록/20261007_경민조정기호환/00_호환검토.md)에서 소스 기준·파일 해시·검증 한계를 연결한다.

## 후속 확인 — 2026-10-08 실제 경민 맵 연결

사용자의 후속 허용에 따라 연결에 필요한 부분만 경민 Exporter에 추가하고, 실제 처리는 우리 어댑터로 구현했다. 로컬 main을 `7d46381`로 fast-forward할 때 기존 변경 15개 파일의 해시가 유지됨을 확인했다. LFS Content 원본을 내려받아 검사했으며 맵/Blueprint 변경은 없다. [매핑·실행 방법](KYUNGMIN_CONNECTION.md).

- Unreal **5.8.3 / CL 58210709**, MSVC **14.44.35225**, Windows SDK **10.0.22621.0**.
- `CapstoneDesignEditor Win64 Development`, `CapstoneDesign Win64 Development` **최종 빌드 모두 성공**. 실제 패키징/배포는 하지 않았다.
- Node **70개 통과 / 실패 0개**. hello 초기 정보의 변경 방지·퍼즐 범위·맵/세션 동일성·취소·잘못된 선언 거부 2개 시험을 추가했다.
- 실제 `LV_Kyungmin`·Node·WebSocket·조정기 시험 **12개 확인 통과**: 공개 객체/실제 상태, 초기 정보+현재 관측+대기 완료, 오래된 guard 거부, 이동 중 취소 후 정지, AI 이동/실제 발판 유지, 유지 취소, 초기 파일 불변, 새 Node 세션, 접촉 이탈 실패, 기존 문 열림과 성급한 완료 방지, 실제 출구 겹침 완료, 통과 후 발판 이탈에도 완료 유지.
- 초기 시도에서 `PlayerPassedDoor`가 새 발판 흐름에서 갱신되지 않아 완료가 오지 않는 문제를 재현했고, 기존 출구 액터의 플레이어 겹침 이벤트를 우리 쪽에서 구독해 해결했다. 레벨 변수나 퍼즐 규칙을 덮어쓰지 않았다.

행동 모델은 정해진 후보를 고르는 **시험 코드**다. 출구/접촉 이탈 시험에서는 격리된 게임의 Python 시험 입력으로 플레이어·AI 위치를 이동시켰다. 물리 접촉·문 bool·ACK는 실제 엔진 산출이며 임의 결과 이벤트를 주입하지 않았다. 자연스러운 플레이어 보행으로 문을 통과할 시간, 준영 모델/API, 마이크·실제 음성 왕복은 미검증이다. 현재 `visible`은 작성자가 공개한 퍼즐 영역 기준이며 시야/영상 인식 성과가 아니다.

근거 원본: `Saved/CoordinatorConnection20261008/node-tests.tap`, `build-editor.log`, `build-game.log`, `player-fixture/unreal-report.json`, `player-fixture/unreal.log`. 최종 시험 실행 명령은 `node LiveDemo/scripts/test-coordinator-unreal.mjs --with-player-fixture`다. 최초 검증은 미커밋·미푸시 상태에서 수행했다. 이후 사용자 요청에 따른 main 반영 결과는 [날짜별 기록과 선별 보존본](../../../../게임캡스톤디자인/진행기록/20261008_경민맵조정기연결/00_연결기록.md)에서 이어서 관리한다.

## 2026-10-08 SJY 모델·실행기 통합

검증 당시 기준 HEAD `26aeae8`, 브랜치 `codex/kyungmin-coordinator-connection` 위의 미커밋 수정이었다. 검증 후 사용자가 main 반영을 요청했다. [연결·실행·함수별 수정 내역](SJY_INTEGRATION.md).

| 검증 | 결과와 범위 | 원본 (`Saved/SJYCoordinator20261008/` 아래) |
|---|---|---|
| Editor / Game Development 빌드 | UE 5.8.3, 모두 성공 | `build-editor-final.log`, `build-game.log` |
| Node 전체 | **77개 통과, 실패 0**. 실제 loopback HTTP·소켓, 모델 응답/취소/직렬화/ID/중복 검증. 모델/게임은 fixture | `node-tests-final.log` |
| 실제 엔진 + chat HTTP fixture | 중간 구현에서 **16개 통과**. Tab·숫자 1·정지 경로와 준영 실행기 연결 확인 | `player-fixture/unreal-report.json`, `unreal.log` |
| 실제 Qwen + 실제 엔진 | 최종 **17개 통과**. 모델 판단 **10회**, 플레이어 전용 발판 방문 추가 검증 | `real-qwen-05/unreal-report.json`, `unreal.log` |
| 준영 단독 경로 자동화 | `Validation`, `CooperativePIE` **2개 Success**, 오류 0. PIE NavMesh 경고 2개 | `legacy-automation/index.json`, `legacy-natural-language.log` |
| Git 공백·에셋 변경 검사 | `git diff --check` 통과. Content 변경 없음. `.env`는 Git 제외 | 최종 메타데이터·수정 파일 목록 |

실제 API는 `http://127.0.0.1:1234/v1/chat/completions`, ID `qwen/qwen3-4b-2507`, GGUF Q4_K_M, 로드 context 8192였다. 이미 로드된 사용자 모델을 사용했다. 최종 한 회차의 판단 왕복은 468–742ms이며 로드 완료 후의 짧은 통합 시험 수치다. 음성 지연·게임 완료 시간·반복 성능 비교 결과로 확대하지 않는다.

실행: `node LiveDemo/scripts/test-coordinator-unreal.mjs --with-player-fixture --sjy-live --run=05`. 현재 요청·역할별 대화·기억·실제 관측을 모델에 보내 질문/이동/유지/대기를 선택하고, 이동 중 취소, 실제 AI 접촉, 유지 중 이탈 실패, 문 열림만으로는 완료하지 않음, 출구 접촉으로 완료, 세션 교체까지 검증했다. 플레이어는 시험용 위치 이동을 사용하며 실제 사람의 자연스러운 보행 시험은 아니다.

초기 `real-qwen`과 `real-qwen-03`에서는 모호한 “그 발판”을 AI 발판으로 선택했다. `real-qwen-02`에서는 이전의 모호한 대화에 끌려 명확한 AI 발판 유지 요청도 되물었다. 프롬프트를 보완한 `real-qwen-04`는 16개, 플레이어 발판 방문을 추가한 최종 `real-qwen-05`는 17개 통과했다. 초기 실패 보고서도 보존한다.

준영 코드 수정은 `NPCCommandComponent.h/.cpp` 두 파일의 +36/-5줄이다. 모델 소스·위젯·CommandTargetComponent·맵/Blueprint 변경 없음. 마이크·실제 대화 AI·음성 전체 왕복, 화면 클릭/렌더링, Shipping 패키징, 다양한 표현의 반복 정확도·성능 비교는 이번 시험에 포함하지 않았다. [학기 기록·선별 근거](../../../../게임캡스톤디자인/진행기록/20261008_준영조정기연결/00_연결기록.md).
