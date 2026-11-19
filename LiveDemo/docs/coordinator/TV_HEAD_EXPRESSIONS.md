# TV 헤드와 독립 표정 분석

2026-11-12 구현. 기존 AI 동료의 머리를 CRT TV로 바꾸고, AI가 실제 출력한 대사의 말투에 따라 8종 표정을 표시한다. 대화·행동 판단은 각 조정기의 기존 구현을 사용하며 표정 분석은 별도 Node 자식 프로세스에서 실행한다.

## 작업 브랜치

| 작업 트리 | 브랜치 | 기준 HEAD |
|---|---|---|
| `.worktrees/tv-head-expressions-20261112` | `codex/tv-head-expressions-20261112` | main `593efea2` |
| `.worktrees/tv-head-lyh-20261112` | `codex/tv-head-lyh-20261112` | LYH-CoopAgent `d63b24a0` |
| `.worktrees/tv-head-sjy-20261112` | `codex/tv-head-sjy-20261112` | SJY-RuleBase `ecbe1530` |

각 폴더에 공통 플러그인·에셋·분석 모듈을 적용했다. SJY에는 Realtime 응답 식별자 어댑터도 포함한다. 원래 개발 폴더의 미커밋 작업은 수정하지 않았다. 이번 결과는 로컬 미커밋 변경이며 원격 병합·푸시 상태가 아니다.

## 실행

각 작업 트리에서 기존 조정기 실행기를 사용한다. 예를 들어 PowerShell에서 다음과 같이 절차 생성 맵을 열 수 있다. API 키는 기존 파일을 사용하고 로그에 기록하지 않는다.

```powershell
# LYH 작업 트리에서
./LiveDemo/scripts/run-coordinator-editor.ps1 -Map /Game/Maps/LV_ProceduralCoop -CooperativePlay -TypedVoice -ActionBackend openai -ApiActionModel gpt-6.1-terra -ApiActionReasoning high -ProceduralSeed 42

# SJY 작업 트리에서: 기존 Realtime 역할 해석 경로
./LiveDemo/scripts/run-coordinator-editor.ps1 -Map /Game/Maps/LV_ProceduralCoop -CooperativePlay -TypedVoice -DialogueBackend realtime_roles -ActionBackend openai -ApiActionModel gpt-6.1-terra -ApiActionReasoning high -ProceduralSeed 42
```

에디터에서 Play 후 기존 음성 연결 버튼을 사용한다. `-TypedVoice`를 빼면 기존 마이크 입력을 사용한다. 행동 모델을 로컬로 쓰는 기존 설정도 유지할 수 있다. 위 명령의 API 행동 모델은 TV 기능의 필수 조건이 아니다.

조정기 실행 모드에서는 `TV_HEAD_EXPRESSIONS=1`이 기본이다. 현재 프로세스에 `$env:TV_HEAD_EXPRESSIONS='0'`을 설정하면 분석 호출이 꺼진다. 캐릭터 외형도 원래대로 돌리려면 맵의 `PuzzleLabAIBridge`에서 `bUseTVHead`를 끈다. 런타임에 꺼도 숨겼던 머리 본을 복원하며, 다시 켜면 TV를 붙인다. 기본 Blueprint나 맵 자산은 수정하지 않는다.

## 구현 경계

```mermaid
flowchart LR
  H[사람 음성의 중간·최종 전사] --> O[공통 음성 관측 어댑터]
  L[Live / Realtime AI 대사와 PCM] --> O
  O --> V[기존 Unreal 음성 재생]
  O --> W[별도 표정 프로세스]
  W --> D[Decisions gpt-6-luna]
  D --> E[표정 ID·강도·신뢰도]
  E --> T[TVHeadComponent]
  V -->|소비 PCM 위치| T
```

