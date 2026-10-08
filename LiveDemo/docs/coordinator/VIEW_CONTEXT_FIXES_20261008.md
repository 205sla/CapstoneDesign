# 전체 재검토의 두 문제 수정 — 2026-10-08

사용자가 [전체 재검토](CLAUDE_FULL_REVIEW_20261008.md)의 두 항목이 사실인지 다시 판단하고 필요한 수정을 요청했다. **R1 시점·거리 변화로 정상 지시가 거부되는 문제와 R2 이모지 절단 문제는 모두 재현됐으며 우리 연결부에서 수정했다.** 경민·준영의 원본 C++·맵·Blueprint는 추가 변경하지 않았다.

검증 기준 HEAD는 `9753177a5fe37d980673bbbd6468b0e353e02bd0`, 브랜치는 `codex/kyungmin-coordinator-connection`이다. 아래 결과는 그 위의 **검증 당시 로컬 미커밋 수정** 기준이며 그 수정 요청에서는 main에 게시하지 않았다. 이후 [Opus 검토 후 보완](OPUS55_REVIEW_20261008.md)과 사용자 main 게시 요청이 이어졌으므로, 본문의 게시 상태는 각 검증 당시 기준으로 읽는다.

## 판단과 수정

### R1 · 시점 정보와 실행 조건 분리

기존 C++ 후보 guard와 Node 실행 전 검사는 객체 전체를 비교했다. 따라서 대상·발판·문이 그대로여도 플레이어가 고개를 돌리거나 이동해 상대 방향·거리가 바뀌면 명확한 `ai_plate` 지시까지 거부됐다. 기존 소스의 Node 검사에 이번 실제 엔진 관측을 이전 형식으로 변환해 넣어 `execution_precondition_changed`를 다시 재현했다. 수정 전 C++ 바이너리를 다시 실행한 시험은 아니다.

- 우리 [Unreal 어댑터](../../../Source/CapstoneDesign/CoordinatorPuzzleBridge.cpp)는 `player_distance_m`, `player_right_m`, `player_forward_m`을 `state`에서 선택형 `view_context`로 옮겼다.
- [공통 계약·Node 검사](../../src/coordinator/contracts.mjs)와 C++ guard는 **그 세 수치만 담을 수 있는 `view_context`**를 실행 조건 비교에서 제외한다. 객체 ID·종류·이름·공개 범위·접근 위치·`state`·후보·인수·좌표계·guard 검사는 유지한다. 후보의 사라짐이 관측된 뒤 다시 나타나면 예전 guard를 재사용하지 않는다. 두 관측 사이에만 일어난 변화까지 추적하는 규칙은 아니다(같은 날 후속 검토에서 설명 범위를 명확히 함). 엔진의 실행 소유권·idle 검사도 그대로다.
- [행동 모델 프롬프트](../../src/coordinator/chat-action-model.mjs)에 상대 표현을 **판단 입력의 관측 시점**으로 해석하도록 명시했다. 모델이 고른 고정 대상 ID를 유지하고, 이후 시점 변화로 다른 대상으로 바꾸지 않는다. 대상을 정할 근거가 부족하면 질문하며 새 지시·정정은 기존 취소/epoch 규칙을 따른다.
- `npc_distance_m`과 실제 발판 접촉·문 상태는 여전히 `state`다. 구형 생산자가 상대 수치를 `state`에 넣으면 계속 엄격하게 비교한다. 필드 이름만 보고 게임 상태를 광범위하게 무시하지 않는다.

`view_context`가 없는 기존 관측은 새 Node에서 유효하다. 반대로 새 관측은 구형 Node의 추가 필드 금지 규칙에 걸릴 수 있으므로 **Node와 우리 Unreal 어댑터를 함께 갱신하고 C++을 재빌드**한다. 세부 형식은 [연결 안내](INTEGRATION.md)와 갱신한 JSON Schema를 따른다.

### R2 · 400바이트 경계에서 이모지 보존

기존 `brief()`는 UTF-16 코드 단위를 하나씩 잘라 이모지 절반을 남길 수 있었다. [안내 처리](../../src/coordinator/dialogue-adapter.mjs)를 Unicode 코드 포인트별 바이트 합산으로 바꿔 **400바이트 제한은 유지**했다. 고정 한국어 안내의 문구·전송 방식은 같다. 결합 문자나 여러 이모지로 구성된 전체 grapheme 보존까지 보장하는 변경은 아니다.

앞선 ASCII 397자 예시는 모델 질문 길이 제한을 넘으므로 이번에는 실제 계약을 통과하는 `가 × 132 + a + 😀`를 사용했다. 질문 길이는 UTF-16 135단위, UTF-8 401바이트다. 동일한 검증된 `ask` 응답을 조정기 → 안내 어댑터 → 모의 Live 송신기로 전달하면 **기존 코드는 말미 U+FFFD·400바이트**, 수정 코드는 **대체 문자 없이 397바이트**였다. 실행 권한 문제가 아닌 안내 품질 문제로 판단했다.

