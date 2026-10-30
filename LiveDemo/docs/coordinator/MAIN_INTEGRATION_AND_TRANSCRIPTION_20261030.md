# 2026-10-30 팀원·개인 통합과 Whisper 실행 경로 제거

GitHub main `35850cb`, Azure kyungmin `8c3f5b0`, 주간 하네스 `b245f6e` 및 두 로컬 작업 트리의 변경을 통합했다. 팀원 통합 `ea04177`, 하네스 병합 `32ef93e`, 개인 변경·F1–F6 수정 기준 `abaddf6`을 거쳐 명령용 전사를 교체했다. 원래 두 작업 트리는 그대로 보존했다.

## 현재 실행 구조

대화 AI는 GPT Live, 행동 AI는 로컬 모델 하나다. 이 PC의 검증 구성은 `google/gemma-4-12b-qat`, `reliable_lab`, reasoning `none`, 출력 512 tokens, context 8192다. Node 조정기·기억·Unreal 관측/실행은 일반 코드이며 런타임 계약은 v1이다. v2는 선택형 계약·검사 도구다. 이번에 LoRA 학습을 실행하지 않았다.

Unreal 마이크 PCM은 대화용 Live와 명령용 `gpt-live-transcribe` 세션에 전달된다. 명령용 세션에는 **마이크 음성, 한국어 지정과 고정 어휘 힌트(레버·버튼·발판)**만 보낸다. 게임 관측·대화·이전 AI 답변을 전사 입력에 넣지 않는다. 전사 서비스는 행동 판단을 맡지 않는다.

Live의 부분 사용자 자막은 실행 원문으로 채택하지 않는다. 공식 `conversation.item.input_audio_transcription.completed`의 `item_id`·완료 문장을 발화와 대응한 후 기존 행동 AI admission/selection 경로로 보낸다. 명령 출처는 `voice_transcribed`다. 상태 질문은 기존 공통 실행 상태를 읽고 같은 행동을 다시 실행하지 않는다.

## 전사 교체와 경계

- 제품의 Python Whisper worker, local-speech 모듈·예제 설정·전용 재생 스크립트를 제거했다. 공유 Python 환경·Whisper 설치·다른 녹음 분석 작업은 변경하지 않았다. 과거 문서와 진단의 `local_stt.result` 읽기 호환은 과거 근거를 위해 남긴다.
- 기존 마이크 발화 구간 코드를 `microphone-utterances.mjs`로 분리했다. PCM16/24 kHz, 지속 음성 160 ms, 무음 800 ms, 최대 발화 15초다. 서버 VAD 대신 클라이언트가 음성 구간을 append/commit한다. 단어 시각·신뢰도 점수는 만들어 넣지 않는다.
- 완료 결과가 역순으로 도착해도 입력 순서로 처리한다. 중복 결과, 과거 세션, 음소거 전 결과, 취소·새 의도와의 경합을 검증했다. 음소거 후 늦은 commit ACK는 이전 발화의 표식과 대응하고 새 발화로 옮겨 붙이지 않는다.
- 연결·설정·전사 오류 또는 시간 초과 시 명령용 전사를 닫고 오류를 알린다. 부분 Live 자막으로 실행을 대신하지 않는다. 새 연결로 복구한다. 최대 대기·입력 용량도 제한했다.
- `COMMAND_TRANSCRIPTION_MODEL=gpt-live-transcribe`, `COMMAND_TRANSCRIPTION_DELAY=medium`이 기본이다. 지연은 사람 시험 전 잠정 설정이다. `minimal/low/medium/high/xhigh`만 허용한다.
- 음성 연결에 입력한 같은 API 키를 메모리에서 사용한다. 온라인 전사 연결과 별도 API 사용량이 추가되며 해당 모델 접근 권한이 필요하다. 키·원시 마이크 음성을 프로젝트에 저장하지 않는다. 전사문은 기존 게임 진단 정책에 따라 기록된다.

