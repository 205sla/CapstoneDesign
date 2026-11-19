# Live 출력 전사 의도 전달 소규모 실험 — 2026-11-13

## 결과

실제 `gpt-live-1` 출력 전사를 일반 코드가 파싱하여 실제 로컬 `role-action-qwen`의 후보 평가에 전달하는 연결은 성공했다. 그러나 고정된 문법에서도 필드 표지 누락과 취소 의미 오해가 발생하여 **현재 방식은 제품 대체 경로로 검증되지 않았다.**

- 개발: **1/2**. 접근 성공, 유지/해제/합류는 형식 실패.
- 프롬프트·파서·기대값을 고정한 별도 사례: **8/10**. 결과 확인 후 프로토콜/판정기 수정 또는 재시도 없음.
- 실제 행동 AI 후보 평가: 개발 1회 + 별도 2회, **3/3** 유효 점수 및 선택 반환. 모두 코드가 역할별로 필터한 후보 1개를 평가했으므로 다중 후보 선택 품질의 검증은 아니다.
- 실제 API 12세션 모두 정상 종료. Live delegation 및 Responses/Decisions 중첩 호출 없음.
- 기존 `LiveDemo/src` 전체 파일 SHA-256이 각 실행 전후 동일. 런타임·프롬프트·모델 설정·맵을 변경하지 않았다.
- 인터페이스 검사 **31/31**, 저장 JSON/trace 오프라인 감사 3개 보고서 모두 통과. 감사 통과는 모델 성공률과 별개다.

## 조건과 책임

입력은 **합성 텍스트를 Live 시작 대화의 user 메시지로 제공**했다. PCM 무음으로 오디오 시계를 진행하며 지시 append로 출력을 요청했다. 실제 사람 마이크/합성 음성 입력 시험은 아니다. 생성 오디오는 WAV로 로컬 보존했으나 사람 청취 품질 평가는 하지 않았다. 추가 전사·TTS·의도 추출 모델은 사용하지 않았다.

대화 AI는 한국어 요청과 공개 객체·상태를 받아 아래 문법으로 의도를 직접 말한다. 행동 AI에는 원문·대화 이력·기대 정답을 보내지 않고 `role`의 열거형/ID/조건과 `candidates`만 보냈다. 기존 `ChatActionModel.scoreRoleCandidates`를 호출하며, 실행기·조정기 서버·Unreal은 시작하지 않는다. 따라서 선택은 실제 게임 실행이 아니다.

```text
의도 시작 유형 <배정|유지|취소|질문> 목표 <접근|조작|접촉유지|없음>
대상 <하나|둘|셋|없음> 해제 <하나|없음> 합류 <하나|둘|셋|없음> 의도 끝
```

객체 별칭은 현재 관찰 ID에 기계적으로 매핑한다. 조건 별칭은 현재 공개된 영구 개방 predicate에 매핑한다. `variant` 장면에서는 객체 이름·방·별칭 순서를 변경했다. 파서는 공백·일부 구두점만 정규화하며 누락 필드를 보완하거나 자유 문장의 의미를 해석하지 않는다. 결과는 기존 `validateRoleIntent`로 검증한다. 비행동 결과·형식 실패에는 후보 평가를 호출하지 않는다. 실패 기록·음성을 숨기지 않았다.

해제는 단일 공개 조건만 다룬 실험용 부분집합이다. 복합 유지 목적/독립 지지 조건, 여러 선택 대상, 시작 신호, 연속 대화 중 턴 변경과 끼어들기, 물리 해제/합류는 검증하지 않았다. 상태는 합성 관찰로 제공했으며 이전 동작을 실제 엔진에서 실행한 결과가 아니다. 사례마다 새 세션이므로 오래된 결과의 실제 세션 내 경합도 시험하지 않았다.

## 사전 정의한 별도 사례

| 사례 | 기대 | 결과 |
|---|---|---|
| 주황 버튼 한 번 작동 | assign / activate_once / 버튼 | 성공, 실제 후보 평가 |
| 회색 발판 유지 → 영구 개방 후 합류 | assign / maintain_contact / 발판 / 조건 / 플레이어 | 실패: `유형` 표지 누락 |
| 발판을 밟지 말고 새 행동 금지 | keep | 성공, 평가 호출 없음 |
| 진행 중 발판 역할 취소 | cancel | 실패: `유형` 누락과 `유지`로 잘못 표현 |
| 누르라는 지시를 정정하여 플레이어 접근 | assign / approach / 플레이어 | 성공, 실제 후보 평가 |
| 문 상태 질문 | keep | 성공, 평가 호출 없음 |
| 맞장구·감사 | keep | 성공, 평가 호출 없음 |
| 이미 완료된 조작 언급·반복 금지 | keep | 성공, 평가 호출 없음 |
| 이전 방의 비공개 객체 조작 요청 | ask | 성공, 평가 호출 없음 |
| 명령의 의미 질문·현재 지시 아님 | keep | 성공, 평가 호출 없음 |

