# GPT Live 실제 게임 시험 — 2026-10-08

**후속:** Claude 검토 이후 음성/게임 세션 수명과 취소·전사 순서, 시험 순서를 [우리 조정기에서 수정](REVIEW_FIXES_20261008.md)했다. Node 89개·실제 Qwen+엔진 19개·브라우저 5개 통과. 아래 401과 79개 시험은 최초 음성 시험 당시 결과이며, 실제 Live 전체 왕복은 아직 재시험하지 않았다.

시험 당시 기준 HEAD `0b0746dc7450e6855d8559773ee999ac13312062`, 작업 브랜치 `codex/kyungmin-coordinator-connection`. 최초 시험 당시에는 로컬 미커밋 상태였으며, 후속 사용자 요청에 따라 위 검토 후 수정과 함께 main에 반영하는 변경이다.

## 현재 결과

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
node LiveDemo/scripts/test-live-gameplay.mjs --key-file=C:\tmp\gpt-live-api-key.txt --run=02
```

시험은 실제 GPT Live의 client delegation, 설치된 Qwen, 실제 `LV_Kyungmin`의 NPC·발판·문·출구 이벤트를 연결한다. 한국어 SAPI 합성 PCM을 24 kHz 속도로 보내며, 화면 요청 확정과 플레이어 위치 이동은 시험 코드가 수행한다. **인사 → 유지 지시 → 진행 질문 → 취소·정지 확인 → 새 유지 지시 → 문 통과** 순서다. 완료한 퍼즐은 유지 후보를 다시 제공하지 않으므로 취소 시험을 통과 전에 수행한다. 새 결과를 기존 회차에 덮어쓰지 않도록 `--run`을 바꾼다.

선택 옵션 `--native-ui`는 게임 음성 패널에서 직접 연결하고 마이크를 음소거하면 시험 합성 입력을 시작하며, 반환 음성을 실제 엔진 오디오 경로로 전달하도록 준비한 경로다. 이 옵션은 **아직 실행 검증하지 않았다.** 사람의 발화·청취 시험과 자동 합성 시험을 구분한다.

결과는 `Saved/LiveGameplay20261008/<회차>/report.json`, 엔진 로그는 같은 폴더에 남긴다. Live 최종 종료 이벤트·사용량도 기록하되 키와 입력 오디오 원문은 보고서에 저장하지 않는다. 이번 `01` 회차는 인증 실패 당시 보고서이며 이후 수정 결과로 덮어쓰지 않았다.

현재 공식 계약은 [GPT Live 위임](https://developers.openai.com/api/docs/guides/live-delegation)과 [WebSocket 연결](https://developers.openai.com/api/docs/guides/voice-websockets?api=live)을 확인했다. 게임 모드는 client delegation 하나를 사용하며, 합성 음성 전송·위임 처리·엔진 완료·반환 오디오를 별도로 검증한다.
