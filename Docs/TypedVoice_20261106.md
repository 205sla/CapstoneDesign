# 마이크 없이 글을 음성으로 보내기

2026-11-06. `codex/procedural-coop-20261103`, 기준 HEAD `1415109d6eff98c724f1bc6123a818fed6c1c422`에서 구현했다. 사용자가 설치된 edge-tts 사용과 Microsoft로 입력 문장 전송을 선택했다. 아래 시험 수치는 최초 구현 시점이며 main 반영 검증은 [게시 기록](TypedVoicePublication_20261106.md)을 따른다.

## 사용

1. 기존 에디터에서 편집한 내용이 있으면 저장하고 닫는다. 개발용 `Tools/Optional/Start-Test1016-TTS.cmd`를 실행한다.
2. 열린 `LV_Test1016_Observation`에서 **Play → I**로 음성 패널을 연다. 이미 보이면 I를 누를 필요 없다.
3. **글로 말하기 (TTS · 마이크 사용 안 함)**가 선택된 상태에서 **음성 연결**을 누른다. 키 파일 기본 경로는 `C:\tmp\gpt-live-api-key.txt`이며, 없으면 패널에 직접 입력한다.
4. 연결된 뒤 새 입력칸에 말할 내용을 적고 **Enter** 또는 **음성으로 보내기**를 누른다. 한 번에 1~300자, 합성·전송 중 중복 전송은 차단한다.
5. AI 답변은 기존처럼 게임에서 재생된다. 입력칸 밖 게임 화면을 클릭한 뒤 I로 패널을 숨겨 플레이할 수 있다. 시험을 마치면 **종료**를 누른다.

기본 목소리는 한국어 `ko-KR-SunHiNeural`이다. 현재 UI에는 목소리 선택기를 추가하지 않았다. 다음 문장을 미리 쓰는 것은 가능하지만 전송 대기열에 쌓지는 않는다.

**입력 음성 중단**은 아직 보내지 않은 음성만 중단한다. 이미 인식·실행된 게임 행동을 되돌리는 버튼이 아니다. 행동 취소는 새 문장으로 말하거나 기존 게임 행동 취소 기능을 사용한다. **입력 끄기**도 합성/남은 전송을 버리고, 다시 켜도 이전 말을 재생하지 않는다.

Windows SAPI·가상 마이크·Stereo Mix·VB-CABLE은 필요 없다. 사용자 선택에 따라 **일반 실행에서는 TTS 선택 항목과 입력 UI를 숨긴다.** 개발용 실행기나 명시적인 `-GPTLiveTypedVoice` 옵션으로 열었을 때만 표시한다. 마이크 모드로 전환해도 해당 실행에서는 다시 TTS를 선택할 수 있다. 다른 맵은 공통 실행기에 `-TypedVoice`를 추가한다. 파일 속성의 Hidden은 Git에 유지되지 않으므로 루트 실행 목록에서 개발 도구 폴더로 옮겼다.

## 설치와 데이터 흐름

이 PC의 Python에서 **edge-tts 7.3.1** 및 ffmpeg를 확인하고 실제 합성했다. 확인한 설치/모델 저장소에서는 별도 오프라인 한국어 TTS 모델을 찾지 못했다. Whisper는 음성 인식용이다. PC 전체의 모든 위치를 완전 탐색했다는 뜻은 아니다.

