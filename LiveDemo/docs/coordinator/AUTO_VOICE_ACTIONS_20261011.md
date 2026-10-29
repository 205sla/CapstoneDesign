# 음성 지시 자동 실행 — 2026-10-11

사용자 요청: “버튼 누르는 방식이 아니라 진짜 바로 행동하도록 해줘”. 게임과 웹 패널의 요청 확정 버튼을 제거했다. 음성 연결 후 “AI 발판을 밟고 기다려”, “작업 취소해 줘”라고 말하면 기존 행동 AI와 Unreal 실행기로 자동 전달한다. 두 AI 구조와 팀원 맵·이동 실행기는 유지한다.

## 실행 흐름

1. GPT Live가 행동 요청을 `client delegation`으로 위임한다. 맵 설명·진행 질문은 공개 관측과 실행 결과로 대답한다.
2. 조정기가 해당 위임의 전사를 모으고 기본 **600ms** 동안 말끝의 수정·부정을 기다린 뒤 자동 제출한다. 전사만으로 실행하지 않는다. `COORD_VOICE_SETTLE_MS` 설정 범위는 100~2000ms다.
3. 일반 지시는 `voice_delegated` 출처로 행동 AI에 전달하고, 대상·후보 검사와 재관측 뒤 기존 엔진 실행기를 호출한다. 명시적인 단독 취소는 추가 판단 없이 기존 취소 경로를 사용한다. 모호한 대상은 확인 질문을 한다.
4. 새 발화·위임은 이전 제출 타이머를 무효화한다. 위임 시각 뒤의 새 발화는 새 위임이 필요하다. 이미 실행 중인 행동을 바꿀 때는 이전 취소 ACK/모델 종료 확인을 기다린다. 음성 종료·게임 재연결·명시적 취소·새 문자 지시도 대기 중 음성 제출을 폐기한다.

SDK에는 발화 완료 이벤트가 없다. 600ms는 앱의 전사 수집 대기이며 언어적 완료나 총 응답 지연을 보장하는 값이 아니다. 프롬프트는 [공식 위임 지침](https://developers.openai.com/api/docs/guides/live-prompting#delegation)의 `Backend tools`, `Delegate to the backend when`, `Do not delegate to the backend when` 구성을 따른다. 겹치는 AI 맞장구로 사용자 문장이 나뉘지 않도록 전사 그룹도 보완했다.

`dialogue.mode=automatic`, `dialogue.last_request`로 전달한 지시를 표시한다. `request.auto_submitted`/`request.auto_rejected` 진단 이벤트로 자동 제출을 추적한다. 구형 `/api/game/confirm`·`task.confirm` API와 `voice_confirmed` 출처는 호환용으로 남지만 현재 UI·실제 자동 음성 시험은 호출하지 않는다.

## 검증

| 범위 | 결과 | 근거 |
|---|---|---|
| 전체 Node | **140개 통과**, 실패 0 | `Saved/AutoVoice20261011/node-tests-final-04.tap` |
| 실제 GPT Live + Qwen + Unreal | **8개 통과**, API 오류 0, 정상 종료 | `auto-live-03/report.json` |
| 실제 Live 맵 질문 회귀 | **8개 통과**, 질문에 의한 행동 판단 없음 | `Saved/MapContext20261011/auto-voice-regression/report.json` |
| 실제 Chrome + 모의 게임 | **7개 통과**, 확정 버튼 없음·클릭 없는 음성 지시 상태 표시 | `browser/ui-report.json`, `browser/automatic-voice.png` |
| Unreal Editor / Game | Win64 Development 모두 성공 | `build-editor.log`, `build-game.log` |
| 실제 경민 맵 PIE 패널 | **1개 통과**, 오류 0·NavMesh 경고 1 | `panel/index.json`, `panel.log` |

자동 음성 시험은 `confirm`을 호출하면 실패하도록 설정했다. 합성 한국어 음성으로 인사 → 발판 지시 → 진행 질문 → 취소 → 재지시를 전달했다. 자동 제출 3회, 실제 Qwen 판단 2회, 취소의 추가 판단 0회다. NPC의 실제 AI 발판 접촉·유지, 플레이어 발판 접촉 후 문 열림, 출구 통과 후 작업 완료를 확인했다. 플레이어 접촉은 시험 스크립트가 주입했다. 최종 상태 `completed`, Live `finalized=true`, `error=null`이다.

첫 두 Live 시도는 행동 위임 없이 말로만 답해 시간 초과했다. 위임 프롬프트와 전사 그룹을 보완했고, 시험 PCM을 20ms 타이머 호출 횟수가 아닌 경과 시간으로 전송하도록 수정했다. Windows 타이머 간격이 늘면 이전 도구는 음성을 느리게 전달했다. 성공 회차는 경과 59,413ms에 PCM 59,400ms를 보냈다. 두 보완의 효과를 각각 분리 측정한 결과는 아니다.

첫 전체 Node 실패는 내보낸 계약 스키마에 새 출처가 빠진 문제였고 재생성했다. 후속 1개 실패는 문장 끝의 일반 답변을 맞장구로 합친 문제였으며 문장 경계를 보완했다. 실제 Live 성공 뒤 마지막 제품 보완은 명시적 취소·새 문자 지시가 대기 중 자동 제출을 무효화하는 경로이며 최종 Node 140개에 해당 회귀를 포함한다. 각 Live 보고서의 소스 해시와 최종 소스 스냅샷을 구분해 보존한다.

사람 마이크·스피커 청취 시험은 아니다. 실제 Live 전사에 일부 오인식·누락이 있었고, 이번 표본에서 Qwen은 올바른 발판을 선택했다. 다양한 표현·긴 지연·끼어들기의 반복 성공률과 사람 장치 검증은 후속이다. 맵 질문 회귀의 행동 선택기는 고정 시험용이며 Qwen 성능 시험과 구분한다.

## 적용·재실행

이 PC의 Editor/Game 빌드는 완료했다. 실행 중인 게임·Node 서버를 다시 시작하고 새 음성 연결을 만든다. **Play → I → 음성 연결** 후 말로 지시한다. 다른 PC는 우리 플러그인과 Node 코드를 함께 갱신·재빌드한다. 모델 서버는 LM Studio의 `qwen/qwen3-4b-2507`, localhost:1234를 사용한다.

```powershell
cd C:\Users\young\prg\School\CapstoneDesign
node --test LiveDemo/test/*.test.mjs
node LiveDemo/scripts/test-coordinator-ui.mjs
powershell.exe -NoProfile -File LiveDemo/scripts/make-game-voice-speech.ps1 -OutputDirectory Saved/AutoVoice20261011/speech
# 실제 Live는 별도 허용한 시험 키와 새 회차 이름으로 실행한다.
node LiveDemo/scripts/test-live-gameplay.mjs --key-file=<허용된-키-파일> --run=<새-회차>
```

기준 HEAD `cdb482e1cb388762c40f357e66beae379c7f9df7`, 브랜치 `codex/kyungmin-coordinator-connection` 위 미커밋 변경이다. 이번에 추가한 C++ 수정은 우리 `GPTLiveVoiceComponent`의 패널뿐이다. 이전 맵 맥락 수정과 기존 구조도 문서 변경을 보존했다. [학기 기록과 선별 근거](../../../../게임캡스톤디자인/진행기록/20261011_음성즉시행동/00_수정기록.md)에 연결하며, 커밋·푸시·배포는 수행하지 않았다.
