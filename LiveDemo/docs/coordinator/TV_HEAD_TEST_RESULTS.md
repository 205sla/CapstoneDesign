# TV 헤드 검증 기록 — 2026-11-12

[실행·구조·브랜치 안내](TV_HEAD_EXPRESSIONS.md). Windows / Unreal 5.8.3 / Node 22.17.0. 코드는 각 기능 브랜치의 미커밋 변경이다.

## 최초 구현 시점의 결과

| 범위 | 결과 | 구분·근거 |
|---|---|---|
| 공통 main 기준 Node 전체 | 592/592 | 로컬 회귀, `tv-head-expressions-20261112/Saved/TVHeadRuntime_20261112/node-tests-full.log` |
| LYH 기준 Node 전체 | 604/604 | `tv-head-lyh-20261112/Saved/TVHeadRuntime_20261112/node-tests.log` |
| SJY 기준 Node 전체 | 626/626 | `tv-head-sjy-20261112/Saved/TVHeadRuntime_20261112/node-tests-v2.log` |
| LYH 최종 음성·TTS·표정 검사 | 37/37 | 진단 이벤트 추가 이후 `node-final-targeted.log` |
| Unreal Editor C++ | 공통·LYH·SJY 빌드 성공 | 각 트랙 `build-final.log`; 이전 빌드 로그도 보존 |
| Unreal 표정 수명 자동 검사 | 1/1 성공 | `native-tests-final.log`, `TVHead.Presentation.Lifecycle` |
| 실제 Decisions 한국어 분류 | 개발 8/8, 별도 사례 12/12 | `model-evaluation.json`, 사전 고정 `expression-cases.json` |
| 실제 Unreal + 실제 Decisions + 정해진 PCM | 10개 확인 통과 | 공통 `engine-v4/report.json`; happy/apologetic/confused/concerned, 종료 neutral, 연결 해제 |
| 실제 LYH Live + Decisions + Unreal | 인사/감사 각 7개 확인 통과 | LYH `actual-live-v1`, `actual-live-gratitude`의 `report.json` |
| 실제 SJY Realtime + Decisions + Unreal | 인사/감사 각 7개 확인 통과 | SJY `actual-realtime-v1`, `actual-realtime-gratitude`의 `report.json` |

여기서 경로가 `Saved/...`로 시작하는 실행 원본은 덮어쓸 수 있는 임시 경로다. 보고 근거로 사용한 JSON·로그·PNG·코드 해시는 학기 문서 `진행기록/20261112_TV헤드런타임구현/근거/`에 선별 복사하고 SHA-256 목록을 남긴다. 원본 실패 회차도 보관한다.

실제 대화 시험은 `LV_ProceduralCoop`, 시드 42에서 합성 한국어 입력을 기존 TTS 기능으로 보냈다. 대화 모델 출력과 표정 판단은 실제 API를 호출했다. 인사는 양쪽 모두 neutral로 분류됐고, 감사 표현을 요청한 별도 입력은 양쪽 모두 happy가 실제 재생 중 표시됐다. LYH 최종 happy 분석 지연 350ms·confidence 0.51, SJY 225ms·0.71이다. 이는 해당 두 응답의 값이며 일반 성능 수치가 아니다.

각 실제 경로에서 동료의 TV 부착, 실제 음성 연결, 발화 중 판정 결과 표시, 연결 종료 후 neutral, TV를 단 동료 이동, 원래 머리 복원, TV 재부착을 검사했다. 이동은 시험 하네스가 기존 AIController에 보행 요청을 보낸 것이며 새 행동 모델의 의도 이해 시험은 아니다. 기존 NPC 위치를 강제로 이동시키지 않았다. 화면 구도를 위한 플레이어 카메라 배치는 시험용이다.

분류 20개는 첫 모델 실행 전에 허용 표정을 정했다. 부정문·인용·정정·정보 질문·사과·걱정·지시문처럼 보이는 인용 대사를 포함한다. 검사 후 프롬프트나 허용 표정을 결과에 맞춰 바꾸지 않았다. API 왕복 지연은 최소 224ms, 중앙값 269.5ms, nearest-rank p95 564ms, 최대 2,138ms였다. 첫 호출도 포함하며 음성 입력→스피커 출력 전체 지연이 아니다. 20문장 일치는 사람 감정 판단의 일반 정확도를 입증하지 않는다.

## 관측한 실패와 조치

최종 검토에서 분석 오류가 났을 때 이전 유효 표정도 해제하도록 보완했다. 오류 이벤트는 표정 캐시만 지우므로 PCM 입 움직임은 계속된다. 이 보완 후 세 브랜치를 다시 빌드하고, 정상→API 오류→neutral 및 입 움직임 유지 검사를 추가한 네이티브 자동 검사가 통과했다. 앞의 실제 API·렌더 증거는 정상 경로에서 수집한 것이며 이 오류 분기의 성공을 실제 API 장애 유발 시험으로 표현하지 않는다. 수정 전·최종 코드 해시와 번들은 별도로 보존했다.