공식 근거(2026-10-30 확인): [Realtime transcription](https://developers.openai.com/api/docs/guides/realtime-transcription), [Live conversations](https://developers.openai.com/api/docs/guides/live-conversations). 실제 API 연결과 합성 한국어 11종에서 부정·정정·취소·대기 문장의 보존을 확인했다. 이 11종은 초기 서비스 모듈의 프로토콜 검증이며 최종 제품 전체 시험과 구분한다.

## 팀원·개인 변경과 연구 하네스

[팀원 통합 기록](TEAM_INTEGRATION_20261030.md)은 확장 맵·버튼·입력·발판 상태와 최신 관측/협동 연결의 병합 근거다. 버튼 press/release, 발판 두 개의 별도 상태 ID를 실제 PIE로 확인했다. 물리 E 키 조작과 그래픽은 별도 확인이 필요하다. 최신 플레이어 위치 이동 예외, 서준영의 탐색·학습 준비 변경을 유지했다.

[개인 통합과 F1–F6](OWN_INTEGRATION_20261030.md)는 두 로컬 트리의 보존/병합, 행동 AI 상태 표시, 협동·상태 안내·배경 재생 정책, 연구 취소 경합·판정기·기록 오류 수정을 설명한다. 새 사용자 의도 이후 자동 재제출 금지, 수용된 실행 결과와 실제 액터/장치/위치 일치, 인프라 무효 분리, unchanged 종료, 출력 독점 생성, 소유 자식 종료·로그 flush가 수정 범위다.

수정된 하네스의 `abaddf6` 기준 실제 Gemma·Unreal **36회 모두 유효**:

| 조건 | 유효 시행 | 사례별 기대 결과 일치 | 조작 목표 | 모델 호출 | 재판단 |
|---|---:|---:|---:|---:|---:|
| 재판단 없음 | 18 | 12/18 | 9/15 | 18 | 0 |
| 상황 기반 재판단 | 18 | 18/18 | 15/15 | 27 | 9 |

각 조건의 관측 범위 이탈 3회는 정상 거부로 별도 집계한다. 안전 위반 0, 무효 시행 0. 한 맵·고정 6사례×3회·같은 모델의 예비 결과이며 일반화·통계적 유의성·학습 효과·사람 협동 성과를 뜻하지 않는다. 기존 10/29 같은 수치는 결함 수정 전 기록으로 보존하고 이번 독립 재측정 근거로 대체한다. 음성 API는 이 연구 시험에 사용하지 않았다.

## 검증 결과와 한계

UE 5.8.3, Node 22.17.0, Windows 11, RTX 5070 Ti에서 직접 실행했다. 최종 런타임은 `abaddf6` 위 미커밋 상태로 시험했고 보고서별 SHA-256을 남겼다. 실제 음성/엔진 시험 뒤 최종 검토에서 음소거 중 서비스 오류가 무시되는 경계를 추가 재현·수정했다. 해당 오류 분기를 직접 회귀 검사하고 전체 Node를 재검증했으며 정상 음성 경로는 변경하지 않았다. 실행 당시 소스 해시와 최종 커밋은 이 차이를 구분해 보존한다.

| 검사 | 결과 | 범위 |
|---|---|---|
| 공통 실행기 Node 회귀 | 435/435 | 모의 모델·프로토콜·경합·오류 경계 |
| 선택형 v2 계약 | 31/31 | 435개에 포함된 계약 검사를 별도 단계로 재확인 |
| 같은 프로세스 native/PIE | 24/24 | 이름 목록 일치, 6개 경고 성공, 실패/미실행 0 |
| 브라우저 | 12/12 | Chrome 156.0.8078.49 |
| Editor / Game Development | 성공 / 성공 | 최종 전사 상태 패널 포함 |
| 실제 무음 오디오 믹서 | 1/1 | 배경 정책·공급 부족 보정·인위적 중단 후 복구; 사람 청취 아님 |
| 실제 Gemma·Unreal 음성 신뢰성 | 6/6 | 확정 전사 주입, 레버·버튼·부정·잘린 말·후속 연결 |
| 실제 Gemma·Unreal 자연 협동 | 11/11 | 확정 전사 주입, 정정·반복·맞장구·취소·상태 질문 |
| 최종 Live + 온라인 전사 + Gemma + Unreal | 11/11 | 합성 한국어 PCM, 확정 전사 10개·원격 오류 0·정상 세션 종료 |
| 사람 시험 준비 | 16항목 생성, 측정 0 | 마이크 자동 실행 없음 |

최종 회차는 `integration-final-core-voice-human`, `integration-natural-final-02`, `integration-after-transcription-final-02`다. 앞선 교체 후 첫 Live 회차도 11/11이지만 그 회차의 비행동 음성 의미 검사는 Live 자막을 읽었다. 최종 회차는 `transcribed_inputs`의 완료 전사와 item/발화 ID를 직접 검증한다. 전사가 항상 글자 단위로 정확한 것은 아니다. 예를 들어 합성 “레버 앞으로 가줘”는 “레버 앞으로 가져.”로 전사됐고 이번 모델은 이동으로 판단했다. 자연 발화 정확도와 사람 환경 지연은 별도 측정한다.

중간 실패도 보존한다. 최초 음성 기준 회차는 `--voice-only` 누락과 잘못된 음성 파일 선택으로 무효였고 올바른 교체 전 기준 회차 9/9를 별도로 실행했다. 두 실제 모델 시험을 동시에 돌린 회차에는 HTTP 오류가 발생했다. 이를 통과로 세지 않고 단독 재실행으로 검증했다. 단독 성공만으로 HTTP 오류의 내부 원인까지 확정하지 않는다.

남은 범위:

- 새 사람 마이크·스피커·배경 창 상태·자연스러움·장시간 지연은 미측정이다. 자동 합성 음성과 NullRHI 시험을 사람 시연 성공으로 해석하지 않는다.
- Azure 버튼이 `/Engine/BasicShapes/BasicShapeMaterial1`, `BasicShapeMaterial2`를 참조하지만 해당 파일은 이 PC와 저장소에 없다. PIE에서 누름/해제 상태는 검증했고 로드 경고는 남는다. 원래 색상을 추측해 대체하지 않았으며 팀원의 원본 재질 공유 또는 프로젝트 재질로 참조 정리가 필요하다.
- 네이티브 성공 24개 중 6개는 경고를 포함한다. 의도한 중복/모호 관측 거절 외에 맵 필수 액터 체크리스트와 NavMesh 시작 순서 경고가 있다. Windows Editor/Game 빌드를 검증했으며 다른 플랫폼 패키징·그래픽은 미검증이다.

## 적용·재현

main과 Git LFS를 받은 뒤 Unreal Editor/Game을 재빌드하고 `LiveDemo`에서 `npm ci`를 실행한다. Node·Unreal·음성 세션을 재시작한다. 로컬 모델 서버와 모델 로드를 확인하고 기존 패널에서 음성을 연결한다. Whisper 설치·Python 경로·`LOCAL_STT_CONFIG`는 제품 실행에 필요하지 않다. 현재 패널은 온라인 한국어 확정 전사 상태와 행동 AI 준비 상태를 각각 표시한다.

공통 검사는 `node scripts/run-weekly-experiment.mjs --run=<새 고유 이름> --suites=core,voice,human`으로 실행한다. 사람 항목은 준비 양식만 생성하며 마이크를 열지 않는다. 모델·게임 시험은 이 PC에서 한 번에 하나씩 실행한다. 전사 주입과 실제 API 합성 음성은 별도 회차다.

실제 API 합성 음성(유료 호출, 사람 마이크 없음):

```powershell
node scripts/test-puzzle-lab.mjs --voice-only --key-file=<키 파일 경로> --conversation-boundaries --execution-feedback --model=google/gemma-4-12b-qat --profile=reliable_lab --reasoning=none --max-tokens=512 --replans=1 --run=<새 고유 이름> --voice-cases=button-question:none,do-not-press:none,feedback-move:move_to,arrival-question:status,lever-operate:interact,completion-question:status,lever-again:interact
```

필요한 합성 WAV는 `Saved/PuzzleLabFix20261015/speech`에 사전 준비한다. 시험 보고서에는 확정 전사문·item/발화 ID, 모델 입력/출력, 실제 실행·장치 상태, 소스 SHA-256을 남긴다. 키는 기록하지 않는다. 선별 원시 결과는 학기 문서의 `진행기록/20261030_팀원개인통합과Whisper제거/근거`에 별도 보존한다. 로컬 근거 보관과 코드의 GitHub 게시를 구분한다.