## 검증

| 직접 실행한 검증 | 결과와 범위 |
|---|---|
| 새 Node 회귀 | **4개 통과**. 명시/상대 지시의 입력 시점 대상 유지, 위험 조건 9종 차단, 선택형 필드 검증·기존 state 보호, 실제 확인 질문 전달의 문자 경계 |
| 전체 Node | **96개 통과, 0 실패**. 외부 서비스는 모의이며 일부 localhost HTTP/WebSocket은 실제 |
| Unreal Editor / Game Win64 Development | **둘 다 빌드 성공**. Unreal 5.8.3, changelist 58210709. Shipping 패키징은 미실행 |
| 실제 Qwen + `LV_Kyungmin` + 준영 NPC 실행기 | **24개 통과**. 기존 19개 + 새 시점/guard 검증 5개 |
| 기존 소스와 수정 소스 대조 | 시점 검사 거부 → 허용, 계약 내 질문의 U+FFFD 발생 → 정상 절단 재현 |

실제 엔진의 새 5개 검증은 다음과 같다.

1. 실제 플레이어 카메라 회전·위치 이동 시 `view_context`는 바뀌고 실행 guard는 유지된다.
2. 실제 Qwen이 입력을 읽은 뒤, Node 재관측·C++ 실행 검사 전에 플레이어를 움직여도 선택한 AI 발판에 NPC가 도착한다.
3. 대상 비활성화 후 기존 명령을 엔진에 직접 보내면 거부된다.
4. 대상을 다시 활성화해 후보가 돌아와도 이전 guard의 명령은 거부된다.
5. 실제 발판 위치를 옮기면 이전 명령은 거부된다.

기존 19개는 모호한 Tab 입력의 질문·대화 맥락·숫자 1·정지·대기·플레이어 전용 발판 방문·오래된 guard·실제 이동 취소·AI 접촉/유지·음성 어댑터 종료 후 텍스트 입력·초기 JSON 불변·세션 재시작·접촉 상실·문 열림/출구 통과·완료 유지 등을 포함한다. 새 Node 음성 안내 시험의 송신기는 모의이며 실제 Live API 재시험이 아니다.

### 시험 순서 보완과 한계

실제 엔진 1회차는 새 5개 항목을 통과한 뒤 기존 모호성 시험에서 중단됐다. 앞선 새 시험의 “AI 발판으로 이동해”가 대화에 남아 “그 발판”을 해석할 근거가 생긴 상태였다. **모호성 시험을 어떤 대상도 지정하기 전으로 옮긴 뒤 2회차 24개가 모두 통과**했다. 제품 코드를 바꾸거나 질문 검사를 약화해 해결하지 않았다. 실패 회차도 보존한다.

이번 실제 실행은 `-nullrhi -nosound`와 시험 전용 플레이어 회전/텔레포트 입력을 사용했다. NPC 이동·발판 접촉·문·출구 이벤트는 실제 게임 동작이다. 데스크톱 입력은 시험 프로세스에서만 분리했다. 에셋을 저장하지 않았고 소유한 프로세스만 종료했다. 상대 표현의 모든 언어적 정확도·반복 성능·사람 마이크/스피커·실제 끼어들기·브라우저 원격 세션 정리는 검증 범위 밖이다. [앞선 실제 Live 8개](LIVE_GAMEPLAY_TEST.md)는 별도 이력으로 유지한다.

## 실행과 근거

저장소 루트에서:

```powershell
node --test LiveDemo/test/coordinator-preflight.test.mjs
npm --prefix LiveDemo test
node LiveDemo/scripts/test-coordinator-unreal.mjs --sjy-live --with-player-fixture --verify-view-context --run=review-fixes-02
```

마지막 명령은 LM Studio에서 `qwen/qwen3-4b-2507`을 사용할 수 있어야 하며 결과를 보존하려면 재실행 시 새 `--run` 값을 쓴다. API 키는 필요하지 않다. 빌드는 설치된 UE 5.8의 `Build.bat`에서 `CapstoneDesignEditor`와 `CapstoneDesign`, Win64 Development로 수행했다.

원본은 `Saved/ClaudeReviewFixes20261008/`와 `Saved/SJYCoordinator20261008/real-qwen-review-fixes-01/`, `real-qwen-review-fixes-02/`다. [학기 수정 기록](../../../../게임캡스톤디자인/진행기록/20261008_재검토후두문제수정/00_수정기록.md)에 소스·diff·시험 보고서·로그·환경과 SHA-256을 선별 보존했다. API 키·`.env`·음성 녹음은 포함하지 않으며 로컬 보관을 외부 백업이나 원격 공유로 표현하지 않는다.