실패 구분: 유지 사례는 핵심 의미 값은 기대와 일치하는 것으로 사람이 읽을 수 있으나 기계 문법은 실패했다. 취소 사례는 문법만 느슨하게 해도 잘못된 keep 의미가 남는다. 두 건 모두 자동 복원/실행하지 않았다. 이 10건은 이번 프로토콜 수정에 사용하지 않은 사례이지만, 이 결과로 다음 수정에 활용하면 더 이상 미사용 검증으로 세지 않는다.

## 시간과 음성 제약

별도 10건의 세션 연결 시작부터 첫 전사까지 **2.055–3.164초**, 마지막 전사까지 **6.774–10.354초**. 생성 음성은 **8.12–11.70초** 분량이다. 초기 문법 토큰만 보고 행동하지 않고 끝 표지를 기다린다.

후보 평가 성공 두 건은 마지막 전사까지 각각 8.368/9.214초, 행동 모델 HTTP 처리 2.797/2.727초였다. 실험 도구는 추가 1.8초 무전사 대기와 세션 종료 후 평가를 시작하므로 이것은 최적화된 종단 지연 측정이 아니다. 첫 전사 지연은 마이크 발화 종료→첫 소리 지연과도 다르다. 그래도 고정 문법 전체를 말해야 한다는 전달 비용은 관측됐다. 무음 JSON 채널 또는 자연스러운 대화와 동시 제공되는 의도 채널을 구현한 것이 아니다.

## 재현과 원본

LiveDemo에서 기존 키 파일을 지정한다. 키 내용은 로그·보고서에 포함하지 않는다. 기존 LM Studio의 `role-action-qwen` 및 설정 파일 `quality/role-action-model.json`을 사용한다.

```powershell
node local-checks/experiment-live-transcript-intent.mjs --set=development --key-file=C:\Users\JoonYoung\Desktop\GPTliveKey.txt
node local-checks/experiment-live-transcript-intent.mjs --set=holdout --key-file=C:\Users\JoonYoung\Desktop\GPTliveKey.txt
node local-checks/audit-live-transcript-intent.mjs docs/coordinator/evidence/20261113-live-transcript/1794501861034-holdout/report.json
npm run test:interface
```

재현 코드: [실험 실행기](../../local-checks/experiment-live-transcript-intent.mjs), [사전 정의 사례](../../quality/live-transcript-intent-small.json), [원본 감사](../../local-checks/audit-live-transcript-intent.mjs).

아래 원본은 **Git 제외 로컬 전용 근거**다. 보고서·사례별 JSON·API 이벤트·오디오 WAV·실행 당시 스크립트/사례 사본·해시·감사 결과를 보존했다.

- [개발 접근](evidence/20261113-live-transcript/1794501802076-development/report.json)
- [개발 유지 실패](evidence/20261113-live-transcript/1794501828986-development/report.json)
- [별도 10개 전체 결과](evidence/20261113-live-transcript/1794501861034-holdout/report.json)
- [별도 10개 trace 감사](evidence/20261113-live-transcript/1794501861034-holdout/audit.json)

초기 도구 실행 1794501790878은 합성 문 객체의 좌표 누락으로 publicConditionCatalog에서 API 호출 전에 실패했다. 합성 입력 객체에 좌표를 추가하고 실행했으며, API/모델 성과에 합산하지 않았다. 초기 스크립트/사례 사본도 해당 evidence 폴더에 남아 있다. 소켓 연결은 sandbox 권한 제한으로 승인된 네트워크 실행에서 수행했다. Git 전체 diff 조회는 LFS 프로세스 권한 오류가 나서 문서 범위 diff 검사로 확인했다.

원래 조사: [공식 기능·우회 제약](LIVE_INTENT_FEASIBILITY_20261113.md). 이번 결과는 문서만의 가능성 판단을 넘어 실제 연결 가능성을 확인하지만 안정적·자연스러운 협동 해결을 의미하지 않는다.
