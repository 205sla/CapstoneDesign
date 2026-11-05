# 행동 v2 인터페이스 — 담당자 시작점

2026-11-03 후속: 생성 협동 맵은 기존 v1에 `hold_plate {until:"cancelled"}`와 실제 해제 증거를 추가했다. [적용 범위와 수명](../../../Docs/ProceduralCoop/CONTRACT.md)을 참고한다. 아래 v2는 여전히 별도 계약이며 이 추가 기능만으로 v2 런타임 전환이 끝난 것은 아니다.

2026-10-23 / 기준 main `62d227b`. **계약·검사 도구 구현 완료, 실제 적용 전.** 사용자 지시에 따라 각 담당자가 자신의 모듈에 연결하고 오류를 직접 검출한다. 기존 서버·모델·C++·BP·맵은 v1 그대로다.

읽는 순서: 이 문서 → [통신·검사 명령](PROTOCOL.md) → [담당자 적용](MIGRATION.md) → [스키마·완전한 예제](action-interface-v2/). 원본은 [v2.mjs](../../src/action-interface/v2.mjs), 왕복 검사는 [audit.mjs](../../src/action-interface/audit.mjs)다. [기존 계획](ACTION_UNIFICATION_PLAN_20261023.md)의 제안을 다음과 같이 구체화했다.

| action | arguments | 의미와 완료 증거 |
|---|---|---|
| move_to | `{}` | target_id 접근 지점 이동. completed에 confirmed:true, arrived:true |
| interact | `{"interaction_id":"activate_once"}` | 주변 레버/버튼 1회 조작. completed에 confirmed:true, interaction_applied:true |
| interact | `{"interaction_id":"hold"}` | 주변 발판 접촉·유지. running/holding에 confirmed:true, contact_held:true. cancel 후 stopped:true, released:true로 cancelled |

hold는 completed를 보내지 않는다. 상위 작업이 플레이어 통과를 확인했어도 유지 operation에는 cancel을 보내 실제 해제를 확인한다. 실패 terminal도 confirmed:true, stopped:true와 error code가 필요하고 hold는 released:true도 필요하다. 확인 불가능하면 조정기에서 unknown으로 막는다. 특수행동은 아직 enum에 없으며 jump/wait/crouch/hold_plate/occupy_plate는 거부한다.

Unreal 담당자가 AI 기준 거리·높이·시야·권한·idle을 확인해 실행 가능한 후보만 제공한다. hold 근거리 진입/해제 위치는 장치 설정으로 제한하며 원거리 이동은 move_to에 맡긴다. 점유 bool을 강제로 쓰지 않고 실제 overlap을 사용한다. 이동으로 발판에 접촉하는 부수 효과는 관측에 기록한다. toggle 조작과 ‘켜기’, 장치 조작 완료와 문 열림/클리어는 다르다.

모든 객체에 capabilities(move_to, interactions, interaction_actor)를 제공한다. 플레이어 전용 객체의 AI 조작은 거부하되 이동 허용은 별도로 정한다. visible은 현재 공개 Volume이며 시야/거리 충족과 다르다. remembered/과거 경험 ID는 실행 후보가 아니다. agent_context가 있으면 initial_scene을 함께 보내지 않는다. 기존 AI별 기억·관련 경험·생략 수를 재사용한다. v2 current_execution/recent_results 요약은 identity/status/action만 담고 실제 결과 증거는 execution_event에 보존한다.

검사 범위는 엄격한 필드·버전·enum, 최대 65536 UTF-8 bytes, 후보/권한/공개 범위, 요청 identity, 최신 guard/관련 객체, 명령 기한, 중복 명령, 단일 동작, 이벤트 순서·완료 증거다. 물리 거리·NavMesh·실제 접촉·증거의 진실성·모델 성능은 JSON으로 검증할 수 없다.

오프라인 감사 장부는 영속 중복 방지 저장소나 복구 서버가 아니다. 실제 timeout·재접속 조회·실행 소유권·C++ 바인딩·이동→재관측→조작 자동 연속 처리·스테이지 완료는 담당자 구현 범위다. 새 프로세스의 빈 장부를 기존 동작 종료 증거로 사용하지 않는다.

검증: `node --test test/action-interface-v2.test.mjs` **31개 통과 / 0 실패**. 세 합성 왕복, 오류 검출, CLI 종료 코드, 생성 스키마 일치를 확인했다. 실제 엔진·모델·음성 시험은 하지 않았다. 학기 문서 폴더 부재로 여기에 기록하며 원격 공유/백업 완료를 의미하지 않는다.

기존 조정기 핵심 회귀와 함께 실행한 `node --test test/action-interface-v2.test.mjs test/coordinator.test.mjs`는 **54개 통과 / 0 실패**다. 전체 외부 통합 시험을 실행한 결과는 아니다. `git diff --check`도 통과했다.
