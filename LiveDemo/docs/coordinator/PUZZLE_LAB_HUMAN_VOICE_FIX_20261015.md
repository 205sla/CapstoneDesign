# 2026-10-15 Puzzle Lab 사람 음성 실패 후속 수정

**2026-10-15 21:29 사람 마이크 재시험 — 부분 동작:** 레버·버튼은 실제 이동·조작 완료, 발판은 문이 닫힌 상태에서 경로 없음으로 실패했다. 재생 빈 큐 콜백 13회·초기 관측 만료 1회, 자유 표현의 불필요한 질문·후속 발화 보류가 남았다. [실시간 재시험·시각 대조·근거](PUZZLE_LAB_HUMAN_MIC_RETEST_20261015.md). 제품 추가 수정·커밋·푸시 없음. 아래 기록은 작성 시점 기준이다.

[앞선 두 로컬 STT 분석](PUZZLE_LAB_HUMAN_VOICE_ANALYSIS_20261015.md)에서 확인한 요청 누락을 수정했다. 자유 표현이 위임되지 않아도 같은 Qwen의 의도 확인으로 연결하고, 잘린 말은 되묻고, 이미 원하는 상태인 장치를 반대로 토글하지 않도록 보완했다. 네이티브 재생의 고정 재충전 대기를 줄이고 입력·출력 PCM을 분리해 기록할 수 있게 했다.

## 수정 범위

- **위임 누락:** 최신 발화가 안정된 뒤 인사 외 발화를 제한 시간 안에 같은 행동 AI의 admission으로 보낸다. 표현 목록은 대기 시간을 줄이는 힌트이며 실행 권한이 아니다. 알려진 요청/약속은 약 1.2초 뒤 재위임 안내 후 최대 1.2초 추가 대기, 그 밖의 발화는 기본 약 5초 뒤 같은 경로로 확인한다. 새 말끝·부정·정정은 기존 요청을 철회하거나 다시 안정화하고, 늦은 위임은 중복 실행하지 않는다.
- **작은 로컬 모델의 판단:** admission에는 현재 실행·필요 대화·최신 발화만 전달하고 후보 선택 규칙을 분리했다. 완료된 실행을 진행 중으로 예시화하던 입력도 제거했다. Live의 마침표 유무가 판단을 바꾸지 않도록 모델 입력의 문장 끝 표시를 통일하되, `닫`과 `닫아봐`의 실제 단어는 바꾸지 않는다. 원본 전사·게임 로그는 그대로 유지한다.
- **목표 상태 대조:** 같은 Qwen이 내부 응답 `desired_device_active`로 원하는 상태를 명시한다. 코드가 관측 `device_active`와 비교해 이미 충족된 목표의 interact를 확인 질문으로 바꾼다. 상태를 지정하지 않은 작동·버튼 누르기·이동·대기는 null이다. 모델용 필드이며 Unreal 실행 계약·후보·guard는 그대로다. 별도 의도 모델은 추가하지 않았다.
- **근거 없는 발언:** 프롬프트에서 엔진 접수 전 실행 약속, 완료 전 도착 주장을 금지한다. 알려진 긍정 실행/완료 표현이 현재 요청의 엔진 상태와 맞지 않으면 `speech.ungrounded_claim`을 기록하고 검증된 상태를 commentary로 전달한다. 강제 instructions 주입이나 음절 삭제는 하지 않는다. 이 표현 검사는 모든 자연어를 판별하는 의미 모델이 아니며, commentary ACK를 실제 정정 발화 완료로 간주하지 않는다.
- **대화용 관측:** 공개 장치 9개·허용 행동·상태·플레이어 상대 위치를 유지하면서 내부 세션 ID, 중복 BP 속성, 반복 식별자를 줄였다. 유일한 BP label만 대화용 별칭으로 쓰고 원본 행동 관측 ID는 유지한다. 5초 신선도 제한을 늘리지 않았다.
- **재생:** 최초 버퍼는 500ms, 조용한 구간의 재충전은 관측한 최대 패킷 간격+100ms를 300~500ms로 제한한다. 발성 PCM이 없는 조용한 구간에서만 기다리며 모든 PCM을 유지한다. 입력 인식·서버 생성·실제 스피커 출력 전체의 끊김이 해결됐다는 뜻은 아니다.