- `src/expressions/decisions.mjs`: `POST /v1/decisions`에 AI 대사는 화자 모드, 사람 전사는 듣는 동료의 반응 모드로 전송한다. choice 8종과 intensity score를 검증한다. 게임 관측·행동 계획은 분석 입력이 아니다.
- `client.mjs`·`worker.mjs`: 별도 프로세스, 활성 요청 하나와 출처별 최신 대기 요청 최대 둘. AI 대기 요청을 먼저 처리하며 사람 업데이트가 AI 요청을 덮어쓰지 않는다. API 2.2초 제한·프로세스 3.2초 watchdog. 오류·거절·잘못된 출력은 안전한 상태 코드로 끝나며 기존 음성을 기다리게 하지 않는다.
- `speech-stream.mjs`: 기존 PCM 바이트와 전사 문자열을 보존한다. 세션 UUID, 발화 ID, revision, PCM sample 구간으로 표정을 연결한다. 늦은 결과·취소된 응답·다른 맵/세션 결과를 버린다.
- `native-controller.mjs`: 표현 이벤트가 밀리면 해당 이벤트를 버린다. 표정 때문에 음성 소켓을 닫지 않는다. 표정 진단에는 ID·선택 결과·지연만 남긴다.
- `GPTLiveVoiceComponent`: 기존 재생 큐가 소비한 sample 위치를 관측 이벤트로 제공한다.
- `UTVHeadComponent`: 실제 재생 중에는 해당 AI 발화 표정을 우선한다. 말하지 않을 때는 최근 사람 발화에 대한 반응을 표시한다. 음량으로 입을 보간하고 눈 깜박임·150ms 표정 전환을 로컬 처리한다.
- `APuzzleLabAIBridge`: 기존 `Companion` 참조를 사용한다. 절차 생성으로 나중에 설정되거나 교체되는 동료도 연결한다. 게임 행동·관측 계약에는 표정 필드를 추가하지 않는다.

표정은 neutral / happy / encouraging / curious / confused / surprised / concerned / apologetic이다. confidence 0.35 미만은 neutral이며 intensity는 0.65~1.35로 제한한다. 이 임계값은 구현 기본값이지 사람 시험으로 최적화한 값은 아니다.

## Unreal 외형

플러그인 `TVHeadExpressions` 안에 본체·화면 메시 2개, 표정 채널/눈 깜박임 텍스처 16개, 런타임 화면 머티리얼을 포함한다. 기존 `BP_AICharacter`의 `neck_02`에 부착하고 `head` 본만 숨긴다. 머리·몸이 하나의 스킨 메시인 실제 자산을 확인한 설정이다. TV에는 충돌·오버랩·내비게이션 영향이 없고 `Observation.Ignore` 태그를 붙인다.

화면은 R=눈, G=닫힌 입, B=열린 입 마스크를 조합한다. 청록색 발광의 unlit 머티리얼이므로 밝은 맵에서도 눈·입이 보인다. 화면 외형은 모델의 곡면을 사용한다. 제안했던 스캔라인·듣기 아이콘·연결 끊김 노이즈 효과는 이 버전에 포함하지 않았다.

원본·재생성 안내는 [SourceArt 안내](../../../SourceArt/TVHead/README.md), 최초 기획 이력은 [개발 계획](../../../Docs/TVHeadExpressionsPlan_20261112.md)에 있다. `Config/DefaultGame.ini`에 플러그인 콘텐츠 cook 경로를 명시했지만 패키지 배포 빌드는 별도 검증 대상이다.

## 검증과 한계

검증 수치와 보관 근거는 [검증 기록](TV_HEAD_TEST_RESULTS.md)을 따른다. 실제 대화 모델·실제 Decisions·실제 엔진 시험, 정해진 음성 패킷 시험, 모의 계약 검사를 구분한다.

Live 연속 출력은 공식 프로토콜에 audio-done 및 출력 PCM 시각이 없다. 700ms 무음으로 발화 경계를 추정하므로 정확한 문장/단어 정렬을 보장하지 않는다. Realtime은 response/item ID와 완료·취소 이벤트를 사용한다. 두 경로 모두 sample 위치는 믹서가 큐에서 소비한 위치이며 스피커의 물리적 출력 지연이나 음소별 립싱크가 아니다.

