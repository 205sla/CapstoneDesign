# 추가 사람 시험의 상세 로그 — 2026-11-04

S-186 영상에서 확인하기 어려웠던 **계획 폐기의 실제 분기**, **단일 모델 호출의 대기 단계**, **발화 조각과 제안 근거의 연결**을 관찰하기 위해 추가했다. 제안·의도·실행·취소 규칙이나 프롬프트는 바꾸지 않는다. 사용자에게 보여 주는 대화에 진단 용어를 넣지 않는다.

## 사용자에게 필요한 것

같은 PC의 이 작업 트리에 남은 로그는 Codex가 직접 읽을 수 있다. 시험 후 **영상 경로, 대략 시작/끝 시각(KST), 실제로 진행한 HV 번호와 순서**를 알려 주면 된다. 별도 로그 업로드·API 키 전달은 필요 없다. 영상을 옮겼다면 현재 경로를 전달한다. 마이크/스피커의 실제 소리와 화면은 OBS 영상으로 대조한다. 프로그램은 원본 음성을 추가 저장하지 않는다.

시나리오: [HV01~07](../../../Docs/ProceduralCoop/HUMAN_DIAGNOSTIC_SCENARIOS_20261104.md). 여러 회차를 모두 끝내야만 분석할 수 있는 것은 아니다. 막힌 회차도 시각과 함께 그대로 남긴다.

## 저장·수명

- 위치: 현재 작업 트리의 `Saved/GameplayDiagnostics/<UTC시각-PID-고유값>/events-001.jsonl`부터 순차 조각. 각 이벤트에 sequence, UTC/KST, relay 경과 시간이 있다. 실행마다 다른 폴더이며 자동으로 옛 폴더를 삭제하지 않는다.
- 에디터 실행기가 `COORD_DIAGNOSTIC_SESSION_ID`를 생성한다. 같은 에디터에서 Stop/Play로 새 relay가 떠도 `diagnostics.started.test_session_id`가 같아 묶을 수 있다. `launch_seed`는 시작 시드다. N 이후의 실제 시드는 화면과 관측을 따로 본다. 시험 ID는 실행 권한이 아니다.
- 파일당 5MiB × 32개 = **relay 실행당 최대 160MiB**, 단일 레코드 최대 512KiB. 상한에 도달하면 `diagnostics.limit_reached`, 큰 레코드는 `diagnostics.record_truncated`로 손실을 표시한다. 옛 내용을 덮어쓰지 않는다. `GET /api/status`에도 dropped/truncated/capped/error가 표시된다.
- 정상 종료 시 `summary.json`에 마지막 누락/잘림/상한 상태를 저장한다. 상한에 도달해 JSONL에 종료 이벤트를 쓸 수 없어도 요약은 따로 쓴다. 강제 종료/디스크 오류/전원 장애에서는 요약·마지막 쓰기 보존을 보장하지 않는다.
- `Saved/Logs/CapstoneDesign.log`는 Unreal 재실행으로 교체·백업된다. 중요한 결과는 학기 기록으로 복사한다. 이 폴더는 임시 저장소이며 외부 백업이 아니다.
- 키·Authorization·전체 HTTP 헤더·환경 변수·SDP·오디오 바이트는 기록하지 않는다. HTTP `x-request-id`만 허용된 형식으로 추출한다. 오류 원문 대신 제한된 오류 코드만 기록한다.

## 회차 분리 판독 — 2026-11-04 후속

`test_session_id`는 에디터 실행 묶음이며 AI 기억의 ID가 아니다. 회차 비교에는 `game.started`의 `session_id`/`map_instance_id`, `dialogue.started`의 `live_session_id`를 함께 쓴다. 같은 relay 폴더에서 게임을 재연결할 수도 있으므로 폴더명만으로 회차를 합치지 않는다. 첫 `model.cooperative_request.input`의 prior_dialogue/proposal/agreement/current_execution/recent_results와 `context.sent`를 대조한다. 동일 장치 ID나 되풀이한 문장은 누출 증거로 보지 않는다.

음성 종료는 조정기를 폐기하지 않는다. 에디터 ■ Stop은 게임을 종료하고 다음 Play는 새 조정기·맵·관측 기억을 만든다. owned relay의 마지막 native client 종료 후 약 5초 watchdog은 종료 **시작** 조건이며 음성 마무리 대기는 별도다. 진행 중 모델 때문에 빠른 새 게임 연결이 `previous_model_work_unresolved`로 거절되는 경우는 이전 기억을 정상 수용한 경우와 구분한다. [TR 시나리오 회차 분리](../../../Docs/ProceduralCoop/TERRA_HUMAN_RETEST_20261104.md)를 따른다.

