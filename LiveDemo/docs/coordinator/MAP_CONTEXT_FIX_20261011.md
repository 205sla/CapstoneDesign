# 대화 AI의 맵 정보 연결 — 2026-10-11

행동 AI는 초기 맵과 현재 관측을 받았지만, 대화 AI에는 작업 진행 안내만 전달됐다. [10/9 분석](../../../../게임캡스톤디자인/진행기록/20261009_맵정보전달분석/00_원인분석.md)에서 확인한 누락 경로를 수정했다.

## 적용

**Node 서버를 다시 실행하고 음성을 새로 연결한다.** 이미 열린 음성 세션에는 새 프롬프트가 적용되지 않는다. 이번 변경은 Node·프롬프트만 수정했으므로 기존 cdb482e C++ 빌드에서 추가 엔진 재빌드는 필요 없다. 이전 C++ 변경을 아직 받지 않은 PC는 [네이티브 안내](../../NATIVE.md)를 따른다.

`LV_Kyungmin` Play → I → 음성 연결 후 “맵에 어떤 발판이 있어?”, “지금 문이 열려 있어?”처럼 질문한다. 정보 질문은 행동 확정 없이 관측을 설명한다. 실제 이동·발판 유지는 기존 사용자 확정과 행동 AI 판단·실행 검사를 거친다.

## 변경

- `dialogue-game-context.mjs`가 Live 연결 준비 후 관측을 조회한다. 네이티브는 `session.started`, WebRTC는 sideband 연결 후 시작한다. 기본 2초 주기와 사용자 발화 중 최소 500ms 간격으로 조회하며 동시 요청은 한 개다.
- 맵 이름, 공개 객체의 이름·종류·위치·상태, 플레이어 기준 거리/방향, 현재 후보를 전달한다. 초기 관계는 이미 공개된 두 객체 사이에서만 전달하고 현재 상태와 분리한다. 실행 guard·엔진 설정은 제외한다. 위치와 미터 값은 소수 첫째 자리로 표현하며 행동 입력/실행 검사는 원본을 유지한다.
- `session.thinking.append`, `delegation_id: null`로 조용히 전달한다. Unicode를 보존하는 320바이트 조각에 번호를 붙여 append마다 기존 400바이트 한도 안에 넣는다. 모든 조각의 ACK 뒤 `complete`를 보내고, 변화가 없으면 재관측 시각만 보낸다. 최대 24조각 초과는 부분 전송 대신 명시적 오류로 처리한다.
- 세션/맵/관측자·스키마·공개 범위·시각·revision을 검사한다. 오래된 관측, 수신 지연 중 만료, 단절은 `unavailable`로 전달한다. 종료 뒤 도착한 관측은 폐기한다. 초기 사전 정보만 실패하면 현재 관측은 계속 전달한다.
- 일반 정보 질문에는 상태·규칙만 설명하도록 프롬프트를 보완했다. 대화용 조회는 행동 모델을 호출하거나 작업·실행 guard 장부를 변경하지 않는다.
- 음성 종료 시 새 관측/전사 작업을 중지하고 이미 전송한 맥락의 ACK만 기존 종료 기한 안에서 기다린다. 모델 판단이나 NPC 완료까지 기다리지는 않는다.

[OpenAI 공식 Live 명세](https://developers.openai.com/api/docs/guides/live-delegation#send-the-right-kind-of-update)를 2026-10-11 확인했다. `thinking.append`는 즉시 발화시키지 않는 맥락이며 append 한도는 500토큰이다. 이 구현은 더 작은 UTF-8 바이트 한도를 사용한다. 수신 ACK와 실제 답변 검증은 구분한다.

두 AI 구조와 담당은 유지하며 팀원 C++·맵·Blueprint는 수정하지 않았다. 현재 전달 범위는 작성자가 공개한 `two_plate_door` 퍼즐 정보다. 전체 지형·화면·색상·영상 인식이나 공개 범위 밖 발판 탐지는 포함하지 않는다.

## 검증

기준 HEAD `cdb482e1cb388762c40f357e66beae379c7f9df7`, 브랜치 `codex/kyungmin-coordinator-connection`의 로컬 수정이다. 기존 구조도 문서의 미커밋 변경을 보존했다. Node 22.17.0, Unreal 5.8.3 CL 58210709, 실제 대화 모델 `gpt-live-1`로 확인했다.

| 시험 | 결과 | 범위 |
|---|---|---|
| Node 전체 | **130개 통과, 실패 0** | 기존 117 + 맵 맥락/수신/종료 13개. native·WebRTC 시작, Unicode, ACK/부분 실패, 시각·동일성·단절, 늦은 관측, 종료 수신 대기 |
| 실제 엔진 + Live ACK 대역 | **6개 통과**, `engine-01` | 실제 맵·공개 객체·초기 관계·시점 변화·NPC 발판 접촉·문 열림. 종료 보완 전 중간 코드 |
| 실제 GPT Live + Unreal | **8개 통과**, `live-04` | 최종 코드의 맵 수신, 합성 음성 질문의 발판/규칙 답변, 문 열림 답변, 조회와 이동 공존, 오류 없는 정상 종료 |

최종 Live 회차: 공개 객체 4개·초기 관계 2개, 완전한 스냅샷 4회, 맥락 append 65개, API 오류 0, `finalized=true`, `error=null`, 서비스 보고 사용 시간 46초. 정보 질문 두 개는 행동 모델 호출이나 확정 후보를 만들지 않았다. 실제 NPC 발판 유지에는 시험용 고정 선택기 1회를 사용했다. **Qwen 재시험·사람 마이크/청취·반복 정확도 평가가 아니다.**

`live-01/02`는 시험 도구의 오디오 필터/전사 수집 오류로 중단됐다. `live-03`은 질문 기능은 통과했지만 종료 직전 취소 안내 2개의 수신을 기다리지 않아 `context_injection_incomplete`가 발생했다. 최종본의 ACK 대기와 종료 오류 검사로 `live-04`에서 오류 0을 확인했다. 설명에 행동 약속을 덧붙이던 표현도 보완했다.

## 진단·재실행

`GET /api/game/status`의 `dialogue.game_context`에 `status`, `map_id`, `observation_revision`, `observed_at`, `error`가 있다. `accepted`는 수신 확인, `deferred`는 전송 용량 대기, `unavailable`은 조회/수신 실패다. 일반 진단 로그에 `game_context.accepted`, `game_context.unavailable`, `game_context.prior_unavailable`와 기존 전송/ACK를 기록한다.

```powershell
cd C:\Users\young\prg\School\CapstoneDesign\LiveDemo
node --test test/*.test.mjs
node scripts/test-game-context.mjs --run=engine-new
powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/make-game-context-speech.ps1 -OutputDirectory ../Saved/MapContext20261011/speech
# 실제 API: 사용자가 허용한 시험용 키 파일을 명시한다.
node scripts/test-game-context.mjs --key-file=C:/tmp/gpt-live-api-key.txt --run=live-new
```

시험은 별도 Unreal 프로세스를 사용하며 원본 맵을 저장하지 않는다. 플레이어 시점/발판 접촉은 기존 자동 시험 입력을 사용한다. 키·인증 헤더·사람 녹음은 보고서에 저장하지 않는다. 결과 원본은 `Saved/MapContext20261011/`, 선별 보존본은 [학기 기록](../../../../게임캡스톤디자인/진행기록/20261011_대화AI맵정보연결/00_수정기록.md)에 있다. 커밋·push·원격 공유는 수행하지 않았다.
