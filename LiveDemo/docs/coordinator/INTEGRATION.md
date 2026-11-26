# 팀원 연결 안내 — 2026-09-30 초안

2026-11-25 `codex/main-budget-latency`만의 변경: `Start-Test1016.cmd -TranscriptionSilenceMs 500` 후보, `800`으로 main 경계 복귀. Terra/Standard와 v1은 유지한다. 전송과 부분 표시를 분리했고 로컬 Whisper는 명시적 옵션이다. 사람 시험 완료나 5초 달성 구성이 아니다. [설정·실제 결과·별도 소스 작업 트리](BUDGET_LATENCY_RESULTS_20261125.md).

2026-11-25 리프트: `move_to(platform)`의 `movement_goal=stand_on_platform`은 현재 정차한 발판에 실제 접촉하고 정지하는 계약이다. 두 정차점을 관측해야 하는 `ride_lift`와 구별한다. 완료 결과는 `arrived=true`, `ai_boarded=true`, `ai_disembarked=false`; 운행/레버 조작 권한은 추가되지 않는다. [후보 조건·검증·한계](../../../Docs/LiftBoarding_20261125.md).

Test1016 대화 응답의 `offered_lever`는 동료가 지금 당기겠다고 제안한 레버의 관측 ID다. 이번 발화에 제시된 `offerable_levers` 중 하나만 선택하며 다른 응답에는 null을 쓴다. 재생을 마쳐야 제안을 기억하고, 사용자 수락과 최신 실행 가능 여부가 확인된 뒤 조작한다. [22:44 사람 시험 후속](TEST1016_COMPANION_TURNS.md#2244-사람-시험-후속)

Test1016 동료는 발화 시작 시 진행 중이던 조작과 실시간 레버 접근성 변화를 대화에 연결한다. [17:44 사람 시험 후속](TEST1016_COMPANION_TURNS.md#1744-사람-시험-후속)

Test1016의 레버 관측에는 접근 경로가, 열린 문에는 반대편까지 걸어갈 수 있는지가 들어간다. [16:59 사람 시험 후속](TEST1016_COMPANION_TURNS.md#1659-사람-시험-후속)

Test1016 협동 모드는 전사 후 응답하는 전용 음성 경로를 쓴다. 에디터 실행 방법과 환경 설정, 기존 실행기와의 경계를 확인할 수 있다. [Test1016 통합](TEST1016_COMPANION_TURNS.md)

<!-- S-224 human review 1531 local commit -->
**2026-11-13 15:31 Test1016 사람 시험 / S-224·T-022:** 사용자 “비교적 잘 동작” 보고, 이동8·조작7의 실제 명령15/완료15와 여러 구역 진행을 확인했다. 실행 소스36/36·검증 보관 소스144/144 일치. 발언 검사 양보16회, 다음 사용자 판단17~77ms. 짧은 후속 비교는 이번 호출0으로 효과를 따로 구분한다. 30초 판단 대기1·전사 거부3·공간 만료16/장치 만료4·요청형 반복 발화는 후속이다. 관련 LYH 수정·검사·기록을 사용자 요청의 로컬 커밋 범위로 묶고 별도6파일을 제외한다. [사람 시험·한계·보관](HUMAN_ACTION_REVIEW_20261113_153132.md).

<!-- S-224 latency fix 20261113 -->
**2026-11-13 LYH 판단 지연·공간 전달 수정 / S-224·T-022:** 상대값 전송 축소·대기 표본 재관측, 유효 보관 계획의 같은 행동 AI 비교, 선택적 발언 검사 양보, 대화 대상/revision/철회를 구현했다. Node756/756·인터페이스31/31, 최종 실제 Test1016 정보 질문 후 이동1회·도착. 합성 Live 공간 만료16→0·메시지127→87. 실제 모델 최종12개 경로 검사 중 비교10·fallback2이며 전체 계획12개 성공이 아니다. 방향 미측정 단정·자유 음성 품질은 미해결. 로컬 미커밋, 적용 시 Node/음성 새 세션 필요. [구현·실패·새 맵 계약·근거](COOPERATIVE_LATENCY_FIX_20261113.md).

<!-- S-224 grounding fix 20261113 -->
**2026-11-13 LYH 상태 검사·질문 전제 수정 / S-224·T-022:** boolean 양쪽 비교, 사용자 조건과 AI 후보 구별·의미→계획 대상 유지, 최신 발언+이전 최대3개 검사·정정 묶음을 반영했다. Fable5.2 high 참고. Node739/739와 후속 보고서8/8·인터페이스31/31, 실제 Test1016 이동1회/도착·중복 차단 확인. 실제 모델 사전 기대14/17+7/8이며 기대 불일치도 보존. 자유 음성 반복 해결은 미확정, 축약 프롬프트 미적용. 로컬 미커밋·적용 시 Node/음성 새 세션 필요. [구현·근거·제한·다른 맵 적용](COMPANION_GROUNDING_FIX_20261113.md).


**2026-11-13 LYH 대상 유지·실행 의도:** 고정 ID 계획은 시점 변화만으로 폐기하지 않는다. 협동 판단 기본30초, 최신 입력이면 계획 호출 양보. 사용자 위임120초 안에서 구체적인 AI 약속을 같은 행동 AI가 검증하고 단일 즉시 move_to/interact로 연결한다. 공개 대상과 실행 후보를 구분하며 scope/권한/현재 실행·질문·입력/중복을 코드로 검사한다. SJY 자동 반영 없음, Node·음성 새 세션 필요. [입력/권한 계약·다른 맵 적용·제한](COOPERATIVE_EXECUTION_INTENT_20261113.md).

**2026-11-13 LYH 음성 입력 복구:** 인식 실패 뒤 원 요청·대상 후보를 보존하고 실제 사용자 후속 답으로 재검증한다. 일반 코드의 수명·권한 경계와 기존 행동 AI를 사용하며 맵별 문장 예외는 없다. Node·음성 새 세션이 필요하다. SJY에는 자동 반영되지 않는다. [다른 맵의 입력 ID/순서·관측·권한 계약과 검증 한계](COOPERATIVE_VOICE_RECOVERY_20261113.md).

**2026-11-13 LYH 연속 발화·대상 확인 수정:** Opus 5.5 xhigh 자문을 검증해 진행 중 판단/임시 결과 보존, 실제 사용자 답으로만 닫히는 확인 질문, 조용한 요청 상태와 공정한 발언 검사를 반영했다. Node659·인터페이스31·별도 실제 모델12/12·Test1016 실제 이동1회 도착 확인. 마이크/Live 사람 품질은 재시험 대기, 검증 당시 미커밋이며 후속 사용자 요청으로 로컬 커밋한다(원격 push 없음). [구현·검증·다른 맵 계약](COOPERATIVE_PENDING_FIX_20261113.md). Node·음성 세션 재시작 시 적용.

**2026-11-12 LYH 상태·공간 분리:** 위치·방향과 문·레버 상태를 독립 채널로 나누고 ref/범위·만료·복구 경계를 검증했다. Node635·인터페이스31·실제 엔진6 통과. 합성 Live 연속 이동에서 전송268→111·상태 만료13→0. 좌우/미측정 방향 단정과 음성 품질 문제는 남는다. [다른 맵 적용 계약·검증·남은 실패](CONTEXT_CHANNELS_20261112.md). [LYH 커밋·게시 범위](LYH_PUBLICATION_20261112.md). 적용 시 Node 서버와 음성 세션을 새로 시작한다.

**2026-11-12 LYH 상태 전달 수정:** 엔진 관측 읽기와 Live ACK 대기를 분리하고 같은 상태의 반복 전송을 제거했다. Opus 5.5 xhigh 자문을 검증해 선택 반영. Node619/619·인터페이스31/31·실제 엔진6/6, Live 비교 전송39→14·별도 문장48→16. 음성 누락 완전 해결은 미확정이며 Node·음성 재시작이 필요하다. [원인·통제 비교·남은 한계](LIVE_CONTEXT_AUDIO_FIX_20261112.md).

**2026-11-12 TV 헤드:** [두 트랙 실행·독립 분석 연결](TV_HEAD_EXPRESSIONS.md), [실제 API·엔진 검증](TV_HEAD_TEST_RESULTS.md). 기존 기록은 작성 당시 기준이다.

<!-- S-217 test correction -->
**2026-11-10 테스트 보완·로컬 커밋:** 정상 사람 역할 사례의 AI 전용 설정을 바로잡았다. 원래 권한 충돌 사례는 별도로 유지했다. 전체 Node591/591·인터페이스31/31, 수정 원래 사례1/1·새 표현1/2. 역할 누락과 권한 충돌의 모델 실패는 남기고 공간 수정·테스트 보완을 로컬 커밋으로 보관한다. 기존 미커밋44 보존, 원격 푸시 없음. [수정·판정·실패 기록](SPATIAL_GROUNDING_20261110.md)

<!-- S-217 spatial grounding -->
**2026-11-10 공간 정보·시점 수정 S-217:** LYH-CoopAgent에서 의미/계획/대화에 공개 거리·방위를 보존하고 AI 몸·사람 카메라 기준을 구분했다. Fable 5.2 high 사전 자문, Node587·인터페이스31·실제 엔진 방향4개 확인. Terra 개발4/4·별도20개 공간 기준20/20이나 계획 권한 포함19/20, 높이3/3. 사람 역할 계획 오류·지연 및 새 음성/게임 전체 경로는 남는다. 기존 미커밋44 보존, 이번 커밋·푸시 없음. [원인·검증·적용](SPATIAL_GROUNDING_20261110.md)

**자동 시험 재현:** [고정 입력·다른 PC 실행·결과 해석](AUTOMATED_TEST_REPRODUCTION.md) · [2026-11-05 반영 검증](PORTABLE_COOP_PUBLICATION_20261105.md). 아래 과거 미커밋 표기는 각 실험 당시 상태다.

<!-- S-207 Qwen thinking begin -->
**2026-11-05 Qwen 추론 추가 비교 S-207:** 설치 Instruct가 추론 미지원이라 별도4B Thinking Q4_K_M 추가,32k/병렬1·추론 토큰 실측. 제품144파일·기대값 유지. 개발5/8·별도4/20·기존9/17·발언근거5/7, 별도20 중앙20.8645초. 실제 레버/첫 문 성공 뒤 합류를 사람 역할로 배정해 실패; 구체 수락 접근은 성공, D 유지가 interact로 바뀌어 접촉 전 차단. 합성2/3. 생성 설정/가중치가 다른 비교이며 같은 모델 ON/OFF 효과 아님. 제품 기본 설정·커밋/병합/푸시 변경 없음. [조건·실패·실행 방법](QWEN_THINKING_COOP_COMPARISON_20261105.md).
<!-- S-207 Qwen thinking end -->

<!-- S-203 Gemma26 comparison begin -->
**2026-11-05 Gemma26B 동일 비교 S-203:** Q4_0·32k·reasoning none, 행동 AI만 교체. 제품144파일/기대값 유지. 개발1/8(한 건은 라벨 차이)·별도15/20·기존11/17·발언근거4/7. 별도20 중앙3.637초(12B2.276·Terra3.825). 실제 첫 방·발판 유지 성공, 공개 영구 개방 뒤 release=false로 자동 해제/합류 실패. 수락은 레버 유지 삽입으로 차단, 독립 유지 진단도 명시 취소 계획 거부로 실제 해제 실패. 합성 시작/인사/idle3/3. 26B의 일관된 개선 근거 없음. 제품 기본 설정·프롬프트 무변경, 커밋/병합/푸시 없음. [比較 조건·실패 근거·재실행](GEMMA26_COOP_COMPARISON_20261105.md).
<!-- S-203 Gemma26 comparison end -->

<!-- S-202 local comparison begin -->
**2026-11-05 로컬 동일 협동 비교 S-202:** 제품144파일·입력/기대값 유지, Gemma4 12B QAT 로컬 행동 AI로 개발6/8·별도15/20·기존9/17·발언근거5/7. 같은 별도20의 응답 중앙값2.276초(Terra3.825초), 정확성은 저하. 실제3방은 첫 방 통과 뒤 D 유지 계획/실행 후보 불일치로 중단, 제안 수락도 불가능한 레버 유지 삽입으로 차단. 합성 시작/인사/idle3/3. 모의 재생에서 임의 선택 이동 허용과 실패 계획의 잔여 권한도 확인. 독립 발판 진단은 접촉 전 실패, 실제 의존 해제 전체 미검증. 제품 수정/커밋/병합/푸시 없음. [비교·실패 계층·재실행](LOCAL_COOP_COMPARISON_20261105.md).
<!-- S-202 local comparison end -->

<!-- S-201 reliability begin -->
**2026-11-05 요청·발언·역할·유지 수정 S-201:** 선행 제안 근거를 포함한 사용자 우선 평가, 불확실 음성 뒤 정상 텍스트 보존/실행 보류, 구역·재합의 후 실제 유지 근거 보존, 공개 의존 위험 판단, 식별자를 포함한 사실 전달과 역할/세계/실행 주장 분리. Node555/555·인터페이스31/31, Terra high 별도20/20, 실제 3방4/4·집중2/2·합성 음성 점검3/3. 기존 모델대조16/17의 판정 오류를 수정하고 재현/대조7/7; 초기 시험 도구 오류도 보존. API 평가100.501초·최초 발언/사람 경험 한계는 남음. 미커밋, 이번 커밋·병합·푸시 없음. [원인·검증·후속 시험](COOPERATIVE_RELIABILITY_20261105.md).
<!-- S-201 reliability end -->

<!-- S-191 begin -->
**2026-11-04 증거·취소·진행 발언·재접속 수정:** Fable xhigh 자문을 비판적으로 검토하고 작업별 근거·사용자 batch·오래된 판단 폐기·게임 연결 준비와 재시도를 수정했다. 자연스러운 주도성 유지. 최종 Node 540/540·인터페이스31/31, Terra high 별도17/17+대조4/4, 실제 엔진 경합2/2·재접속7/7, 3방 합성7/7·최종 집중4/4. 종료 중 오류2·반복 진행 발언·취소 지연과 원래 R5 원인 미확정은 남는다. [범위·실패·버전 차이](SESSION_REPAIR_20261104.md) · [SR01~07 사람 시험](../../../Docs/ProceduralCoop/SESSION_REPAIR_HUMAN_TEST_20261104.md). 에디터 준비 완료, 새 사람 경험 평가는 대기. 아래는 작성 시점별 이력이다.
<!-- S-191 end -->

<!-- S-185 begin -->
**2026-11-04 협동 장부·사람 시험 준비:** 제안/합의/역할을 별도로 기억하고 공개 조건과 실제 접촉·해제·완료에 따라 이어 행동한다. 기본 사람 시험 프로필은 Live + GPT-6.1 Sol(low) 행동 AI 하나다. [실행·시험 순서·최종 결과](../../../Docs/ProceduralCoop/HUMAN_TEST_READY.md), [원인·구현·실패 포함 범위](COOPERATIVE_READINESS_20261104.md). 사람의 자유 대화 경험은 아직 미검증이며 아래 이전 수치는 각 작성 당시 기록이다. 커밋·병합·푸시 없음.
<!-- S-185 end -->

<!-- S-184 begin -->
**2026-11-04 동료 협동 방향:** 역할·타이밍·합의를 이어 가는 기획과 동료 관점의 발화/실행 사실 경계를 반영했다. Node 446·기존 Gemma 27 통과, 별도 맥락 5/8·실제 Live 두 회차 각각 7/9의 실패를 구분한다. [변경·검증·남은 범위](COMPANION_DIALOGUE_20261104.md). 장기 계획·사람 협동 완료 주장이 아니다.
<!-- S-184 end -->

**2026-10-30 통합 기준:** 최신 GitHub·Azure 팀원 작업과 두 개인 작업 트리를 통합하고 하네스 F1–F6를 수정했다. 제품의 로컬 Whisper 실행을 온라인 `gpt-live-transcribe` 확정 전사로 교체했다. [현재 구조·적용·검증·남은 범위](MAIN_INTEGRATION_AND_TRANSCRIPTION_20261030.md). 아래 기록은 작성 시점의 이력이다.

**2026-10-30 플레이어 위치 이동 예외:** Puzzle Lab v1은 현재 플레이어 Pawn만 `player_location_exception`으로 방 밖 위치를 제공한다. `move_to`에 한해 실행 시점의 위치를 사용하며 위치 변화만 재검증에서 제외하고 ID/guard/공개 출처 검사는 유지한다. 퍼즐 객체의 관찰 범위는 그대로다. C++과 Node를 함께 갱신해야 한다. [적용·계약·검증 범위](../../../Docs/PlayerLocationMovement_20261030.md).

**2026-10-30 Opus 자문 후 협동 음성·실행 수정:** 배경 음량/CPU 정책, 근거리 조작, 지시 뒤 상태 질문과 안내 중복을 보완했다. Node 354·인터페이스 31·native/PIE 22·실제 믹서 1·Gemma/Unreal 11·최종 Live 9 통과. Editor/Game 빌드 완료, 에디터·Node·음성 재시작 필요. [자문 비판·실패 포함 검증·사람 재시험](COOPERATION_REVIEW_FIXES_20261030.md). 새 사람 시험과 하네스 F1–F6는 후속이다.

**2026-10-29 공통 실행 상태·완료 안내:** 맵 이름과 무관한 읽기 전용 상태 조회, 안내 발화 관찰·1회 재시도. 최종 Node 343·인터페이스 31, 실제 Live/Gemma/Unreal 최종 9/9. 새 사람 시험은 대기. [설계·검증·재시험](EXECUTION_FEEDBACK_20261029.md).

**2026-10-29 22:07 자문자답 수정 적용:** 새 Play로 Node 중계를 다시 시작하고 음성을 새로 연결한다. C++·맵 재빌드는 필요 없다. 첫 발화 전에는 맵 관측 전송과 음성 재생을 제한한다. [변경·검증·사람 재시험](SELF_DIALOGUE_FIX_20261029.md).

**2026-10-29 협동 음성 수정:** 명확한 로컬 전사는 직접 선택, 반복·맞장구는 기존 판단 유지, 말끝·대상 안내를 보완했다. Node 328·인터페이스 31, 실제 Gemma 25·Unreal 7·Live 5 및 버튼 질문 4 통과. 새 사람 시험은 미측정이다. [적용·계약·실패 포함 검증](NATURAL_COOPERATION_20261029.md).

**2026-10-29 병합 후 보완:** [검토·적용 기록](PR1_REVIEW_20261029.md). 관찰은 기본 UTF-8 32 KiB 이하이며 Puzzle Lab은 30,000 bytes부터 오래된 기억을 축소한다. 게임 결과는 `confirmed: true`와 `detail`(1~400 Unicode 코드포인트)을 포함하고 선택 불리언 필드 외 값을 넣지 않는다. 잘못된 보고는 terminal 상태를 확정하지 않으므로 수정해 다시 보고할 수 있다. 브라우저 `/api/live/close`는 생성 때 받은 `id`를 보내야 하며 native 음성은 제어 소켓에서 종료한다. 런타임 v1·사용 권한·실제 접촉 조건은 유지한다.

**2026-10-23 독립 v2 인터페이스:** 새 행동 통일은 [공통 계약·검사](ACTION_CONTRACT.md)와 [담당자 적용](MIGRATION.md)을 따른다. 아래는 기존 v1 안내이며 v2는 명시적 연결 전까지 적용되지 않는다.

**2026-10-21 관련 조작 경험 확장:** `agent_context.related_episodes`(최대 3개)와 `omitted_episodes`(이번 입력에 없는 경험 수)가 추가되었다. 항목은 `episode_id`, `trigger_sequence`, `last_sequence`, `game_time_seconds`, `scope_ids`, `detail`(최대 10,000자)이며 엔진은 상세 합계 14,000자도 제한한다. `detail`은 관찰 창의 JSON 문자열이고 인과 규칙이 아니다. 색상/종류 검색에 따라 관련성 순서로 전달하므로 에피소드 배열 자체가 시간순일 필요는 없다. 두 필드가 모두 없는 구형 입력은 유지한다. 증거 어댑터는 중복·미래·외부/내부 식별자 불일치를 거절하고 전역 로그로 대체하지 않는다. 원시 상세를 지시로 실행하거나 과거 ID를 후보로 추가하지 않는다. [BP·문 상태·검색/전송 제한](../../../Docs/AgentVolumeMemory_20261016.md).

**2026-10-16 Puzzle Lab 공간별 기억:** 선택 필드 `observation.agent_context`가 있는 관측은 AI별 현재 Volume·마지막 관찰·직접 본 경험만 전달한다. 이 경우 전역 `initial_scene` 주입과 전역 사건 로그 fallback은 금지한다. remembered 객체는 실행 후보가 될 수 없다. [설정·계약·수명·검증 범위](../../../Docs/AgentVolumeMemory_20261016.md). Node 135개 통과, 이번 Unreal 빌드·실플레이는 미실행.

**2026-10-16 음성·행동 신뢰성 체계화:** 발화 대장·기록 재현·문제 ID·실제 호출 추적·상태 변경 시 명령 전 재판단을 추가했다. Node 248/248, 동일 24사례×3회 Gemma 72/72·Qwen 36/72, 최종 실제 Unreal 6/6. 이 PC는 검증된 Gemma 12B 설정을 선택했고 팀 기본 모델은 유지한다. 새 사람 마이크·Live 말끝·청취 품질은 후속이다. [관리·적용·실패 포함 근거](VOICE_RELIABILITY.md). 아래는 작성 시점별 이력이다.

**2026-10-15 사람 음성 실패 후속 수정:** 위임 없는 자유 발화 복구, 잘린 말 재질문, 목표 상태 대조, 근거 없는 실행 발언 정정, 대화용 관측 축소·재생 대기 개선을 적용했다. Node **228/228**, Unreal native **4/4**, 실제 Qwen 전사 **6/6**·기존 맵 **7/7**, 실제 Live 합성 음성 **6/6** 통과. 사람 마이크 청취·외부 인식 누락은 후속이다. [수정·실패 회차·검증 근거](PUZZLE_LAB_HUMAN_VOICE_FIX_20261015.md). 아래는 각 작성 시점의 기록이다.

**2026-10-15 20:13 사람 녹화 분석 — 실행 실패 확인:** 로컬 large-v3-turbo·WhisperX large-v3는 `레버 좀 닫아봐`에 일치했으나 Live는 `레버 좀 닫`으로 끝났고, 위임·Qwen 호출·엔진 명령이 모두 0건이었다. 말끝을 복원한 진단 재생도 복구되지 않았다. 초기 맵 채택 지연과 재생 대기도 확인했으며, 말 중간 끊김의 단일 원인은 미확정이다. [두 STT·시각 대조·재현·수정 제안](PUZZLE_LAB_HUMAN_VOICE_ANALYSIS_20261015.md). 분석 결과이며 제품 수정은 아직 하지 않았다. 아래 합성 음성 성공은 해당 시험 조건의 결과다.

**2026-10-15 실제 Live 후속 완료:** 사용자 전송 승인 후 최종 발판 회차 **13/13**, 음성 대기·레버·버튼/비행동 대조군 **8/8** 통과. 실제 위임 없는 세 요청도 같은 Qwen admission→selection으로 한 번씩 복구했다. 발판 중복 후보·좌우 대상 연결·대화 이력 초과를 추가 수정했고 Node **221/221**, Unreal **5/5**, Editor 재빌드를 통과했다. [실패 포함 결과·범위](PUZZLE_LAB_VOICE_RETEST_20261015.md). 사람 장치와 자유 발화 품질, 설명의 인과 추정은 후속이다. 최신 맵을 다시 열고 Unreal·Node·음성을 재시작한다. 커밋·푸시 없음.

**2026-10-15 Puzzle Lab 코드 추가:** [별도 연결부·배치·검증 범위](../../../Docs/CausalJsonDiscovery.md). 새 행동 두 개를 추가했으며 기존 맵 경로는 유지한다. Unreal 빌드·실플레이는 아직 하지 않았다.

**2026-10-12 음성 연속성 수정:** 맵 시간 문자열의 전사 혼입과 반복 전송, 강한 복구 지시, 재생 버퍼 고갈, 인사·위임 시각 경계를 수정했다. Node **199/199**, Chrome **21/21**, Unreal native **4/4**, Qwen 의도 **10/10**·실제 Unreal 경계 **6/6**, Editor/Game 빌드 통과. 최종 긴 Live 기록의 엔진 FIFO 빈 큐 **108→0회**. 실제 위임 누락 3건의 복구·문 통과와 기능 12개를 통과했지만 맵 설명의 추정 표현 1건은 미통과로 남긴다. 두 AI·버튼 없는 음성·기존 변경 유지, 커밋·푸시 없음. [원인·실패 포함 검증·학기 근거](VOICE_CONTINUITY_FIX_20261012.md). 이 PC 빌드 완료, Unreal·Node 재시작과 새 음성 연결로 적용한다. 아래 기록은 각 작성 시점 기준이다.

최신 대화용 맵 계약: 작은 변경은 complete에 base/changes JSON을 함께 보낸다. 시간·엔진 revision은 로컬 검사와 진단에만 남긴다. observed_at 기준 5초 만료, ACK 뒤 채택, 무효화·구조 변경 후 전체 재전송은 유지한다. 엔진/모델 계약은 그대로다.


**2026-10-12 맵 관측 수명 보완:** 전체 조각 ACK 뒤 complete 전송 전에 새 관측의 만료 타이머를 설정한다. 만료는 observed_at + 5초이며 이전 버전의 타이머·무효화 ACK/재시도는 새 상태를 바꾸지 못한다. 전송 중 갱신 요청은 한 번 모아 즉시 이어 처리한다. 관측·모델 계약과 프롬프트·C++은 유지한다. [원인·검증·적용](MAP_CONTEXT_EXPIRY_FIX_20261012.md).

**2026-10-12 Live 누락 복구 계약:** `user_request.source`에 `voice_recovered`를 추가했다. 위임 ID는 `null`이며, 실제 위임 없이 시작한 작업으로 기록한다. 같은 Live에 한 번 재평가를 요청한 뒤에도 위임이 없으면 같은 행동 AI가 먼저 `admission`을 수행한다. 실행이 없는 idle 상태도 포함하며, 이 단계의 ChatActionModel 입력은 현재 사용자 지시·관측만 사용하고 과거 대화·기억은 제외한다. 원래 기억과 후속 selection의 전체 맥락은 유지한다. 별도 HTTP 모델은 새 출처와 idle admission을 지원해야 한다. 말끝 직후 위임은 추가 전사·출력 근거를 모아 처리한다. [상세 계약·검증](LIVE_DELEGATION_FIX_20261012.md). Node 재시작·새 음성 연결로 적용, 추가 C++ 빌드 없음. 아래 날짜별 설명은 당시 기준이다.

**2026-10-11 재검토 5건 후속:** 새 ID로 현재 지시를 반복하면 보류 교체 판단을 무효화한다(같은 ID 재전송은 중복 처리). 분할된 정정 접두어도 앞 대상과 이어서 새 위임에 전달하며, 전사가 아예 없는 위임에도 기본 5초 기한을 적용한다. 늦은 취소 판단·취소 API는 엔진이 확인한 종결 결과를 보존한다. [수정·회귀](REAUDIT_FIXES_20261011.md). Node 재시작·새 음성 연결로 적용한다. 두 AI·자동 음성·엔진/모델 계약은 그대로이며 추가 C++ 빌드는 없다.

**2026-10-11 독립 검토 후 수정:** [7건 수정·재검증](REVIEW_FIXES_20261011.md). 실행 중 새 요청은 같은 행동 AI가 먼저 `request_phase: admission`으로 `keep_current / ask / cancel / replace`를 판단한다. 교체 승인 뒤에만 기존 행동을 취소하고, 엔진 ACK와 새 idle 관측 후 `selection`으로 후보를 선택한다. 모델 어댑터는 새 단계와 응답을 함께 지원해야 한다. 관측/실행 엔진 계약과 두 AI 구조는 유지한다. 전사가 위임 시점을 덮지 못하면 부분 실행하지 않고 최대 5초 뒤 재발화를 요청한다. 취소/텍스트 입력의 음성 시각 경계, 맵 무효화 ACK 재시도·만료, 음성 종료 시작 시 게임 취소도 반영했다. Node 재시작·새 음성 연결로 적용하며 이번 추가 C++ 빌드는 필요 없다.

**2026-10-11 음성 자동 행동:** 요청 확정 버튼을 제거했다. 음성 지시가 행동 AI와 엔진에 자동 전달되고 “멈춰”로 취소한다. Node 140개·실제 Live/Qwen/Unreal 8개·맵 질문 회귀 8개·Chrome 7개·PIE 패널 1개·Editor/Game 빌드 통과. 새 음성 출처 `voice_delegated`를 계약에 추가했다. 구형 `voice_confirmed`도 지원한다. [변경·사용법·검증 범위](AUTO_VOICE_ACTIONS_20261011.md).

**2026-10-11 대화용 관측 연결:** 음성 연결 준비 후 기존 observationProvider를 읽기 전용으로 조회해 대화 AI에도 공개 맵 맥락을 전달한다. 기본 2초 갱신, 정보 질문 중 조회, 오래된 관측/단절 무효화를 지원한다. 게임 프로토콜·C++ 변경은 없으며 [전달 내용·ACK·종료 규칙](MAP_CONTEXT_FIX_20261011.md)을 참고한다.

**2026-10-08 패널 실행 경로 갱신:** `LV_Kyungmin` Play 중 I를 누르면 우리 World Subsystem이 브리지를 처음 생성한다. 첫 I 전에는 기존 NPC 명령 경로를 유지하며, 이후 Tab·숫자 1도 기존 interceptor를 통해 조정기로 전달한다. I 재입력은 UI 표시만 바꾸고 세션/작업을 종료하지 않는다. `-GPTLiveCoordinator` 즉시 생성과 `-GPTLiveNoVoice` 시험 옵션은 유지한다. 게임 어댑터가 있는 브리지의 자동 서버에는 `--coordinator-unreal`을 전달한다. Node와 C++을 함께 갱신·재빌드하며 [패널 사용·시험 기록](PANEL_SHORTCUT_20261008.md)을 따른다.

**최신 — 2026-10-08 Opus 5.5 검토 후 보완:** 모델 통신 종료 판정, 질문 길이, 진행 알림 중복, 취소 확인/재요청, 음성 재연결을 우리 코드에서 보완했다. 아래 수명 규칙과 [검토·수정 기록](OPUS55_REVIEW_20261008.md)을 따른다. Node와 브라우저를 갱신하고 `GPTLiveBridge` 플러그인을 재빌드한다. 팀원 원본·맵은 이번에 추가 변경하지 않았다.

**최신 — 2026-10-08 시점 정보 분리:** 관측에 선택형 `view_context`를 추가하고 우리 Node와 C++의 실행 전 검사를 맞췄다. 아래 관측 규칙과 [수정·검증 기록](VIEW_CONTEXT_FIXES_20261008.md)을 따른다. 새 관측을 구형 Node에 보내지 않도록 양쪽을 함께 갱신하고 C++을 재빌드한다. 경민·준영의 원본 코드·맵은 추가 변경하지 않았다.

**2026-10-08 검토 후 수정:** 음성 종료·게임 재접속·취소/전사 순서의 경계 문제를 우리 Node 코드에서 보완했다. 팀원 연결 계약·C++·맵은 유지한다. 게임 재접속 시 기존 음성 세션은 종료되므로 다시 **음성 연결**을 눌러야 한다. [수정 내역과 실제 검증](REVIEW_FIXES_20261008.md).

**최신 — 2026-10-08 준영 통합:** [SJY 연결 안내](SJY_INTEGRATION.md)에 실제 Qwen API, 모델 ID 설정, Tab/정지/숫자 1 전달, 준영 이동기 재사용과 최소 수정 두 파일을 기록했다. 아래 날짜별 미연결 설명은 당시 상태다. 실제 모델과 경민 맵을 통한 텍스트 실행을 검증했으며 새 게임 경로의 음성 통합은 남아 있다.

**2026-10-08 후속 연결:** 사용자 허용으로 경민 Exporter에 읽기 전용 캐시/getter를 최소 추가했다. `LV_Kyungmin/two_plate_door`의 실제 관측과 AIController·접촉·출구 이벤트는 우리 `CoordinatorPuzzleBridge`에서 연결했다. [현재 실행 방법·매핑·취소 의미·검증](KYUNGMIN_CONNECTION.md)을 따른다. 아래 일반 함수 경계는 유지하며, 이 맵의 기본 연결은 구현/실제 엔진 검증 완료, 준영 모델/API·실제 음성은 미검증이다.

현재 확정된 팀 역할을 유지한다. 아래 함수/JSON/행동 이름은 구현한 임시 경계다. 경민의 `LV_Kyungmin`, 준영의 RedCube 이동/API는 회의록에만 있으며 이 체크아웃에서는 찾지 못했다. 사용자도 현재 연결 정보를 갖고 있지 않아, 연결부 교체가 쉽도록 작성했다. **모의 통과를 팀원 게임·모델 연결 성공으로 취급하지 않는다.**

처음 읽는 팀원은 [연결부 5종 사용 안내](TEAM_USAGE.md)를 먼저 본다. 2026-10-01 현재 코드에 맞춰 경민·준영·영호의 담당, 입력·출력, Unreal 함수와 발판 유지 예제를 정리했다. 아래는 세부 기술 규칙이다.

**2026-10-07 실제 경민 코드 대조:** 초기 JSON 생성기는 GitHub main `7d46381`에서 확인했다. 이 파일은 아래의 실시간 observation과 다르다. 경민 코드를 바꾸지 않고 우리 쪽 `InitialSceneFileProvider`로 읽어 선택 필드 `decision_input.initial_scene`에 넣는다. [호환 분석·설정](KYUNGMIN_COMPATIBILITY.md)을 먼저 확인한다. 아래의 실시간 관측·실행 함수는 후속 연결 경계이며, 초기 JSON Exporter가 이미 구현한 기능이라는 뜻이 아니다.

## 바뀌는 것별 수정 위치

| 이후 변경 | 주 수정 위치 | 조정기 핵심 |
|---|---|---|
| 맵·색·액터 이름/배치 | 게임 필터의 공개 객체/후보, 실행기 객체 ID 매핑 | 수정 불필요 |
| 모델 주소 | `ACTION_MODEL_URL` | 수정 불필요 |
| API 응답 모양/모델 종류 | `HttpActionModel` 대신 `decide` 어댑터 주입 | 수정 불필요 |
| 관측의 Blueprint 필드명 | `BuildGameObservation`에서 공통 계약으로 변환 | 수정 불필요 |
| 기존 행동 enum 표현 | `mapKyungminState` 또는 Unreal 경계 매핑 | 수정 불필요 |
| 지원 행동 추가 | contracts의 행동 스키마 + 관측 후보 + 실행 allowlist/실제 매핑 + 샘플/테스트 | 수명 정책이 같으면 수정 불필요 |
| 음성 자동 제출 UX | `GameDialogueAdapter` 및 UI | 수정 불필요 |
| 다단계 계획/동시 실행 | 후속 범위. 수명 정책까지 설계해야 함 | 별도 설계 필요 |

## 영호의 공통 코드 호출 경계

```js
new Coordinator({
  context: { session_id, map_instance_id, observer_id }, config,
  observationProvider: {
    getObservation: async (context, { signal }) => observation,
    subscribe: (onWorldEvent) => unsubscribe, // 선택. 현재는 단절/맵 변경 무효화
  },
  actionModel: {
    // 실제 원격 취소 확인을 구현했을 때만 'acknowledged'. HTTP abort만으로 선언 금지.
    cancellation: 'local_only',
    decide: async (decisionInput, { signal }) => decisionResponse,
  },
  actionExecutor: {
    execute: async (command, { signal }) => { /* 전송; 성공/완료의 뜻이 아님 */ },
    cancel: async (operationIdentity, { signal }) => { /* 취소 전송 */ },
    subscribe: (onExecutionEvent) => unsubscribe,
  },
});
```

`runtime.mjs`가 실제 서버의 조립 위치다. 모듈 직접 통합은 위 함수를 주입한다. 별도 서비스를 만들 필요 없다. 같은 Unreal 소켓을 쓰더라도 `observationProvider`와 `actionExecutor`는 서로 다른 역할 객체다. 테스트는 이 경계만 바꿔 다른 ID·모델로 동작시킨다.

## 방경민 — 관측 함수와 게임 이벤트

1. 기존 퍼즐의 GPTLivePrintBridge Actor에 **UGPTLiveGameComponent의 Blueprint/C++ 서브클래스**를 추가한다. `bEnabled=true`, 고유 ObserverId를 설정한다. 기본 출력 데모 레벨에는 이 컴포넌트를 임의로 추가하지 않았다.
2. `BuildGameObservation(ContextJson)`을 구현한다. Context에는 Node 발급 session_id, 컴포넌트 BeginPlay 발급 map_instance_id, observer_id, schema_version이 있다. [정상 관측 예제](contracts/observation.valid.json)의 형식을 만들어 반환한다. 미구현 시 `observation_not_implemented`로 실패하며 빈 관측으로 실행하지 않는다.
3. 현재 게임 스레드에서 빠르게 관측 가능한 상태만 수집한다. 대화는 넣지 않는다. 관측 호출 자체에서 NavMesh 검색/네트워크/모델 응답을 동기 대기하지 않는다.
4. 위치·장애물·발판 점유·문 열림·플레이어 통과 등 판단에 필요한 공개 사실을 state와 후보에 넣는다. 숨은 문/발판/목표는 known_objects뿐 아니라 candidate/depends_on/exit_id에서도 제외한다. 모름은 `null` 또는 명시적 `unknown`으로 표현하고 false로 꾸미지 않는다.
5. `observation_revision`은 같은 인스턴스에서 단조 증가, `observed_at`은 조회 시점 UTC ISO8601이다. 이전 관측 캐시를 현재 시각만 바꿔 최신이라고 보내지 않는다. 실행 전제나 길이 바뀌면 후보 guard_token도 바꾼다.
6. 선택형 변화 알림은 공유 소켓에 `{type:'game.observation.changed', schema_version:1, session_id, map_instance_id, observation_revision}`를 보낸다. C++에서는 소유 Bridge의 `SendGameMessage()`를 사용한다. 현재 조정기는 이 이벤트를 매 프레임 추론 트리거로 사용하지 않는다. 새 맵은 새 hello/인스턴스로 연결한다. 범용 조건부 예약은 후속 범위다.

**좌표·객체 기준:** 예제는 Unreal 월드 좌표/cm/왼손 좌표계/X 전방/Y 오른쪽/Z 위/원점 [0,0,0]이다. 실제 맵 원점과 rebasing 여부를 반영해야 한다. 그리드면 셀 단위, cell_size, 원점, 축, 층 z 의미를 함께 합의한다. 서로 다른 표현을 같은 revision/좌표계로 보내지 않는다. 객체 ID는 표시명·색·매번 변하는 런타임 Actor 이름 대신 맵 정의의 고유 태그나 명시적 ID 표를 사용한다. 위치/표시색 변경에도 ID가 유지되고 같은 ID가 두 액터를 가리키지 않아야 한다. 새 플레이 인스턴스는 map_instance_id로 구분한다.

`execution_idle`은 새 실행을 받아도 되는 실제 엔진 상태다. 기존 BeginPlay MoveTo, 이전 소켓의 미확인 동작까지 포함한다. 컴포넌트도 자기 장부에 미종결 실행이 있으면 이 필드를 false로 덮어쓴다. 기존 자동 이동과 새 실행기가 동시에 캐릭터를 조종하지 않게 연결해야 한다.

**10/8 선택형 시점 정보:** `known_objects[].view_context`는 `player_distance_m`(0 이상), `player_right_m`, `player_forward_m`(각각 유한 수치) 세 필드를 담는다. 존재하면 세 필드가 모두 필요하며 다른 필드는 허용하지 않는다. 현재 어댑터의 거리는 플레이어 몸체→접근 위치, 좌우·전방 투영은 카메라 시점→접근 위치이며 단위는 미터다. 월드 `position`의 cm 단위와 구분한다.

이 값은 판단 입력 시점에 “오른쪽/앞쪽” 같은 표현을 특정 후보 ID로 해석하는 참고 정보다. 이후 회전/이동이 선택한 ID를 바꾸지 않는다. 불명확하면 모델이 질문하고 새 정정은 새 지시로 처리한다. Node와 C++ guard는 `view_context`만 조건 비교에서 제외하며 객체 ID·공개 범위·접근 위치·실제 상태·후보·인수·좌표계·실행 idle을 계속 검사한다. `state`에 들어 있는 거리 값까지 이름으로 제외하지 않는다. 기존 `view_context` 없는 관측은 새 Node에서 유효하지만, 새 관측은 구형 Node의 엄격한 스키마에서 거부될 수 있다.

경민이 제공/합의할 것: 퍼즐 브랜치·커밋·레벨 경로, AI/플레이어/발판/문 ID 표, 좌표계, 공개 범위, 관측 샘플(이동 전/유지/통과), revision/guard 갱신 조건, 통과를 판정하는 실제 이벤트.

## 서준영 — 모델 입출력

기본 `HttpActionModel`은 **확인된 정확한 endpoint**에 decision_input JSON을 POST하고 decision_response JSON을 받는다. `/v1/chat/completions`, `/responses`, 임의 모델명/포트를 추측하지 않는다. URL에는 인증정보/쿼리를 넣지 않으며 redirect를 따르지 않는다. 프로젝트 키 처리 원칙상 인증이 필요하면 명시적으로 주입한 클라이언트/헤더 어댑터에서 관리한다.

```powershell
$env:COORDINATOR_MODE = 'unreal'
# ACTION_MODEL_URL에는 실제 받은 주소를 설정한다.
npm start
```

모델 API가 이미 다른 형태면 **새 어댑터의 decide(input,{signal})만 구현**한다. 실제 API 프롬프트에 `input.user_request`, `input.dialogue`, `input.memory`, `input.observation`, `input.current_execution`, `input.recent_results`를 함께 넣고 반환을 공통 응답으로 변환한다. `input.initial_scene`가 있으면 초기 사전 정보로 별도 포함하고 현재 상태·실행 허가로 사용하지 않는다. 모델에 관측 ID만 주고 본문을 빠뜨리지 않는다. 요청/응답 ID는 앱이 발급한 것을 wrapper에서 검증하고 복사하며, 다른 호출의 결과를 현재 요청 ID로 재포장하지 않는다.

선택형 `ResponsesActionModel({client,model})`도 있다. SDK의 standalone `client.responses.create`를 사용한다. 이 어댑터는 행동 모델 자리 하나이며 Live의 managed Responses 백엔드는 켜지 않는다. client와 model은 호출자가 명시적으로 주입한다. 현재 코드가 사용자 키나 모델명을 자동 탐색하지 않는다. 실제 이 어댑터의 API 호출은 이번 작업에서 검증하지 않았다.

모델 취소 확인 지원 여부, 서버의 timeout/연결 종료 후 계산 정책을 알려 달라. 단순 fetch abort를 원격 계산 종료로 볼 수 없어 현재 HTTP 어댑터는 그 상태에서 후속 판단을 보류한다. 자동 재시도는 없다.

**10/8 HTTP 종료 판정 보완:** `ChatActionModel`과 `HttpActionModel`은 응답 본문을 끝까지 받은 경우와 전송 중 끊긴 경우를 구분한다. 연결 단절·본문 중단·어댑터 시간 초과·응답 크기 제한으로 읽기를 중단하면 `remoteWorkUnconfirmed=true`를 가진 오류를 조정기에 전달한다. 조정기는 모델 작업을 미확인 상태로 유지해 다음 판단과 세션 재시작을 막는다. 서버 작업이 실제 종료됐는지 확인하고 Node 런타임을 다시 시작해야 하며, 앱이 임의로 원격 종료를 확정하지 않는다.

초기 접속 거절·DNS 실패·연결 수립 시간 초과처럼 요청이 모델에 전달되지 않았음이 명확한 오류는 `model_connection_failed`로 처리해 서버를 시작한 뒤 새 요청을 허용한다. 완전히 받은 HTTP 오류 응답·JSON/후보 검증 실패도 다음 요청을 허용한다. 각 호출의 자동 재전송은 하지 않는다. 주입한 다른 모델 어댑터도 결과를 못 받은 것이 원격 계산 종료를 뜻하지 않으면 오류에 `remoteWorkUnconfirmed=true`를 명시할 수 있다.

명시적인 boolean `remoteWorkUnconfirmed`가 있으면 로컬 취소 신호보다 우선한다. `false`는 요청 미전송 또는 응답 수신 완료를 어댑터가 확인했을 때만 사용한다. 여러 주소를 시도한 `AggregateError`는 하위 오류가 **모두 connect 단계**일 때만 미전송으로 판정한다. 읽기 시간 초과를 접속 실패로 간주하지 않는다.

확인 질문의 모델 디코딩 스키마와 공통 응답 계약은 같은 `questionSchema`를 사용한다. 최대 길이는 Unicode 코드 포인트 300개이며, 공통 문자열 스키마의 길이 검사도 코드 포인트 기준이다. 잘못된 UTF-16·NUL·전체 payload 바이트 검사는 유지한다. Live에 전달하는 안내는 별도로 400바이트 이내로 자른다.

## 서준영 — 실제 이동·상호작용

- `CanExecuteGameAction(CommandJson)`: **기본 false**. candidate_id/guard_token/target_id/arguments를 현재 관측과 ID→액터 매핑으로 다시 검사한다. 객체 생존·접근·발판/문 조건과 담당 실행기의 idle까지 게임 스레드에서 확인한다. 이 검사 직후 `ExecuteGameAction`이 같은 스레드에서 호출된다.
- `ExecuteGameAction(OperationId,CommandJson)`: 허용된 move_to/hold_plate/wait만 기존 AIController/MoveTo/유지 로직으로 연결한다. 코드 문자열/콘솔 명령/임의 UFunction 호출로 일반화하지 않는다.
- `ReportGameAction(OperationId,Status,Phase,ResultJson,ErrorCode)`: 실제 엔진 이벤트를 보고한다. 컴포넌트가 저장한 session/map/task/epoch/operation과 증가 sequence를 붙인다. 모델의 “성공” 문장을 result로 사용하지 않는다.
- `CancelGameAction(OperationId)`: MoveTo·유지 작업을 실제로 정지/해제하고 나서 cancelled + confirmed=true를 보고한다. 취소 수신만으로 완료 이벤트를 만들지 않는다. EndPlay도 미종결 작업에 취소를 요청한다.

동일 operation_id는 다시 실행하지 않는다. 컴포넌트의 인스턴스당 장부 상한은 2,000이다. 상한/중복/잘못된 envelope는 거부하며, 애플리케이션에서 접수를 확인할 수 없으면 unknown이 된다. 임의 재발급·재실행하지 않는다.

### 기존 enum을 바꾸지 않는 매핑

| 기존 값 | 공통 status/phase | 필요한 실제 증거 |
|---|---|---|
| Idle | 실행 중 작업 없는 상태. 완료로 변환하지 않음 | idle 여부 |
| MovingToPlate | running / moving | 이동 시작/진행 |
| HoldingPlate | running / holding | `plate_held=true`, 실제 접촉 |
| WaitingForPlayer | running / waiting_for_player | `plate_held=true`, 발판 계속 유지 |
| Completed | completed / null | hold 작업이면 `player_passed=true`, `held_until_passage=true` |
| Failed | failed / null | `confirmed=true`, 실제 실패 사유 |

accepted는 공통 실행 수신 단계다. 기존 enum에 추가하도록 강제하지 않는다. cancelled와 unknown도 기존 enum을 임의로 바꾼 값이 아니라 **경계에서 협의할 실행 수명 초안**이다. unknown은 앱의 미확인 상태이므로 엔진 status 목록에는 없다. 실패/취소/부분 실행의 실제 의미는 세 사람이 확인해야 한다.

**10/8 진행·취소 수명 보완:** 같은 status/phase/result/error의 heartbeat도 sequence 검증과 실행 생존 타이머 갱신에 사용하지만, 이력·화면·대화 AI에 같은 알림을 반복하지 않는다. 취소 대기 중 heartbeat는 취소 확인 기한을 연장하지 않는다. 취소 확인 시간이 초과되면 반복 취소로 `unknown`을 숨기지 않으며, 동일 작업/실행 ID의 늦은 실제 정지 확인이 오면 `cancelled`로 갱신한다. 취소 대기 중 **새 command_id**로 같은 문장을 제출하면 별도 요청으로 대기하고 실제 정지 확인 후 한 번 실행한다. 같은 command_id의 재전송은 계속 중복 제거한다.

음성 재연결에서는 브라우저가 생성 응답/데이터 채널의 세션 ID와 상태 방송의 ID를 대조한다. 새 세션 생성 전의 오류는 HTTP 실패 경로로 정리한다. 네이티브 UI는 `voice.start` 뒤 서버가 순서대로 보내는 새 `connecting` 상태를 기다리며 그 이전의 종료 상태는 무시한다. 명시적 시작 실패 응답과 새 세션의 오류·단절은 계속 마이크/재생을 정리한다.

### 공유 소켓 envelope

기존 hello의 protocol:1과 print/result 메시지는 그대로다. 게임 컴포넌트가 활성화되면 hello에 `game:{schema_version:1,map_instance_id,observer_id}`가 붙는다.

| Node → Unreal | Unreal → Node |
|---|---|
| `{type:'game.observation.request',request_id,context}` | `{type:'game.observation',request_id,observation}` 또는 error |
| `{type:'game.action.execute',command}` | `{type:'game.execution.event',event}` (accepted 후 running/terminal) |
| `{type:'game.action.cancel',command:{schema_version,session_id,map_instance_id,task_id,task_epoch,operation_id}}` | 같은 operation의 cancelled 또는 실제 실패/완료 |

## 합의가 필요한 항목과 통합 시연

**2026-10-08 전사 보관 수정:** `COORD_MAX_UTTERANCES`는 전사 조각 수가 아닌 발화 단위에 적용한다. 연결부는 오래된 발화의 조각을 함께 정리하며, 현재 요청의 앞부분을 잘라서 후보로 만들지 않는다. 4,000자 발화 제한·세션 전사 이벤트 상한·실제 역순/누락 시 거절·명시적 확정 원칙은 유지한다. 긴 일반 대화나 AI 답변만으로 이후 위임이 영구 차단되던 문제를 [실제 로그 재생과 Live 시험](VOICE_TRANSCRIPT_RETENTION_FIX_20261008.md)으로 수정했다.

공통으로 계약 필드/행동 이름, 확인 질문과 수정 UX, 관측/실행 한도·timeout, 결과 미확인 재조회 방식, 취소 확정 근거, 출력 잠금과 게임 행동 간 관계를 합의해야 한다. 임의 지연 목표를 정하지 않았다. 게임 모드에서 print 도구를 행동 모델에 추가하지 않았고 수동 출력 회귀 경로만 유지한다.

1. 실제 모듈로 개발 화면의 확정 텍스트 “내가 문을 통과할 때까지 파란 발판을 밟고 있어”를 입력한다. 실제 맵의 이름/ID/규칙에 맞게 문장을 바꾼다.
2. 동일 request_id에 대해 조정기의 decision_input 로그와 모델 서버 수신 로그를 함께 확보한다. session/map/task/epoch/revision도 확인한다.
3. 동일 operation_id로 엔진 접수 → MoveTo 진행 → 실제 발판 접촉·유지 → 플레이어 통과 → 완료를 남긴다. 시작/도착/완료 시각을 분리한다.
4. 최신 관측 실패, 모호한 대상, 모델 응답 오류, 취소, 느린 이전 응답, 연결 단절을 각각 확인한다.
5. 실제 Live 세션·마이크로 같은 흐름을 시험한다. 버튼 없이 지시 자동 전달, 이동/판단 중 질문과 답변, actual output PCM과 사람의 청취, 취소/끼어들기를 별도 확인한다. API 문맥 접수, 음성 데이터 수신, 실제 스피커 재생을 서로 대체하지 않는다.

2026-10-08부터 서버 CLI는 [진단 기록기](DIAGNOSTICS.md)를 기본 연결한다. `decision_input`, `decision_response`, `execution_command`, `execution_result`와 음성 전사·위임·후보 변경을 `Saved/GameplayDiagnostics`에 자동 기록한다. 크기 한도에 걸린 레코드는 명시적인 생략 이벤트를 남긴다. 실험 문장/게임 상태는 저장되며 키·인증 헤더·원본 마이크는 제외한다. `COORD_DIAGNOSTICS=0`이면 기록을 끈다. `scripts/demo-coordinator.mjs`의 기존 모의 보고서도 별도로 유지한다.

## 2026-10-15 추가: Puzzle Lab 선택형 연결

`PuzzleLabAIBridge`는 기존 LV_Kyungmin 어댑터와 별개다. [구현·에디터 배치·검증 한계](../../../Docs/CausalJsonDiscovery.md)의 2026-10-15 항목을 따른다. 기존 문서의 `hold_plate` 의미는 바뀌지 않는다.

- 새 후보 `interact(target_id, {})`: 장치 API가 한 번 수락했을 때만 완료, `result.interaction_applied=true` 필수. 문 변화의 인과 증거/레벨 완료는 아니다.
- 새 후보 `occupy_plate(target_id, {})`: 실제 해당 AI 점유를 확인한 시점에 완료, `result.plate_held=true` 필수. 문 통과까지 유지 완료를 뜻하지 않는다. 이후 새 이동 전까지 그 위치에 남는다.
- 둘 다 현재 observation의 정확한 candidate/guard/dependency 검사와 기존 작업 중복/취소 규칙을 따른다. Node와 Unreal 공유 허용 목록·결과 검사를 함께 갱신했다. 기존 생산자는 새 후보를 생성하지 않으므로 기존 경로에는 새 실행 권한이 생기지 않는다. 새 생산자는 구버전 소비자와 혼용하지 않는다.
- Lab은 initial_scene 정답 관계를 보내지 않는다. 자동 Volume 현재 샘플을 행동 입력으로 축약하며 기록 원본의 대체가 아니다. 대화/최근 실행 결과 외에 과거 관찰 파일을 학습 기억으로 적재하는 기능은 아직 없다.
- 40개 선택 Node 시험 통과. 전체 소켓 통합은 ws 의존성 부재로 미검증, Unreal 빌드·실플레이 미실행. 과거 성공 기록과 구분한다.