## 최종 직접 검증

| 검증 | 결과 | 범위 |
|---|---:|---|
| Node 전체 | 228/228 | 전사 정정·중복·원격 작업·상태 목표·공개 관측 회귀 |
| Unreal `GPTLive.Native` | 4/4 | PlaybackJitter / RuntimeKey / StreamingPCM / VoiceStatus |
| Editor Development 빌드 | 성공 | UE 5.8.3, Win64 |
| 실제 Qwen + Unreal 전사 복구 | 6/6 | 잘린 말, 이미 닫힘, 열기, 부정 정정, 마침표 없는 닫기, 정보 질문 |
| 실제 Qwen + 기존 맵 행동 | 7/7 | 대기, 레버, 문 경로, 버튼, 발판 점유·이탈, 두 발판 조건 |
| 실제 Live + Qwen + Unreal | 6/6 | 합성 한국어, 연결·인사·맵 응답·열기·부정·닫기 |

실제 Live 최종 회차의 최초 맵 전송은 **3,101바이트·10조각**, 연결 확인 뒤 최초 채택까지 약 **4.01초**였다. 이전 사람 회차는 5,259바이트·17조각·약 10.35초였다. 서로 다른 세션 비교이며 전송량 외 네트워크/서버 조건도 다르다. 최종 맵 unavailable 0회, 알려진 근거 없는 실행/완료 표현 감지 0회, 엔진 실행 접수 2건이다. 맵 질문 시험은 관측 전달·응답·비실행을 검사하며 설명의 모든 인과 추정을 인증하지 않는다.

기존 긴 실제 Live 패킷 타이밍을 C++ FIFO에 재생한 시험은 빈 큐 **0회**를 유지하면서 총 재충전 대기를 **4,545.5 → 4,091.0ms**로 줄였다. 사용자 영상의 최대 간격 251.2ms에 대응하는 재충전 목표는 351.2ms다. 이는 기록 타이밍 재생 결과이며 이번 사람 장치 청취 실측이 아니다.

| 실제 회차 / 항목 | 판정 |
|---|---|
| human-text-05 / recovered_transcript_clipped | 통과 |
| human-text-05 / recovered_transcript_already_closed | 통과 |
| human-text-05 / recovered_transcript_open | 통과 |
| human-text-05 / recovered_transcript_negative_correction | 통과 |
| human-text-05 / recovered_transcript_close | 통과 |
| human-text-05 / recovered_transcript_information | 통과 |
| human-local-03 / plate_observation | 통과 |
| human-local-03 / local_wait | 통과 |
| human-local-03 / local_lever | 통과 |
| human-local-03 / open_door_navigation | 통과 |
| human-local-03 / local_button | 통과 |
| human-local-03 / local_plate | 통과 |
| human-local-03 / two_plate_door_and_release | 통과 |
| human-voice-04 / live_connect | 통과 |
| human-voice-04 / voice_greeting | 통과 |
| human-voice-04 / voice_map_delivery_and_response | 통과 |
| human-voice-04 / voice_human-open | 통과 |
| human-voice-04 / voice_human-negate | 통과 |
| human-voice-04 / voice_human-close | 통과 |

## 중간 실패도 보존