- 첫 Node 전체 검사는 제한 환경의 loopback/process 권한과 LFS 음성 fixture 누락 때문에 실패했다. LFS 복원과 필요한 실행 권한 후 공통 전체 592개를 통과했다.
- 첫 Unreal 자동 검사는 등록하지 않은 컴포넌트를 tick한 하네스 오류였다. 두 번째는 이미 초기화된 시험 World를 다시 초기화한 오류였다. 기존 프로젝트 검사와 같은 World context·컴포넌트 등록 수명으로 고친 3회차가 통과했다. 제품 판정을 완화하지 않았다.
- 엔진 fixture 1회차는 Python 플레이어 접근 API 오류, 2회차는 시험 세션이 connecting 상태를 생략한 오류였다. 3회차는 Windows 타이머/렌더 부하로 PCM 전송이 예상 벽시계 시간보다 늦어 종료 판정이 빨랐다. 전송 완료와 실제 재생 소진을 관측하는 4회차에서 10개를 통과했다.
- 실제 음성 하네스의 진단 객체에 snapshot을 추가했고, Windows에서 Python이 읽는 JSON의 rename 일시 잠금에는 제한된 재시도를 적용했다. 두 트랙 실제 시험은 그 이후 별도 폴더에서 실행했다.
- SJY 첫 전체 검사는 기존 SJY HTTP 어댑터 시험 1개가 `model_transport_unconfirmed`로 실패했다(625/626). 표정/게임 코드는 바꾸지 않고 관련 검사를 분리 실행해 통과했으며, 이후 전체 검사에서 626/626을 확인했다. 첫 실패 로그를 삭제하지 않았다.
- LFS checkout 후 새 작업 트리의 Git stat cache가 기존 에셋을 변경으로 표시했다. 각 트랙 기존 LFS 1,196개를 원래 OID의 SHA-256과 대조해 전부 동일함을 확인했다. 동일 파일만 인덱스 통계를 동기화했고 staged diff는 0이다.

## 최초 구현 시점의 한계

- 실제 마이크·사람 자유 대화·팀원 사람 시험·패키지 빌드·장시간 세션은 미실행이다. Visual Studio 코드 화면과 실행 영상은 이번 구현 검사의 PNG로 대체하지 않는다. 발표용 두 자료는 별도 준비 과제다.
- 실제 인사 시험은 표정 연결을 관측한 뒤 세션을 종료했다. 특히 LYH의 첫 인사 응답은 합성 입력의 첫 구간에 답했으므로 전체 입력 이해 검증이라고 하지 않는다.
- Live 감사 출력 원문에는 어색한 전사/문자 조각이 관측됐다. 원문은 보고서에 보존했고 표정 표시를 위해 숨기거나 대사를 고치지 않았다. 대화·전사의 품질 개선을 이번 표정 기능의 성과로 포함하지 않는다.
- Live 발화 경계는 700ms 무음 추정이며 단어 정렬은 보장하지 않는다. Realtime은 실제 response/item ID를 보존한다. 입은 재생 PCM 음량 기반이며 음소 립싱크가 아니다.
- 기획의 스캔라인·듣기 아이콘·신호 노이즈 연출은 미구현이다. 이번 구현 범위는 TV 외형, 8종 표정 선택, 눈 깜박임, 입 움직임, 수명·실패 격리다.

## 재현 명령

각 작업 트리의 `LiveDemo`에서 실행한다. 키 내용은 명령행에 넣지 않는다.

```powershell
npm test
node scripts/test-expressions-model.mjs --key-file=C:/tmp/gpt-live-api-key.txt --output=../Saved/TVHeadRepeat/model.json
node scripts/test-tv-head-engine.mjs --key-file=C:/tmp/gpt-live-api-key.txt --output=../Saved/TVHeadRepeat/controlled
# LYH: 실제 Live의 감사 표현
node scripts/test-tv-head-voice.mjs --gratitude --key-file=C:/tmp/gpt-live-api-key.txt --output=../Saved/TVHeadRepeat/live
# SJY: 실제 Realtime의 감사 표현
node scripts/test-tv-head-voice.mjs --gratitude --backend=realtime_roles --key-file=C:/tmp/gpt-live-api-key.txt --output=../Saved/TVHeadRepeat/realtime
```

`test-tv-head-voice.mjs`는 새 출력 폴더를 요구하며 기존 결과를 덮어쓰지 않는다. 재현 입력·기대 조건은 모델 호출 전 `expectations.json`으로 저장한다. 원래 작업 트리 보존 및 최종 파일 목록은 학기 기록의 근거 manifest를 함께 확인한다.


## 후속: 사람 발화 반응과 우선순위 — 11-12

사용자는 실제 LYH 마이크 대화 뒤 “거의 같은 표정”이라고 보고했다. 해당 세션의 표정 판정 27건은 neutral 25, happy 1, curious 1이었다. 위치·상태 설명이 대부분이었고 사람의 칭찬·어려움은 분석 입력에 포함되지 않았다. 과거 화면 전환 로그가 없어 실제 표시 시간을 이 판정 수치에서 추정하지 않는다. 새 요구에 따라 AI 재생 우선 / 그 외 사람 발화 반응을 구현했다. 기존 원본과 실패 회차는 보존한다.