edge-tts 패키지는 로컬에 설치되지만 **합성은 Microsoft 온라인 서비스**를 이용한다. 인터넷이 필요하며 입력 문장을 보낸다. [공식 설명](https://github.com/rany2/edge-tts). 이후 합성 음성은 기존 OpenAI Live·확정 전사 API를 거친다. 이번 실행기의 행동 AI는 Terra high다. 기존 API 인증·비용 조건이 적용된다.

```text
게임의 글 입력 → Node → edge-tts(Microsoft) → MP3
→ ffmpeg(24 kHz / mono / PCM16) → 시간에 맞춘 음성 스트림
→ 기존 Live 대화·확정 전사 → 기존 행동 AI → Unreal
```

입력 원문을 AI의 대화 이력·확정 전사·게임 행동 명령으로 직접 삽입하지 않는다. 따라서 음성 인식 오류가 그대로 나타날 수 있다. **TTS 전송 완료는 이해나 게임 행동 완료를 뜻하지 않는다.** 원문은 `tts.request` 진단 로그에 별도로 남아 실제 전사와 대조할 수 있다.

다른 PC에서는 Python 환경에 `edge-tts==7.3.1`과 ffmpeg를 준비하고 Node 의존성 설치 및 Unreal 플러그인 재빌드가 필요하다. `TTS_PYTHON`, `TTS_FFMPEG` 환경 변수로 실행 파일 경로를 지정할 수 있다. 없으면 Windows 사용자 홈의 miniconda3를 찾고, 그 외에는 PATH의 python/ffmpeg를 사용한다. 한국어 입력은 UTF-8 stdin으로 전달하며 셸 명령/프로세스 인수에 넣지 않는다. 미디어는 메모리에서 처리한다.

## 수명과 실패 처리

- 음성 세션·월드 식별자에 입력을 묶고 취소/종료/재시작 후 늦게 끝난 합성은 폐기한다. 마이크와 TTS는 같은 세션에서 섞지 않는다.
- 이전 Node 서버가 TTS를 지원하지 않으면 연결 전에 안내한다. 입력 ID 중복 차단, 자동 재전송·텍스트 명령 우회 없음.
- 합성/변환 단계별 45초 제한, 최대 60초 PCM. 전송 시계의 500ms 초과 지연과 통신 실패는 명시적으로 중단한다.
- 오류/취소 시 입력창이 비어 있으면 원문을 복원한다. 새 초안이 있으면 덮어쓰지 않는다.
- `tts_synthesis_unavailable`, `tts_edge_missing`: Python 경로·해당 환경의 edge-tts 설치 확인.
- `tts_synthesis_failed`, `tts_timeout`: 인터넷/온라인 합성 상태 확인 후 수동 재전송.
- `tts_conversion_unavailable`/`tts_conversion_failed`: ffmpeg 경로·변환 확인.
- `tts_audio_clock_stalled`, `tts_audio_transport_failed`: 음성 연결을 다시 시작한다.

## 검증과 한계

| 범위 | 2026-11-06 결과 |
|---|---|
| 실제 Edge 합성 + ffmpeg | 6.936초/332,928 PCM bytes, 생성 2.382초, 1건 |
| UE 5.8.3 Editor Development 빌드 | 성공 |
| Node 전체 / 필수 인터페이스 | 579/579 · 31/31 |
| Unreal 네이티브 | `GPTLive.Native.` 7/7, 신규 TypedVoice 포함 |
| 실제 게임 + Edge + Live/전사 + Terra high | 별도 표현 회차에서 마이크 없는 연결·인사·레버 발화·실제 레버 활성·문 질문·합성 중 취소 6조건 확인 |
| 실제 화면 조작 | 한국어 표시·Enter 전송·입력 제거/합성 상태·확정 전사 확인 |

원본은 `Saved/TypedVoice20261106/`, 장기 보관은 학기 문서 S-212다. 단위 시험은 중복·취소·늦은 응답·맵 변경·연결 종료·음소거·크기 제한·시계 지연·기존 마이크 경로를 대조한다. 모의 수명 검사를 실제 재시작/장애 시험으로 표현하지 않는다.

실패와 시험 도구 오류도 보존했다.

- engine-01: 시험 설정의 행동 모델 URL 누락으로 로컬 자동 탐색이 API 토큰 제한과 충돌했다. 공통 실행기와 같은 URL을 시험 도구에 넣었다. 제품 모델 선택은 수정하지 않았다.
- engine-02: Python snake_case 속성이 `-game`에서 인식되지 않아 실제 리플렉션 이름으로 수정했다. 제품 음성 실패가 아니다.
- engine-03: “네가 조작할 수 있는…”이 “내가 조작할 수 있는…”으로 확정 전사되고 레버가 활성화되지 않아 실패했다. 전송·답변 성공과 행동 실패를 구분한다. 해당 발음을 하드코딩해 교정하지 않았다.
- engine-04: 별도 입력 “노란 레버를 한 번 당겨 줄래?” 등에서 위 6조건을 통과했다. 이후 UI 대기 5분 초과 오류인데 보고 도구가 `ok:true`를 유지한 결함도 발견했다. **원본은 보존하며 전체 성공으로 인용하지 않는다.** catch에서 `ok:false`로 수정하고 구문 검사했다. 대기 시간 초과 경로의 재실행은 하지 않았다.
- 같은 회차에서 문 상태에 대한 AI의 긴 반복 발언을 화면/로그로 관측했다. 원인은 이번에 확정하지 않았다. TTS 입력 성공을 자연스러운 대화 품질 검증으로 표현하지 않는다.
- 초기 제한 환경의 Node 4건은 loopback `EACCES`; 동일 검사는 권한 있는 환경에서 통과했다. 실패 원본도 보존한다.

확정 전사는 쉼에 따라 나뉠 수 있다. 실제 UI 입력 “고마워. 이제 잠깐 쉬자.”도 2개로 전사되었다. 기존 전사/대화 연결 정책을 유지했다. 실제 사람 마이크·한국어 IME 조합 입력·장시간 대화·여러 방 완주·모든 발음/다른 PC는 미검증이다. UI 한국어 입력은 자동 입력으로 확인했다.

## 자동 시험 재실행

프로젝트 루트에서 실행한다. 출력 폴더는 새 이름이어야 하며 실제 외부 API 비용이 발생한다.

```powershell
node LiveDemo/scripts/test-typed-voice-engine.mjs --output=Saved/TypedVoiceNewRun --editor="C:/Program Files/Epic Games/UE_5.8/Engine/Binaries/Win64/UnrealEditor-Cmd.exe" --key-file="C:/tmp/gpt-live-api-key.txt" --variant=alternate
```

`--variant=alternate`를 빼면 전사 오류가 관측된 원래 문장으로 시험한다. 기대 결과를 실행 전에 `expectations.json`에 저장한다. 실제 행동을 순간이동/강제 상태 변경으로 통과시키지 않는다. `--interactive`는 화면/오디오가 있는 시험 창을 띄운다. `--ui-wait`는 검증 후 최대 5분 기다리므로 UI 점검 때만 추가하고, 끝나면 출력 폴더에 `ui-done.json`을 만들어 종료한다. 기본 자동 시험은 대기 없이 끝난다.

주요 소스: `LiveDemo/src/typed-voice-input.mjs`, `typed-voice-provider.mjs`, `scripts/edge-tts-input.py`, 네이티브 `GPTLiveVoiceComponent`. 맵·관측·프롬프트·행동 판단 규칙은 TTS 작업에서 수정하지 않았다. 최초 검증 때는 미커밋이었고, 이후 사용자의 main 반영 요청은 [게시 기록](TypedVoicePublication_20261106.md)에 별도로 남긴다.
