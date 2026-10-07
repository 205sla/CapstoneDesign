# 2026-10-08 Claude CLI 통합 검토

**후속 수정:** 아래는 수정 전 검토 기록이다. 사용자 후속 요청으로 우리 조정기에서 보완했고 Node 89개·실제 Qwen+엔진 19개·브라우저 5개가 통과했다. [적용한 수정·기각한 제안·현재 한계](REVIEW_FIXES_20261008.md)를 현재 기준으로 읽는다.

## 판정과 범위

**현재 상태를 음성까지 포함한 최종 통합 완료로 판정할 수 없다.** 기존 실제 Qwen·Unreal 텍스트 왕복 검증은 유효하지만, 이번 검토에서 음성/게임 세션 수명과 취소 분류 문제를 모의 환경으로 재현했다. 실제 Live 전체 왕복은 앞선 HTTP 401 때문에 여전히 미검증이다.

사용자 요청에 따라 설치된 Claude Code CLI로 외부 검토를 받았다. Claude의 원문은 독립적인 코드 실행 증거가 아니므로 실제 소스와 별도 재현 결과로 판정했다. **이번 작업은 검토·재현·기록이며 제품 소스 수정, 커밋, 푸시는 하지 않았다.** 앞선 음성 오류 처리·취소 표현 수정과 새 시험 스크립트의 미커밋 상태를 포함해 검토했다.

- 기준 HEAD: `0b0746dc7450e6855d8559773ee999ac13312062`, 브랜치 `codex/kyungmin-coordinator-connection`.
- CLI: Claude Code `2.1.280`, 실제 결과의 모델 `claude-sonnet-4-5`.
- 총 3회 실행: 최초 입력은 현재 코드·시험·관련 문서 68개, 464,747바이트. 2차 검토는 관련 소스 14개와 반박/재현 결과를 전달했다. 3차는 남은 오탐 및 취소 재현에 한정했다. 세 실행 모두 CLI 성공 응답을 받았다.
- 실행: `--print --safe-mode --tools "" --strict-mcp-config --no-session-persistence --no-chrome --disable-slash-commands --effort high --output-format json`. 표준 입력으로 선별 소스를 전달했으며 Claude의 파일 수정·명령 실행 도구는 비활성화했다.
- API 키, `.env`, 자격증명, 에셋 바이너리는 전달하지 않았다. 검토 입력 파일의 SHA-256을 보존했고 문서 기록 전 68개 모두 원본과 동일함을 확인했다.
- 이번 재현은 실제 Node 런타임 + **모의 게임/모델/소켓/전사 이벤트**다. 실제 Live·Qwen·엔진을 새로 실행한 성과로 세지 않는다. 과거 Node 79개, 실제 Qwen+엔진 17개, 단독 자동화 2개, Editor/Game 빌드 결과는 각 원래 시험 기록을 따른다.

## 수정 대상으로 확인한 항목

모두 P2로 분류한다. 범위에 포함된 소스에서 확정한 P0/P1 크래시는 없다. 아래의 수정 방향은 제안이며 적용 완료가 아니다.

