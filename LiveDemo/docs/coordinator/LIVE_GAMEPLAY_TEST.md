# GPT Live 실제 게임 시험 — 2026-10-08

**최신 — 키 갱신 후 재시험:** 실제 GPT Live + `qwen/qwen3-4b-2507` + `LV_Kyungmin` 자동 음성 왕복 **8개 항목 통과**. 발판 유지 → 진행 대화 → 취소/정지 → 재지시 → 문 열림/출구 통과 → 완료 안내 → 정상 종료를 확인했다. 발견한 문제는 우리 연결부에서 수정했고 Node **92개 통과**. 사람 마이크·스피커 청취·수동 UI 조작 시험은 아니다.

## 갱신한 키로 확인한 결과

기준 HEAD `eb191a1a8a8eaeea21fca47f30314b1e3c35344f` 위에서 수정·시험했다. `Saved/LiveGameplay20261008/`의 회차별 결과를 보존했다.

| 회차 | 직접 확인한 결과 | 조치 |
|---|---|---|
| `02` | 새 키 인증·음성 응답 성공. 마지막 전사 `14400..14600ms`에 위임 offset `14400ms`가 도착했으나 요청 후보가 사라짐 | 우리 대화 연결부의 시각 경계 수정 |
| `03` | 음성 확정·Qwen 판단 후 `execution_precondition_changed`로 차단 | 초기~판단 사이 시점 방향 변화 확인. 당시 실행 직전 관측은 미보존이므로 정확한 변경 필드는 단정하지 않음. 시험 입력 분리·관측 수집·실패 즉시 종료 추가 |
| `04` | 유지·대화·음성 취소와 실제 정지 성공. 재지시에서 없는 `example:hold_ai`를 반환해 차단 | 동일 입력 재현 후 현재 후보만 허용하는 JSON Schema 추가. 실패 종료 중 `context_injection_incomplete`도 기록 |
| `05` | **8개 모두 통과**, 실제 Qwen 판단 2회, 취소의 추가 모델 호출 0회. 출구 통과·완료 안내 확인 | 서비스 오류 0, 최종 `session.closed`·사용량 수신 |

최종 행동 모델 응답은 **867ms, 1050ms**인 두 표본이며 음성 전체 지연·반복 성능 목표 달성으로 해석하지 않는다. Live 최종 사용량 **69초**, 반환 오디오 3,288,000바이트, `finalized=true`, `error=null`, 별도 Responses 호출 0회. 엔진 Error/Fatal 없음, 기존 에디터 위젯 경고 21줄. Node 92개와 별도 실제 Qwen 재현 3개(실패 입력·후보 ID 교체·모호한 지시)가 통과했다.

## 이번 수정과 검증 범위