- human-text-01: 단순 프롬프트 보강만으로는 잘린 `닫`을 추측해 실행했다. 의도 입력 분리·명시 예시·현재 상태 대조를 추가했다.
- human-text-02/03, human-voice-01: 이미 완료된 작업을 진행 중 예시로 바꾸던 입력과 의도 판단 문맥 때문에 완전한 지시에도 확인 질문이 나왔다.
- human-local-final: 새 JSON 필드가 action 분기 맨 앞에 있어 대기·발판 지시를 불필요하게 질문했다. kind를 먼저 선택하는 기존 분기 형태를 유지하도록 수정했다.
- human-local-02 / human-text-final: 여러 실제 게임 세션 시험 중 model_http_error가 발생했다. 동일 입력을 단독 재호출하면 HTTP 200이었고 최종 검증은 한 세션씩 수행했다. 서버의 일시 실패 원인 자체는 확정하지 않는다.
- human-voice-03: `닫지 마`의 끝이 Live 전사에서 누락됐고, 완전한 `닫아봐`도 마침표가 없을 때 되물었다. 전자는 실행 0건으로 보류했고, 후자는 문장 끝 표시 통일 후 실제 Qwen에서 마침표 유무 양쪽을 재검증했다. 외부 음성 인식의 누락 가능성은 남는다.
- node-01의 22건은 샌드박스 localhost 차단(EACCES/fetch 실패), node-03의 2건은 변경한 모델 응답 필드를 누락한 시험 fixture였다. 수정 후 최종 228개가 통과했다.

## 실제 사용과 남은 확인

이 PC의 Editor 플러그인은 빌드됐다. 새 에디터·Node relay·음성 세션으로 적용한다. 기존 CMD는 Puzzle Lab을 열고 키 파일이 있으면 가려진 입력칸을 채운다. Play 후 음성 연결로 사용한다.

사람의 마이크·스피커를 통한 새 청취 시험은 수행하지 않았다. 앞선 OBS 개인 녹음은 외부 API에 보내지 않았으며 새 API 시험에는 승인된 합성 한국어와 게임 관측만 사용했다. 외부 Live의 잘린 전사, 생성 음성 공백, 자유 표현 전체를 코드 수정으로 없앴다고 주장하지 않는다. 명령 누락·불완전 발화·말과 실행 상태의 불일치에 대응하는 경로를 구현하고 위 조건에서 검증했다.

필요 시 Unreal 실행 인수에 `-GPTLiveAudioTrace`를 명시해 진단할 수 있다. 기본은 꺼짐이다. 켜면 Git 제외 `Saved/VoiceDiagnostics/<세션>/`에 input.pcm(리샘플 후 입력), output.pcm(수신 후 재생 전), timing.jsonl, format.json이 생긴다. PCM16 little-endian / mono / 24kHz, 스트림당 최대 10분이며 종료 시 파일을 닫는다. 개인 녹음을 포함하므로 보고 근거에 자동 복사하지 않는다. 원음 변환 예: `ffmpeg -f s16le -ar 24000 -ac 1 -i input.pcm input.wav`.

공식 Live 문서는 [thinking/commentary/instructions의 전달 목적](https://developers.openai.com/api/docs/guides/live-delegation#send-the-right-kind-of-update)을 구분한다. 이번에는 조용한 문맥 갱신과 검증된 상태 안내를 사용하며 강제 중단용 지시를 추가하지 않았다.

## 재현·근거

기준 HEAD `cdc1b1521d555a9a9e23f49c98114d4017618539` 및 기존 미커밋 변경, Qwen `qwen/qwen3-4b-2507` / LM Studio localhost, UE 5.8.3, Node 22.17. 기존 변경을 보존했고 커밋·푸시하지 않았다.

```powershell
cd LiveDemo
node --test --test-concurrency=1 test/*.test.mjs
cd ..
node LiveDemo/scripts/test-puzzle-lab.mjs --run=human-text-next --transcript-recovery --human-voice-regression
node LiveDemo/scripts/test-puzzle-lab.mjs --run=human-local-next
# 합성 음성 파일이 준비된 로컬 유료 API 시험
node LiveDemo/scripts/test-puzzle-lab.mjs --run=human-voice-next --voice-only --key-file=C:\tmp\gpt-live-api-key.txt --voice-cases=human-open:interact,human-negate:none,human-close:interact
```

임시 결과는 `Saved/HumanVoiceFix20261015/` 및 `Saved/PuzzleLabFix20261015/human-*`에 있다. 원본 입력/출력 PCM 없이 수행한 NullRHI 통합 시험과 네이티브 FIFO 시험을 구분한다. [학기 기록·선별 원문·해시](../../../../게임캡스톤디자인/진행기록/20261015_사람음성오류수정/README.md). 로컬 보관이며 외부 백업·공유·제출 완료가 아니다.