| ID | 위치 / 정상 사용자 동작 | 확인된 영향 | 근거 수준 / 최소 수정 방향 |
|---|---|---|---|
| R-01 | [runtime.mjs:102](../../src/coordinator/runtime.mjs#L102), 음성 종료 후 Tab/텍스트 지시 | 음성 어댑터 `dispose`가 공유 `coordinator.close()`까지 호출한다. 게임이 남아 있어도 이후 `submit`은 `game_not_connected`로 거절된다. | `lifecycle-reproduction.json`의 `voice_stop_text_input` 재현. 음성 종료와 게임 조정기 수명을 분리하거나 명시적으로 복구해야 한다. 기존 실행 취소 ACK와 미종결 모델 작업 보호를 유지한다. |
| R-02 | [runtime.mjs:46](../../src/coordinator/runtime.mjs#L46), [native-live-session.mjs:53](../../src/native-live-session.mjs#L53), 음성을 연결한 채 게임 소켓만 재접속 | 런타임은 이전 대화 어댑터를 닫고 새 조정기를 만든다. 이미 연결된 Live 세션은 이전 `executor`를 계속 사용해 새 음성 이벤트가 무시될 수 있다. | 모의 게임 소켓 재연결 후 이전 어댑터 `closed=true`, 새 `dialogue=null`, 후속 전사 기록 0개를 재현. 활성 Live를 새 어댑터에 연결하거나 명확히 종료·재연결하도록 수명을 맞춘다. 이미 실행하는 `dispose`를 한 번 더 호출하는 것으로 해결되지 않는다. |
| R-03 | [dialogue-adapter.mjs:77](../../src/coordinator/dialogue-adapter.mjs#L77), 일반 대화 후 단독 취소 확정 | 위임되지 않은 이전 사용자 전사와 현재 취소가 합쳐진다. `지금 뭐 하고 있어?작업 취소해 줘.`가 `kind=request`가 되어 기존 행동 취소 외에 새 행동 모델 판단도 요청한다. | `voice-cancel-reproduction.json`: 모델 호출 1→2, 기존 행동 취소 1회. 현재 요청 발화와 참고 대화를 구분하고 현재 취소 의도를 분류해야 한다. 실제 Qwen의 재이동은 관찰하지 않았으며, “취소가 전혀 안 된다”고 해석하지 않는다. |
| R-04 | [test-live-gameplay.mjs:178](../../scripts/test-live-gameplay.mjs#L178), 퍼즐 완료 뒤 같은 월드에서 두 번째 hold 시험 | 172행에서 문 통과 완료 후 `bPlayerPassed=true`가 유지된다. [브리지:381](../../../Source/CapstoneDesign/CoordinatorPuzzleBridge.cpp#L381)은 미통과 상태에만 `hold_plate` 후보를 내므로 `release_ai`만으로 다음 유지 시험을 시작할 수 없다. | 소스 대조로 확인한 **시험 절차 결함**. 앞선 실플레이 시도는 인증 401에서 중단돼 이 단계에 도달하지 않았다. 취소 시험을 최종 통과 전에 배치하거나 각 시나리오에 새 월드를 사용한다. 경민의 퍼즐 완료 정책을 바꿀 이유는 없다. |

R-03 재현에서는 취소 ACK를 실제 네트워크처럼 다음 이벤트 루프 회차에 전달해 아래의 별도 동기 ACK 관찰과 구분했다. 테스트 결과를 맞추려고 사용자 확인을 자동 생략하거나, 미확정 전사를 임의로 확정하면 안 된다.

## 조건부 위험과 추가 관찰

**R-05 — 위임 메타데이터가 전사보다 먼저 올 때 요청 후보 누락.** [dialogue-adapter.mjs:76–79](../../src/coordinator/dialogue-adapter.mjs#L76)는 위임 ID를 먼저 처리됨으로 표시한다. 아직 전사가 없으면 반환하고, 전사가 나중에 와도 후보를 다시 만들지 않으며 같은 위임 ID도 무시한다. 이 순서를 주입해 `draft=null`을 재현했다. **실제 Live가 이 순서로 전달하는지는 관찰하지 못했다.** 실제 이벤트 순서를 기록하고, 필요하면 위임과 전사를 대기·대조하는 처리를 추가한다. 위임의 offset을 전사 완료 이벤트로 간주하지 않는다.

**R-06 — 동기 취소 ACK에서 대기 작업 깨우기 누락.** 최초 취소 분류 재현 중 기본 모의 실행기가 즉시 취소 완료 이벤트를 보내면, 이전 실행이 이미 `cancelled/confirmed=true`인데 새 작업은 `blocked/previous_execution_unresolved`에 남았다. `synchronous-cancel-ack-observation.json`에 해당 상태를 보존했다. 음성 없이 텍스트 요청 두 개로도 별도 재현했고 `sync-cancel-reproduction.json`에 `pending=true`, `pumping=false`, `model_unsettled=false`, 모델 호출 1→1을 기록했다. [coordinator.mjs:78–90](../../src/coordinator/coordinator.mjs#L78)의 진행 플래그가 해제되기 전에 새 `kick()`이 무시되는 순서와 일치한다. 기본 모의 실행기 경로의 결함이며 실제 Unreal WebSocket ACK에서 재현한 것은 아니다. 우리 조정기 수정 시 이 어댑터 회귀도 함께 검증한다.

## Claude 원문에서 채택하지 않은 지적

| 원문 주장 | 소스 대조 판정 |
|---|---|
| `Observe`가 액터를 수집한 뒤 액터 파괴가 끼어들어 nullptr 크래시 | 현재 경로는 게임 스레드의 단일 동기 실행이다. 사이에 latent/Blueprint 실행이 없으므로 제시한 트리거는 성립하지 않는다. |
| 중복 ID이면 `ResolveEntity(Pair.Key)`가 nullptr가 되어 후보 생성 중 크래시 | 동일한 `Observe`의 객체 수집 단계에서 `ResolveEntity(Id)`와 `InScope`의 유효성 검사를 통과한 ID만 `Objects`에 들어간다. 중복 ID는 그 전에 제외된다. 같은 동기 호출 안에서 중복이 갑자기 생긴다는 근거가 없다. 추가 null 검사는 방어적 제안일 수 있지만 확인된 P1은 아니다. |
| `ActorProperty`의 nullptr 역참조 | 함수가 이미 입력 객체 nullptr를 검사한다. |
| `InputContext` 필수 키 누락 시 잘못된 빈 필드 전송 | 저장 전에 schema/session/map/observer를 검증한다. 설치된 Unreal의 `TMap::operator[]`도 기본값 삽입이 아닌 `FindChecked`다. |
| 완료 퍼즐 재시도를 위해 게임 상태 리셋 기능 추가 | 이번 문제는 음성 시험의 순서다. 새 제품 요구사항으로 확대하지 않는다. |
| 이전 대화를 자동 확정하거나 행동 모델이 알아서 취소하게 처리 | 확인 UX와 실행 통제를 약화한다. `cancel`은 모델 행동 후보가 아니라 조정기 제어 경로이며, 취소 분류를 먼저 바로잡아야 한다. |
| 최종 원문의 음성 종료 문제와 게임 재접속 문제 통합 | R-01은 게임 소켓이 유지된 채 음성만 종료해도 발생한다. R-02 재바인딩만 고쳐도 함께 해결된다는 보장은 없다. 각각 별도 회귀가 필요하다. |

원문 보고서와 최종 판정을 함께 보관해 철회 전 주장도 추적할 수 있게 했다. 3차에서 Claude도 중복 ID 크래시 지적을 철회하고 완료 승인을 보류했다. 다만 원문의 P1/P2 등급과 전사 순서의 확정/조건부 구분은 일관되지 않아, 이 문서에서는 실제 확인한 영향·재현 범위에 맞춰 재분류했다. 앞선 “조건부 승인”이나 잘못된 줄 번호를 최종 판정으로 재사용하지 않는다.

## 다음 검증과 보관

1. 우리 런타임/대화 어댑터에서 R-01~03의 수명을 수정하고 정상 종료·재접속·잡담 뒤 취소의 회귀를 검증한다. 미완료 모델/실행이 다음 작업과 겹치지 않는 조건을 유지한다.
2. R-04 시험 순서를 고친 뒤 유효한 Live 키로 전사 → 위임 → 사용자 확정 → 실제 Qwen → NPC 동작 → 결과 음성을 확인한다. 실제 이벤트 순서와 R-05를 함께 관찰한다.
3. 사람 마이크 입력·청취·UI 확정과 실제 게임 소켓 단절 복구를 검증한다. 기존 합성 입력·headless 엔진 시험을 사람 실플레이로 표현하지 않는다.

- 앞선 실제 시도와 79개 회귀: [LIVE_GAMEPLAY_TEST.md](LIVE_GAMEPLAY_TEST.md).
- 실제 Qwen/준영 실행기 통합 근거: [SJY_INTEGRATION.md](SJY_INTEGRATION.md).
- 학기 검토 기록 및 선별 원문·재현·해시: [20261008_Claude통합검토](../../../../게임캡스톤디자인/진행기록/20261008_Claude통합검토/00_검토기록.md).
- 원본 임시 결과: `CapstoneDesign/Saved/ClaudeIntegrationReview20261008/`. 로컬 보관이며 외부 백업·원격 게시를 뜻하지 않는다.