18:32 영상 HV 네 회차의 원본을 다시 검사했다. 4개 고유 맵/조정기/Live ID, 각 첫 의미 판단의 이전 결과 빈 배열·제안/합의/실행 null, 각 회차의 첫 발화 한 개를 확인했다. 모델 입력·실행 판단 입력·Live 문맥 전송 371개 이벤트에서 앞선 회차 발화 ID 참조는 0이었다. ID 검사와 시작 상태 확인의 범위이며 모든 의미적 누출의 부재나 최신 코드 재시작 시험 통과를 입증하지 않는다. 게임 코드·프롬프트 수정이나 새 마이크/API 호출은 하지 않았다.

## 새 추적 지점

| 사건 | 확인할 내용 |
|---|---|
| `cooperation.queue_changed`, `queue_blocked` | 대기 명령/발화 ID, 기다린 시간, generation, 음성 미확정 ID, 모델 슬롯 점유, 평가 ID |
| `cooperation.evaluation_started/returned` | 동일 evaluation_id로 원래 입력·장부·공개 관측·제안 근거·모델 결과를 연결. 입력은 현재 공개 관측 범위만 포함 |
| `cooperation.stale_response` | captured/current generation, controller_closed, pending_voice_ids, reasons. 뒤 단계에서 scope가 바뀌면 전후 scope도 기록 |
| `cooperation.stale_proposal` | 발화 수정으로 폐기한 경우 동일 utterance_id의 전후 텍스트·order |
| `voice.input_pending/settled` | 전사 대기의 시작·해제와 당시 평가/세대. 잡음 거절·확정 전사 이벤트와 시간순 대조 |
| `transcript.linked` | 원래 Live event_id ↔ utterance_id ↔ fragment_index, 기존 발화에 이어 붙였는지. 문장 조각 합침을 사후 재구성 |
| `model.cooperative_request/response/failed/settled` | 고유 call_id, 평가 ID, 재시도 부모 ID/회차, 요청 SHA-256, 사용량·finish_reason·소요 시간·종료 종류 |
| `model.http_started/wait/headers/first_body_chunk/completed/failed/abort_requested` | 헤더 대기/본문 수신/완료, 수신 바이트, 상태 코드, 안전한 provider request ID, 취소 요청 여부. 대기 중 5초마다 현재 단계 기록 |
| `session.heartbeat` | 10초마다 협동 대기열·현재 admission과 기록 손실 상태 |

API에는 내부 변환 계층 `layer=adapter`와 실제 HTTP 수신 `layer=provider`가 따로 있다. 실제 네트워크 지연은 **provider**를 기준으로 본다. 원래 모델 요청 본문과 인증 이외의 HTTP 필드에 추적 ID를 추가하지 않는다. 추적용 심벌은 fetch 요청에서 제거된다.

`awaiting_response_headers`는 연결 이후 제공자 대기·생성 지연을 세분화한 측정이 아니다. HTTP가 응답하지 않으면 토큰 사용량·내부 reasoning 소모 원인은 여전히 미확정이다. 로컬 abort 요청도 원격 계산 중단 확인과 다르다. 실제 응답 없는 호출을 추정으로 완료 처리하지 않는다.

실제 완료는 기존 `coordinator.execution_command/result`와 공개 상태 변화로 판정한다. 자발적인 Live 출력은 원래 `live.event` 델타를 보존하며 새 `transcript.linked`로 연결한다. 기존 거짓 완료 감시기의 누락을 이번 계측이 고쳤다고 표현하지 않는다.

## 검증 범위

계측 추가 후 전체 Node **504/504**, 명시 실행한 인터페이스 **31/31**. 신규 8개는 헤더/본문 지연, 연결 거절/본문 중단, 기록기 예외의 비간섭, API 재시도 식별·인증 격리, 의미/세계 판단의 평가 ID 전달, 음성 대기/세대 변경의 구분, 상한 뒤 종료 요약을 검사한다. 첫 제한 권한 실행의 기존 로컬 통신 2건은 EACCES/fetch 실패였고, 정상 로컬 통신 권한의 전체 시험에서 통과했다.

실제 API의 합성 입력 1회에서 provider 헤더·request ID·본문 완료·모델 응답/usage의 연결을 확인했다. 마지막 보관 한도/메타데이터 보완 후 관련 시험 **20/20**을 다시 통과했다. 기존 모의 경합 5개·발화 대조 10개의 결과는 계측 전과 동일하며, 알려진 실패도 그대로 재현했다. 이 시험은 게임 계획 지연이나 실제 사람 협동의 성공 검증이 아니다. C++·맵 에셋 변경은 없어 엔진 재빌드는 하지 않았다.

새 에디터에서 시드17 PIE를 실행해 Unreal/native 연결, API 모델 사용 가능, 새 profile·시험 ID·소스 30개 해시·보관 설정 적용을 확인했다. 마이크는 연결하지 않았으며 게임 행동도 요청하지 않았다. 종료 요약은 dropped/truncated 0·capped false·error null이었다. Play를 멈추고 에디터를 열어 둔 상태로 사용자 시험을 기다린다. 시험 ID: `human-20261104-181837-7a704f94`.
