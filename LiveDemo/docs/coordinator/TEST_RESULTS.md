# 2026-09-30 조정기 검증 기록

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