| 검증 | 결과 | 이번 Saved/TVHeadReaction_20261112 근거 |
|---|---|---|
| 최종 Node 전체 | 공통 602/602, LYH 614/614, SJY 636/636 | 각 작업 트리 node-release.log |
| 최종 부분 전사·표정·권한 검사 | 45/45 | 공통 node-targeted-final-45.log |
| 행동 인터페이스 | LYH·SJY 각각 31/31 | interface.log |
| Editor 빌드 | 공통·LYH·SJY 성공 | build-v2.log |
| Unreal 수명·우선순위 | 성공, 1개 시험 안의 듣기/재생/유지/정정/취소/오류 검사 | LYH native-tests-v2.log |
| 실제 듣기 분류 API | 개발 3/4 + 사전 별도 사례 10/10 = 13/14 | 공통 listener-model-v1.json |
| 실제 스트리밍 ASR + Decisions | 발화 종료 전 중간 전사와 반응, partial 38개 | 공통 actual-asr-v1.json |
| 실제 Unreal + 제어된 중첩 입력 + 실제 Decisions | 8개 확인 통과 | LYH engine-priority-v2/report.json |
| 실제 LYH 전사·대화·Decisions·Unreal | 듣기 happy / AI 말 우선 포함 8개 확인 통과, partial 10개 | actual-live-v3/report.json |
| 실제 SJY 전사·대화·Decisions·Unreal | 짧은 응답 입력에서 8개 확인 통과 | actual-realtime-short-v4/report.json |

모델 분류의 정정 발화 한 건은 기대한 사과·걱정 대신 confused(confidence 0.35)였다. 기대값이나 프롬프트를 사후에 바꾸지 않았다. 기쁨·걱정 화면 차이는 엔진 PNG로 확인했다. 입력 음성은 합성 음성이며 사용자 자유 대화 품질을 통과로 판정하지 않는다.

후속 실패: 전체 검사 첫 회는 샌드박스 loopback EACCES, SJY 첫 회는 새 음소거 검사에 필요한 모의 객체 메서드 누락이었다. 엔진 중첩 1회는 촬영/타이머 중 AI 음성이 끝난 뒤 우선순위를 검사한 하네스 문제로, 2회는 실제 재생과 모델 응답을 관측했다. LYH 실제 2회는 표정 활성화 환경 변수가 전사 객체에 전달되지 않아 중간 전사가 없었다. 전달을 수정하고 회귀 검사를 추가한 3회에서 확인했다.

**남은 기존 제한:** SJY 실제 긴 답변 2·3회는 사람 반응이 표시됐지만, Realtime이 PCM을 빠르게 생성하면서 Unreal의 기존 5초 대기 큐 상한에 걸려 음성이 종료됐다. 3회에는 AI happy 판정도 도착했으나 재생은 이미 종료됐다. 짧은 답변 4회의 성공은 이 제한을 해결했다는 뜻이 아니다. 초기 문장 사이 끼어들기 가설은 3회 로그로 충분하지 않음이 확인되어 재생 큐 상한을 원인으로 정정했다. 기존 음성 큐 정책은 이번 표현 계층 수정에서 변경하지 않았다.

LYH 마이크 버전은 18:30 KST 재실행(세션 human-20261112-183046-1420b6f3), Play·연결·입력 바이트 증가와 TV 부착을 확인했다. 사용자 재시험 결과는 대기다. 장시간·패키지·사람 평가와 발표용 Visual Studio 캡처/실행 영상은 별도 범위다. 커밋·푸시·병합하지 않았다.

추가 재현: `test-expressions-model.mjs --source=user`, `test-listener-transcription.mjs`, `test-tv-head-reactions.mjs`, `test-tv-head-voice.mjs --listener`를 사용한다. SJY의 짧은 입력 시험은 `--backend=realtime_roles --listener --listener-text="정말 고마워 짧게 반가운 한마디만 해줘"`였다. 키는 기존 파일 경로만 `--key-file`로 전달하고 새 `--output` 경로를 지정한다.

## LYH 본 브랜치 통합 후속 — 11-12

`LYH-CoopAgent`에 TV 기능 `c469fa5` 적용 후 해당 작업 폴더에서 Node 614/614, Editor Win64 빌드, TVHead.Presentation.Lifecycle 성공을 다시 확인했다. 기존 미커밋 5개는 해시 동일하다. SJY 전용 `fe3aa74`는 bundle+LFS 전달 패키지를 별도 clone에 적용해 62개 자산 해시·Git tree 일치를 확인했다. [통합·추가 음성 진단·제한](TV_HEAD_LYH_DIAGNOSIS_20261112.md). 위의 과거 ‘미커밋’ 표기는 당시 상태이고 현재 원격 push는 여전히 하지 않았다.