- `dialogue-adapter.mjs`: 위임 시각은 전사 종료 표시가 아니다. 그 시각과 겹치는 마지막 조각을 포함하되 이후 시작한 발화는 새 위임을 요구한다. 부정 표현도 보존하며 새 조각마다 이전 확정 토큰을 무효화한다. 사용자 확인 뒤에만 실행한다. [공식 Live 위임 계약](https://developers.openai.com/api/docs/guides/live-delegation#keep-the-conversation-context-in-your-application)과 실제 이벤트를 대조했다.
- `chat-action-model.mjs`: `response_format: json_schema`로 현재 후보 ID 또는 확인 질문만 생성하게 제한한다. 후보가 없으면 질문만 허용한다. 응답 후 기존 후보·인수·재관측 검사는 유지하므로 서버가 스키마를 무시해도 임의 ID는 실행되지 않는다. [LM Studio Structured Output](https://lmstudio.ai/docs/developer/openai-compat/structured-output)을 실제 설치 Qwen에서 확인했다.
- 자동 시험: 우리가 실행한 시험 게임에서만 플레이어 키보드 이동·마우스 시점 입력을 무시한다. 관측을 보존하고 실패 상태면 즉시 종료하며, 완료 피드백 접수·정상 종료·서비스 오류도 검사한다. 제품의 실행 전 검사는 완화하지 않았다.

제품 변경은 **우리 Node 연결부 2개 파일**이며 나머지는 시험과 문서다. 경민·준영 C++·맵·Blueprint·엔진 실행기는 추가 수정하지 않았다. 키는 메모리에서만 사용하고 커밋·근거에 넣지 않았다.

실제 Live 네트워크·한국어 SAPI 합성 음성·실제 Qwen·실제 Unreal 퍼즐/준영 이동기를 사용했다. 요청 확정과 플레이어 발판/출구 이동은 자동 입력이며 게임 오디오는 `-nosound`다. 반환 오디오 수신·완료 전사는 확인했지만 **물리 마이크, Unreal 스피커 재생/사람 청취, 사람이 누르는 확정 UI는 후속**이다. 모든 상황의 성공이나 일반 발화 정확도를 보장하는 시험은 아니다.

[학기 재시험 기록·선별 근거](../../../../게임캡스톤디자인/진행기록/20261008_Live키갱신재시험/00_재시험기록.md)에 보고서·로그·당시 코드 해시를 보존한다. 아래는 최초 인증 실패 당시 기록이다.

**앞선 검토 후 수정:** 음성/게임 수명과 취소·전사·시험 순서를 [보완](REVIEW_FIXES_20261008.md)했고 당시 Node 89개·실제 Qwen+엔진 19개·브라우저 5개가 통과했다. 아래 401과 79개는 최초 음성 시험 당시 결과이며 그때는 Live 왕복이 미검증이었다.

시험 당시 기준 HEAD `0b0746dc7450e6855d8559773ee999ac13312062`, 작업 브랜치 `codex/kyungmin-coordinator-connection`. 최초 시험 당시에는 로컬 미커밋 상태였으며, 후속 사용자 요청에 따라 위 검토 후 수정과 함께 main에 반영하는 변경이다.

## 최초 시험 결과 (`01`, 키 갱신 전)

사용자가 지정한 기존 시험 키 파일을 메모리에서 읽어 실제 `LV_Kyungmin`과 GPT Live 연결을 시도했다. Unreal의 게임 연결과 Qwen 어댑터 선택은 확인했지만, **Live WebSocket 인증에서 HTTP 401로 거절되어 음성 세션을 시작하지 못했다.** 별도의 동일 주소 WebSocket upgrade 진단에서도 401을 확인했다. 키의 만료·폐기·계정 문제 중 무엇인지는 이 응답만으로 단정하지 않는다.

따라서 이번 시도의 음성 인식, 실제 Qwen 판단, 음성에 따른 NPC 동작, 결과 음성은 **미검증**이다. 앞선 [Qwen·Unreal 텍스트 통합 17개 통과](SJY_INTEGRATION.md)를 이번 음성 시험의 성공으로 재사용하지 않는다. 사람 마이크·청취·UI 클릭도 이번에 검증하지 않았다.

| 검증 | 결과 |
|---|---|
| 실제 Unreal 맵 시작·조정기 연결 | 확인 |
| LM Studio 서버·모델 상태 | 1234 포트, `qwen/qwen3-4b-2507` 로드 확인 |
| 실제 GPT Live 세션 | HTTP 401, 시작 실패 |
| Node 회귀 시험 | **79개 통과, 실패 0개** |
| 새 실행 스크립트 | 문법 검사·한국어 합성 WAV 생성 성공. 전체 시나리오는 인증 단계에서 중단 |
| C++·Content·팀원 코드 | 이번 작업에서 수정 없음. 엔진 재빌드는 하지 않음 |

## 수정한 문제

1. `native-live-session.mjs`: HTTP 인증 실패 후 `ws.terminate()`에서 발생하는 추가 오류가 최초 원인을 `openai_connection_failed`로 덮었다. 최초 오류를 유지하고, 세션이 시작되지 않은 실패 연결을 닫을 때도 `incomplete_finalization`으로 바꾸지 않는다. 실제 로컬 WebSocket의 401 거절·종료 순서를 재현하는 회귀 시험을 추가했다.
2. `dialogue-adapter.mjs`: “작업 취소해 줘”, “멈춰” 같은 명확한 단독 취소 문장이 일반 요청으로 분류됐다. 요청 확정 후 기존 작업의 취소 경로로 전달하도록 보완했다. 모의 엔진에서 실제 취소 ACK를 받은 뒤 종결하고 추가 모델 호출이 없음을 검사했다. “멈추지 마”, “문 앞에 가서 멈춰”는 즉시 취소로 분류하지 않는다. **실제 Live가 인식한 발화로는 아직 검증하지 못했다.**

## 재실행

유효한 키를 준비한 후 저장소 루트에서 실행한다. 키 내용은 명령행·로그·`.env`에 넣지 않는다. 다음 시험은 실제 API를 사용하므로 비용이 발생한다.

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File LiveDemo/scripts/make-game-voice-speech.ps1 -OutputDirectory "$PWD/Saved/LiveGameplay20261008/speech"
node LiveDemo/scripts/test-live-gameplay.mjs --key-file=C:\tmp\gpt-live-api-key.txt --run=06
```

시험은 실제 GPT Live의 client delegation, 설치된 Qwen, 실제 `LV_Kyungmin`의 NPC·발판·문·출구 이벤트를 연결한다. 한국어 SAPI 합성 PCM을 24 kHz 속도로 보내며, 화면 요청 확정과 플레이어 위치 이동은 시험 코드가 수행한다. **인사 → 유지 지시 → 진행 질문 → 취소·정지 확인 → 새 유지 지시 → 문 통과** 순서다. 완료한 퍼즐은 유지 후보를 다시 제공하지 않으므로 취소 시험을 통과 전에 수행한다. 새 결과를 기존 회차에 덮어쓰지 않도록 `--run`을 바꾼다.

선택 옵션 `--native-ui`는 게임 음성 패널에서 직접 연결하고 마이크를 음소거하면 시험 합성 입력을 시작하며, 반환 음성을 실제 엔진 오디오 경로로 전달하도록 준비한 경로다. 이 옵션은 **아직 실행 검증하지 않았다.** 사람의 발화·청취 시험과 자동 합성 시험을 구분한다.

결과는 `Saved/LiveGameplay20261008/<회차>/report.json`, 엔진 로그는 같은 폴더에 남긴다. Live 최종 종료 이벤트·사용량도 기록하되 키와 입력 오디오 원문은 보고서에 저장하지 않는다. 이번 `01` 회차는 인증 실패 당시 보고서이며 이후 수정 결과로 덮어쓰지 않았다.

현재 공식 계약은 [GPT Live 위임](https://developers.openai.com/api/docs/guides/live-delegation)과 [WebSocket 연결](https://developers.openai.com/api/docs/guides/voice-websockets?api=live)을 확인했다. 게임 모드는 client delegation 하나를 사용하며, 합성 음성 전송·위임 처리·엔진 완료·반환 오디오를 별도로 검증한다.