분석은 음성과 병렬이다. 짧은 대사의 늦은 결과는 마지막 실제 재생부터 1.6초 안에서 표시할 수 있지만 그보다 늦으면 적용하지 않는다. 기존 음성을 표정 도착까지 지연시키지 않는다. 장시간 같은 대사, 느린 API, 스트리밍 전사의 잦은 수정에서는 기본 얼굴이 보일 수 있다. 사람 협동 품질·마이크 대화·임의 스켈레톤 호환성은 이번 합성 입력 검사의 성공만으로 보장하지 않는다.

공식 근거: [OpenAI Decisions](https://developers.openai.com/api/docs/guides/decisions), [Live WebSocket 이벤트](https://developers.openai.com/api/docs/guides/voice-websockets#send-and-receive-events), [Unreal Python 자동화](https://dev.epicgames.com/documentation/ko-kr/unreal-engine/scripting-the-unreal-editor-using-python). 확인일 2026-11-12.


## 11-12 사람 반응 확장

사용자의 “AI가 말할 때는 AI 말 우선, 아닐 때는 사람 말 기반” 요구를 반영했다. 말하는 사람의 감정을 그대로 따라 짓는 분류가 아니라, 그 말을 듣는 AI 동료에게 어울리는 얼굴을 고른다. 칭찬·감사는 미소, 어려움은 걱정·격려가 가능하고 담담한 지시·사실은 neutral을 유지한다. 키워드별 표정 강제나 무작위 표정은 없다.

LYH는 기존 전용 `gpt-live-transcribe`에 VAD로 확인한 PCM을 발화 중부터 전송한다(`TV_HEAD_EXPRESSIONS=1`일 때). 보내는 PCM 총량과 발화 말미 commit, 최종 전사만 행동으로 전달하는 계약은 유지한다. 새 `partial_transcript`는 `presentation.user` 내부 이벤트로만 전달한다. 대화 모델의 불안정한 입력 자막은 얼굴 분석에도 사용하지 않는다. SJY는 Realtime의 `item_id`가 있는 speech_started / transcription.delta / completed를 관측한다. 부분 전사가 나오는 시점은 각 공급자에 달렸으며 항상 첫 음절부터 반응한다고 보장하지 않는다.

사람 발화는 별도 h 발화 ID와 revision으로 관리한다. 새 발화·음소거·취소·맵/세션 교체는 이전 반응을 무효화한다. 최종 전사는 부분 전사를 이어 붙이지 않고 교체한다. 확정 정정은 기존 부분 표정을 즉시 해제하며 늦은 판정은 폐기한다. 알 수 없는 이전 항목과 섞일 수 있는 clear 직후 첫 발화는 항목이 확인된 전사만 사용한다. 부분 항목 추정이 확정 commit과 다르면 얼굴만 초기화하고 기존 최종 전사 권한은 유지한다.

화면 우선순위는 실제 소비 중인 PCM으로 결정한다. AI 유성 구간과 250ms 이내의 짧은 공백에서는 AI 표정이 우선하며, 아직 판정이 없어도 사람 표정으로 대체하지 않는다. AI가 멈추면 4초 이내에 도착한 사람 반응을 적용한다. 유효한 사람 반응이 없다면 이미 재생한 AI 표정을 최대 1.6초 유지한다. 듣는 표정은 입을 움직이지 않는다. 오류는 해당 출처의 표정만 해제하며, worker 전체 오류는 둘 다 neutral로 돌아간다. 이 시간값은 초기 구현값이며 사람 품질 시험으로 최적화한 수치는 아니다.

공식 전사 이벤트·항목 순서 근거: [Realtime transcription](https://developers.openai.com/api/docs/guides/realtime-transcription), 확인일 2026-11-12.
