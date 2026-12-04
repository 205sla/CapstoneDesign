# README 정리 전 기록

2026-12-04에 `main`의 `a9952e8`에서 보관한 이전 README다. 날짜별 개발 기록과 과거 설치·저장소 안내를 남겼다. 본문에서 “현재”, “최신”, “미커밋”이라고 한 상태와 Azure 비용·사용량은 각각 작성 시점 기준이다.

현재 실행 방법과 문서 입구는 [프로젝트 README](../../README.md), 11월 25일 main 반영 범위는 [게시 기준](../Test1016Publication_20261125.md)을 따른다. 상대 링크만 보관 위치에 맞게 조정했으며, 저장소 밖 학기 문서는 별도로 보유해야 열린다.

보관 시 원문 링크 1건의 파일 부재를 확인했다. `Docs/Reports/20261122/PlaySession/timeline.md`는 현재 main에 포함되어 있지 않다. 당시 참조 경로는 본문에 유지하며, 해당 시험의 요약은 [사람 시험 분석](../Reports/20261122/PlaySession/Review.md)에서 확인할 수 있다.

---

# CapstoneDesign

2026-11-25 게시 기준: [시작 스테이지·레버 접근·문턱·출구·리프트·계단 변경과 검증·남은 문제](../../Docs/Test1016Publication_20261125.md). 아래 날짜별 기록의 미커밋·사람 시험 대기 표기는 각 작업 당시 상태다.

<!-- stage7-stairs-fixed-20261125 -->
2026-11-25: 7구역 계단에 전용 보행 충돌을 적용했다. 저장 맵에서 보라 레버 조작 7.1초, 계단 개발/회귀10·별도3시나리오 통과. 리프트17/17·출구15/15·인터페이스31/31 통과. 이후 02:43 사람 음성 시험에서도 계단 통과·보라 레버 실제 조작을 5.819초에 완료했다. 출발점이 달라 자동 시험과 속도 비교는 하지 않는다. 외형·다른 액터·기존 소스 보존. [수정·실패 이력·사람 검증 범위](../../Docs/Stage7Stairs_20261125.md).

2026-11-25: 리프트의 가상 외곽 탑승점 대신 실제 발판 표면을 검사하고, 올라서서 기다리는 `move_to`와 층간 운행 `ride_lift`를 구분했다. 실제 리프트 15시나리오 48판정, Node827·인터페이스31·native11 통과. 자유 음성 사람 재시험은 후속이다. [원인·변경·실패 이력·검증 범위](../../Docs/LiftBoarding_20261125.md).

2026-11-25: 6→7 출구 발판 두 개의 연결 틈40cm를 메웠다. 저장 맵에서 열린 문 실제 통과·플레이어 양방향 보행·닫힌 문 차단 확인. 넓은 시험39/42판정 통과이며, 출구를 지난 뒤7구역 리프트 쪽 합류 실패는 별도로 남겼다. [수정 범위·검증·미해결](../../Docs/Stage6Exit_20261125.md).

2026-11-25: 6구역 오른쪽 문턱 하나를 20cm 낮추고 충돌을 유지했다. 저장된 맵의 노란 레버 네 재현, 파란 레버, 합류, 양방향 통과와 차단 대조를 포함한 실제 엔진 15개 시나리오·34판정을 통과했다. [수정 범위·재실행·남은 과제](../../Docs/Stage6Threshold_20261125.md).

2026-11-24: Test1016 레버 접근점을 주변 후보에서 검증해 선택하도록 보완했다. 파란 레버 두 재현을 포함한 실제 엔진 14개 시나리오·47판정, native 4개와 인터페이스 31개를 통과했다. [구현·검증·사람 시험 방법](../../Docs/InteractionApproach_20261124.md).

**2026-11-24 main 반영·시작점 디버그:** 경민 버전을 PR #9로 main `a60a269`에 병합한 뒤, `codex/debug-start-stage-20261124`에서 음성 연결 전 1~7스테이지 선택·적용 기능을 추가했다. 플레이어·AI 이동/착지 7/7, 네이티브4/4·인터페이스31/31·Editor 빌드 확인. 실제 맵 61판정 중56통과·관측 구역 중첩5불일치를 그대로 기록했다. 새 기능은 로컬 브랜치이며 main 추가 반영·푸시 전이다. [사용법·검증·기존 질문 문제와 구역 중첩 한계](../../Docs/DebugStartStage_20261124.md).

**2026-11-22 확정 원인 수정:** 위치 교환 경험·지연 결과 연결, 위임 약속의 행동 AI 전달, 대상 없는 요청 확인, 사람 이동 목적지 판정, 경로 후보/실패 이유, 비차단 기억 정리·발화 직전 재관측, 대화 요약·음성 재연결 인계, 질문 중복·불완전 출력 검사, 비동기 진단 저장을 수정하고 손상 LFS 에셋9개를 복원했다. Node820/820·인터페이스31/31·실제 모델8/8·TTS·Test1016 엔진3/3 통과, Editor 빌드 성공. Native 최신 합산54/55로 기존 Kyungmin 패널 fixture의 관측 방식 불일치1개는 남았다. 장시간 마이크 사람 시험과 미확정 음향/경로 원인은 해결 판정하지 않는다. [수정·실패 이력·검증 한계](../../Docs/Reports/20261122/Fixes/RESULTS.md).

**2026-11-22 시험 원인 후속 조사:** 기록 응답/현행 JS 전달기 등을 이용한 오프라인8개 점검에서 주황 참조 고정 거절, reply 모드의 약속 미실행, 반복 질문, 잘못된 언어 출력 통과를 재현했다. 사람 접근1건은 목적지에 도착했지만 이동한 사람의 현재 위치로 판정해 실패했고, 로드 오류 에셋9개는 전체 zero-filled 및 LFS 기대 해시 불일치다. 파랑 경험 결과 연결 누락 외에 캐릭터 변화가 경험 투영에서 제외되는 경계도 확인했다. 제품 수정·새 API/엔진 시험은 없으며 경로 거부의 세부 기하학 원인·음향 원인은 미확정이다. [원인 대장·확정 근거·남은 범위](../../Docs/Reports/20261122/PlaySession/RootCauses.md).

**2026-11-22 연속 사람 시험 로그 분석:** 현재 PC `kyungmin`에서 Test1016 약 58분 플레이의 최종 두 캐릭터 출구 도착을 확인했다. 후속 사용자 보고상 여러 실패 뒤 AI를 직접 이동시킨 보조가 포함돼 자력 경로 해결·무개입 클리어로 평가하지 않는다. 명령 완료31/실패7은 엔진 종료 결과다. 파란 위치 교환5회가 observation_gap으로 경험을 닫아 결과/장기 기억에서 누락되는 경로, 약속 후 실행 누락·대상 고정 거절, 경로 판정 논쟁과 기억 정리 대기를 분리했다. 제품 수정·재시험 없이 원본 진단/선별 근거와 해시를 보관했다. [스테이지별 결과·확인 원인·남은 가설](../../Docs/Reports/20261122/PlaySession/Review.md), [전체 대화·실행 타임라인](../../Docs/Reports/20261122/PlaySession/timeline.md). 형제 학기 문서 폴더 부재로 이곳에 기록한다.

**2026-11-15 main → LYH 통합:** `main 0f764fa`의 최신 Test1016·휴식 공간·리스폰·클리어 연출을 반영했다. 사용자 선택대로 기존 미커밋 Test1016과 이번 백업을 제거하고 별도 5개 파일은 보존했다. Editor 빌드·인터페이스31 통과, 엔진 첫12/13 뒤 공간 검사 단독1/1 통과, 맵 로드·BP10개 컴파일 확인. LYH 대화·행동·TV 코드 유지, 실제 낙하·클리어·음성 사람 시험은 후속. [범위·실패 이력·적용](../../Docs/MainIntoLYH_20261115.md).

**2026-11-15 스테이지 낙하 복귀 (빌드/PIE 미검증):** 기존 Volume에 플레이어/AI용 TargetPoint를 연결하고 `PuzzleStageRespawnManager` 하나가 플레이어의 마지막 진입 스테이지를 기억한다. 둘 중 하나의 Z가 `FallZ`보다 낮아지면 기존 캐릭터 둘을 해당 시작점으로 이동시킨다. 사용자 요청으로 별도 충돌 검증·복귀 이벤트·자동화 검사와 조정기/NPC/빌드 설정 수정은 제거하고, 기존 `StopCommand`와 이동 정지만 호출하도록 단순화했다. TargetPoint는 발 위치 기준으로 안전한 바닥에 서로 떨어뜨려 배치하고, `FallZ`는 플레이 공간보다 낮고 엔진 Kill Z보다 높게 설정한다. 퍼즐 상태와 경험 기억을 초기화하지 않는다. 에디터 연결·빌드·실제 낙하 시험은 사용자 진행이다. 학기 문서 폴더가 지정 경로에 없어 기존 README에 기록한다.

**2026-11-13 클리어 도착 연출 (빌드/PIE 미검증):** `PuzzleClearZone`을 출구에 배치하고 `Companion`에 레벨의 AI Pawn을 지정하면, 로컬 플레이어와 지정한 AI의 원점이 `ClearBounds` 안에 동시에 들어왔을 때 한 번만 문구를 표시한다. `Player`는 비워 두면 로컬 플레이어 0의 현재 Pawn을 사용한다. 기본 문구는 “스테이지 클리어!”, `Display Seconds`는 5초이며 페이드 인·아웃 후 사라진다. 별도 위젯 BP나 레벨 BP 연결은 필요 없고 `On Cleared`로 추가 연출을 연결할 수 있다. `Reset Clear` 또는 새 Play로 다시 시험한다. 전체 액터 순회 없이 0.1초마다 두 Pawn의 위치만 판정하며 입력 모드·기존 관찰/경험·조정기 계약은 변경하지 않는다. 인터페이스 검사 31개 통과, C++ 빌드·실제 문구/도착 판정은 사용자 확인 대상이다. 학기 문서 폴더가 지정 경로에 없어 이곳에 기록한다.

**2026-11-13 기본 맵 확정:** 앞으로 기본 개발·사람 시험은 `LV_Test1016`에서 진행한다. LYH는 `Start-Test1016.cmd`로 Live + Terra high 협동 모드를 열고 음성은 직접 연결한다. 에디터/게임 시작 맵과 일반 조정기 실행기의 기본 맵도 Test1016으로 맞췄다. [실행·로컬 커밋 범위](../../Docs/LYHTest1016Default_20261113.md). [연속 발화·대상 확인 수정과 검증](../../LiveDemo/docs/coordinator/COOPERATIVE_PENDING_FIX_20261113.md).

**2026-11-12 최신 main → LYH 반영:** main `0c3be2c`까지 관측 최적화·위치 공유·기믹·Test1016 변경을 병합했다. Editor 빌드·Node637·인터페이스31 통과. 실제 엔진16/17이며 구형 LV_Kyungmin I키 연결1건은 미해결로 남긴다. 기존 미커밋5개·TV/공간 기능 보존, 로컬 반영·푸시 없음. [병합 범위·시험 환경 수정·남은 호환 문제](../../Docs/MainIntoLYH_20261112.md).

**2026-11-12 관찰 대상 명시화 (빌드/PIE 미검증):** 현재 들어간 자동 Volume 안에서도 `Observation.Kind.*` Actor 태그가 있는 객체와 플레이어/AI Pawn만 수집하도록 제한했다. 동료 기억 컴포넌트가 등록됐지만 아직 possession 전인 Pawn은 동료로 포함한다. 일반 메시·프로젝트 BP/컴포넌트·`Observation.NavTarget`만으로는 포함하지 않으며, 명시적 Ignore/관리자 제외는 유지한다. NavTarget 관찰점에는 `Observation.Kind.Waypoint`도 필요하다. 잘못되거나 충돌하는 Kind 값은 기존 메타데이터 검사로 드러내며 자동으로 권한을 부여하지 않는다. 태그 제거 시 현재 관찰은 중단하지만 마지막 관찰·행동 경험은 기억에 남고, 태그 복원 또는 재진입 때 새 상태를 관찰한다. 기존 legacy 실험 수집은 유지한다. 현재 관찰 경계 검사와 태그 추가/제거·배경/무태그 Device 제외·경험 보존 회귀 검사를 보완했다. 실제 객체 수·FPS 및 C++ 검사는 사용자 빌드 후 확인 대상이다.

현재 방 수집 변경의 정적/오프라인 확인: `npm run test:interface` 31개, 관찰 JSON 검증기 단위 검사 13개, `git diff --check` 통과. 실행 중이던 이전 빌드의 마지막 기록은 `Stage_01` AI 현재 객체 75개 대 전체 기록기 870개였다. 이는 범위 차이의 근거이며 새 코드의 수집 개수나 성능 검증 결과는 아니다.

**2026-11-12 현재 방만 수집하도록 변경 (빌드/PIE 미검증):** 사용자 요청으로 자동 관찰은 `PuzzleAgentMemoryComponent`가 등록된 비플레이어 Pawn이 실제 들어간 Volume만 수집한다. 관찰자가 없거나 모든 방 밖이면 유효한 빈 관찰이며 전체 방으로 대체하지 않는다. 퇴장한 방의 객체는 수집에서 제거하고 AI의 마지막 관찰·경험은 기존 기억에 남긴다. 재진입은 새 기준 상태로 관찰한다. 미진입 방의 레이아웃·객체·`AdditionalActors` 우회 수집을 차단하며, 여러 동료가 있으면 기록기는 현재 관찰 구역의 합집합을 수집하되 각 동료의 공개 경계는 유지한다. 자동 Volume이 있는 맵에서는 기존 InitialGameState/Advanced 정의의 전체 맵 시작 내보내기도 건너뛴다(과거 파일은 삭제하지 않음). 명시적인 legacy opt-in 실험 수집은 별도 유지한다. Volume 위치 판별·현재 방 객체 탐색을 위한 가벼운 순회는 남아 있으나 비활성 방의 객체 상태·BP 속성 스냅샷은 만들지 않는다. 무관찰자·첫 진입·퇴장·재진입·플레이어 단독 진입·다중 동료·외부 참조·전체 맵 내보내기 차단 회귀 검사를 추가/보완했다. 실제 수집 개수·프레임 개선과 네이티브 검사는 사용자 빌드 후 확인해야 한다.

**2026-11-12 관찰 성능 후속:** 첫 수정 빌드 후 사용자 측정은 Frame 150~300ms / Game 약 140ms / Draw 4.7ms / GPU 28ms였다. 실제 로그(22:40~22:41 KST, 세션 `FCD94AD5-4D20-33CB-3985-32868F5DC0C1`)에서 870개 객체 수집 약 68~75ms, 비교 약 23~26ms, publish 약 24~49ms를 확인했다. 후속으로 한 수집 회차 내 클래스별 관찰 속성 목록 재사용, 비교용 전체 스냅샷 복사 제거, 변하지 않은 객체의 JSON 표현 재사용을 추가했다. 값·태그·공간 소속은 계속 검사하며 캐시는 회차별 속성 목록 또는 비교를 통과한 출력 값에 한정한다. 새 필드/동적 값·태그 변경 및 이전 스냅샷 불변성 회귀 검사를 보완했다. 후속 C++ 빌드·네이티브 검사·성능 재측정은 미실행이며 첫 수정의 성능 수치를 후속 결과로 해석하지 않는다.

**2026-11-12 관찰·기억 성능 보완 (빌드/PIE 미검증):** 사용자 측정 `Game 707ms`, 당시 세션 868개 객체·전체 상태 약 1.3MB를 확인했다. 관찰 주기는 0.1초로 유지하면서 주기 타이머의 같은 프레임 내 밀린 호출을 제한하고, AI 기억은 문자열 변환 왕복 없이 메모리의 관찰 스냅샷을 받는다. 전체 `CurrentState.json`은 기본 게임 시간 1초 간격으로 저장하고, 행동·결과·종료 시에는 즉시 저장한다. 사건 JSONL, Volume 공개 경계, 이전 방의 기억·경험 검색은 유지한다. 파일 저장은 동기 방식이며 비동기화/관찰 대상 축소는 하지 않았다. 50ms 이상 수집은 `[PuzzleObservationPerf]`로 단계별 시간을 최대 5초마다 남긴다. `test:interface` 31개 통과; `Capstone.CausalDiscovery.ObservationScheduling` 검사 추가 및 기존 기억/계약 검사 보완. 네이티브 검사와 실제 FPS 개선 확인은 사용자 빌드 후 진행해야 한다. 학기 문서 폴더가 현재 지정 경로에 없어 이곳에 기록한다.

**2026-11-12 파랑 위치 교환 단순화:** 기존 BP_Lever_Blue의 조작 이벤트에서 `Swap Player And AI` 노드 하나를 호출한다. 별도 패드·준비·교환 관리 액터는 제거했다. [기존 레버 연결](../../Docs/BlueLeverPositionSwap_20261112.md). 사용자 빌드·BP 연결·실제 실행 확인 대기.

**2026-11-12 LYH 상태·공간 분리:** 위치·방향과 문·레버 상태를 독립 채널로 나누고 ref/범위·만료·복구 경계를 검증했다. Node635·인터페이스31·실제 엔진6 통과. 합성 Live 연속 이동에서 전송268→111·상태 만료13→0. 좌우/미측정 방향 단정과 음성 품질 문제는 남는다. [다른 맵 적용 계약·검증·남은 실패](../../LiveDemo/docs/coordinator/CONTEXT_CHANNELS_20261112.md). [LYH 커밋·게시 범위](../../LiveDemo/docs/coordinator/LYH_PUBLICATION_20261112.md). 적용 시 Node 서버와 음성 세션을 새로 시작한다.

**2026-11-12 LYH 상태 전달 수정:** 엔진 관측 읽기와 Live ACK 대기를 분리하고 같은 상태의 반복 전송을 제거했다. Opus 5.5 xhigh 자문을 검증해 선택 반영. Node619/619·인터페이스31/31·실제 엔진6/6, Live 비교 전송39→14·별도 문장48→16. 음성 누락 완전 해결은 미확정이며 Node·음성 재시작이 필요하다. [원인·통제 비교·남은 한계](../../LiveDemo/docs/coordinator/LIVE_CONTEXT_AUDIO_FIX_20261112.md).

**2026-11-12 TV 헤드 런타임:** 기존 동료에 CRT TV 머리·8종 표정·입 움직임을 적용하고, 별도 Decisions 표정 프로세스를 LYH와 SJY 작업 브랜치에 연결했다. [실행·구조·한계](../../LiveDemo/docs/coordinator/TV_HEAD_EXPRESSIONS.md), [실제 API·엔진 및 회귀 검증](../../LiveDemo/docs/coordinator/TV_HEAD_TEST_RESULTS.md). 로컬 미커밋 결과이며 기존 작업은 보존했다.

<!-- S-217 test correction -->
**2026-11-10 테스트 보완·로컬 커밋:** 정상 사람 역할 사례의 AI 전용 설정을 바로잡았다. 원래 권한 충돌 사례는 별도로 유지했다. 전체 Node591/591·인터페이스31/31, 수정 원래 사례1/1·새 표현1/2. 역할 누락과 권한 충돌의 모델 실패는 남기고 공간 수정·테스트 보완을 로컬 커밋으로 보관한다. 기존 미커밋44 보존, 원격 푸시 없음. [수정·판정·실패 기록](../../LiveDemo/docs/coordinator/SPATIAL_GROUNDING_20261110.md)

<!-- S-217 spatial grounding -->
**2026-11-10 공간 정보·시점 수정 S-217:** LYH-CoopAgent에서 의미/계획/대화에 공개 거리·방위를 보존하고 AI 몸·사람 카메라 기준을 구분했다. Fable 5.2 high 사전 자문, Node587·인터페이스31·실제 엔진 방향4개 확인. Terra 개발4/4·별도20개 공간 기준20/20이나 계획 권한 포함19/20, 높이3/3. 사람 역할 계획 오류·지연 및 새 음성/게임 전체 경로는 남는다. 기존 미커밋44 보존, 이번 커밋·푸시 없음. [원인·검증·적용](../../LiveDemo/docs/coordinator/SPATIAL_GROUNDING_20261110.md)

**2026-11-08 두 트랙 운영:** 영호는 `LYH-CoopAgent`, 준영은 `SJY-RuleBase`에서 개발한다. 공통 맵·연결부 변경은 `main`을 통해 공유하고 트랙 전체는 서로 병합하지 않는다. 기존 영호 개발 폴더는 유지하며 레버 라벨 4개 파일은 로컬 미커밋 상태다. [브랜치·작업 위치·PR·비교 기준](../../Docs/TwoTrackWorkflow.md).

**2026-11-05 LV_Test1016 Terra 실행:** `Start-Test1016.cmd`로 기존 레벨을 Live 대화 + Terra high 행동 AI의 협동 모드로 연다. [키 경로·실행·검증 범위](../../Docs/Test1016Terra_20261105.md).

**2026-11-05 7색 협동 기믹 소스 추가:** 새 Rainbow 레버/기믹에 권한 검사, 협동 노란 문, 주황 다리, 빨간 위험 정지, 파란 회전, 초록 수평 발판, 보라 승강기, 남색 전원을 구현했다. [15개 스테이지 역할·동선](../../Docs/RainbowStagePlan_20261105.md), [BP·에디터 연결·시험 안내](../../Docs/RainbowEditorSetup_20261105.md). 사용자 요청으로 빌드·네이티브/PIE 시험은 하지 않았고, 맵·BP 제작은 사용자 진행이다. 기존 맵·갈색 다리와 조정기 v1은 자동 전환하지 않는다.

**같은 날 기존 레버·문 유지:** Actor+단일 Toggle Device+태그로 기존 `BP_LabLever`를 연결하고, 새 `RainbowCoopDoorComponent`를 기존 `BP_LabDoor`에 붙여 오늘 만든 노란 협동 판정과 기존 Open/Close 애니메이션을 함께 사용한다. [컴포넌트 추가·기존 Condition 비활성·이벤트 연결](../../Docs/RainbowExistingLeverStage01_20261105.md). 사용자 재빌드·에디터 연결·PIE 확인이 필요하며 기존 BP·맵은 수정하지 않았다.

**2026-11-05 자동 시험 재현 정리:** 협동 신뢰성 수정과 고정 입력·합성 음성·공통 실행기를 포함한다. [다른 PC 준비·실행](../../LiveDemo/docs/coordinator/AUTOMATED_TEST_REPRODUCTION.md), [이번 검증과 남은 실패](../../LiveDemo/docs/coordinator/PORTABLE_COOP_PUBLICATION_20261105.md)를 먼저 확인한다. 아래 미커밋/미검증 표기는 각각 작성 당시 상태다.

<!-- S-185 begin -->
**2026-11-04 협동 장부·사람 시험 준비:** 제안/합의/역할을 별도로 기억하고 공개 조건과 실제 접촉·해제·완료에 따라 이어 행동한다. 기본 사람 시험 프로필은 Live + GPT-6.1 Sol(low) 행동 AI 하나다. [실행·시험 순서·최종 결과](../../Docs/ProceduralCoop/HUMAN_TEST_READY.md), [원인·구현·실패 포함 범위](../../LiveDemo/docs/coordinator/COOPERATIVE_READINESS_20261104.md). 사람의 자유 대화 경험은 아직 미검증이며 아래 이전 수치는 각 작성 당시 기록이다. 커밋·병합·푸시 없음.
<!-- S-185 end -->

**2026-11-03 생성 협동 시제품:** `Start-ProceduralCoop.cmd`로 추가 에셋을 적용한 `LV_ProceduralCoop` 세 방을 실행한다. 시드별 위치·역할·조합, 지속 발판 유지/실제 해제, 건너편 릴레이와 공동 탈출을 구현했다. [실행·생성 범위](../../Docs/ProceduralCoop/README.md), [검증·실패·남은 사람 시험](../../Docs/ProceduralCoop/VALIDATION.md). 별도 개발 브랜치의 결과이며 사람 음성 협동·학습 효과는 아직 검증하지 않았다.

**2026-10-30 통합 기준:** 최신 GitHub·Azure 팀원 작업과 두 개인 작업 트리를 통합하고 하네스 F1–F6를 수정했다. 제품의 로컬 Whisper 실행을 온라인 `gpt-live-transcribe` 확정 전사로 교체했다. [현재 구조·적용·검증·남은 범위](../../LiveDemo/docs/coordinator/MAIN_INTEGRATION_AND_TRANSCRIPTION_20261030.md). 아래 기록은 작성 시점의 이력이다.

**2026-10-30 통합 검토 주의:** 아래 10/29 예비실험 수치는 당시 하네스의 결과다. 후속 독립 검토에서 취소 경합·판정·실행 기록 결함 F1–F6가 확인되어 유효 성과로 재사용하지 않는다. 수정 후 재측정 결과를 별도로 기록한다.


**2026-10-29 세션 한정 목표 중심 탐색:** 별도 inquiry 모드에서 같은 로컬 행동 모델이 장애물·가설·실험을 선택하고 현재 세션의 결과를 재사용한다. 공유 소스 변경 없음. 단순 관계 개발 평가 8/8 대 기억 없는 4/8, 조건부 추론은 3/8로 미해결. [구조·실행·실패 포함 근거](../../LiveDemo/docs/coordinator/SESSION_INQUIRY_20261029.md).

**2026-10-29 로컬 모델 학습 준비:** v1 모델 프롬프트 오프라인 추출, localhost 결정 수집, 검수 승인·평가 분리·어댑터 재검증 기반 JSONL 빌더를 추가했다. 기존 25사례에서 회귀 입력 49개 추출, 학습 정답·새 모델 학습은 아직 0건이다. [사용법·검증·다음 단계](../../LiveDemo/training-prep/README.md).

**같은 날 데이터 수집 후속:** 새 합성 상황 64개에 실제 로컬 Qwen 4B 응답을 수집했다. 분기/행동 기준 33/64이며 질문 문장 정확도는 포함하지 않는다. 교사 행동 25개와 에이전트 작성 정답 39개를 구분해 train 32 / validation 16 / eval 16으로 준비했다. 사람 검수·실제 엔진 실행·이번 새 학습은 0건이다. Git 제외 Training에서 과거 10/13 학습 이력을 발견했으며 이번 준비와 구분한다. [후속 결과와 한계](../../LiveDemo/training-prep/README.md).
**2026-10-30 플레이어 위치 이동 예외:** 플레이어 위치만 Volume 밖에서도 이동 후보로 제공하고 실행 시점 위치로 한 번 접근하도록 수정했다. 퍼즐 관찰·경험 범위는 유지한다. C++ 빌드·실제 플레이는 사용자 확인 대기. [변경·적용·시험](../../Docs/PlayerLocationMovement_20261030.md).

**2026-10-30 Opus 자문 후 협동 음성·실행 수정:** 배경 음량/CPU 정책, 근거리 조작, 지시 뒤 상태 질문과 안내 중복을 보완했다. Node 354·인터페이스 31·native/PIE 22·실제 믹서 1·Gemma/Unreal 11·최종 Live 9 통과. Editor/Game 빌드 완료, 에디터·Node·음성 재시작 필요. [자문 비판·실패 포함 검증·사람 재시험](../../LiveDemo/docs/coordinator/COOPERATION_REVIEW_FIXES_20261030.md). 새 사람 시험과 하네스 F1–F6는 후속이다.

**2026-10-29 주간 하네스·재판단 예비실험:** 공통 실행·결과 기록과 사람 점검 양식을 추가했다. Node 311·v2 31·native/PIE 21 통과, 실제 Gemma·Unreal 36회 유효 측정. 조작 목표는 재판단 없음 9/15, 상황 기반 15/15이며 안전 거부는 별도다. 사람 시험은 사용자 요청으로 후일 진행. [실행·조건·한계](../../LiveDemo/docs/coordinator/WEEKLY_EXPERIMENT_HARNESS_20261029.md).

**2026-10-29 Water 혼합 시험 충돌 수정:** 시험 월드의 액터 초기화 누락으로 부력 관리자의 종료 정리가 생략되는 원인을 수정했다. Water 활성·동일 프로세스에서 네이티브/PIE 전체 **21/21을 두 회차 통과**, 정상 종료 확인. 실제 PIE 2개와 나머지 검사 19개다. [원인·재현·검증 범위](../../LiveDemo/docs/coordinator/WATER_TEST_LIFECYCLE_FIX_20261029.md). NullRHI 시험이며 렌더링·사람 장치 검증은 별도다.

**2026-10-29 PR #1 병합 후 검토:** main과 PR을 통합하고 새 키 GPT Live·Gemma·Unreal 연결을 검증했다. Fable 5.1의 140개 소스 검토를 실제 코드·시험과 대조해 취소·세션 종료·정보 범위·계약 경계를 수정했다. [변경·시험·적용 방법](../../LiveDemo/docs/coordinator/PR1_REVIEW_20261029.md), [Fable 지적별 판단](../../LiveDemo/docs/coordinator/FABLE_REVIEW_20261029.md). 기존 런타임 v1과 두 AI 구조를 유지한다. 아래 기록은 작성 시점별 이력이다.

**2026-10-23 행동 v2 인터페이스:** [공통 계약·담당자 자체 검사](../../LiveDemo/docs/coordinator/ACTION_CONTRACT.md). 스키마·검증 모듈·왕복 검사 CLI를 제공한다. 실제 적용은 각 담당자가 수행하며 기존 런타임은 v1이다.

**2026-10-23 행동 통일 계획:** fetch 후 `main / 62d227b` 기준으로 이동(목표 사물)·주변 상호작용·향후 특수행동의 공통 계약과 통신/전환 순서를 재검토했다. AI별 관찰·경험 검색, 사용 권한, 고정 시험 실행기와의 제어권 및 스테이지 완료 분리를 포함한다. [행동 인터페이스 통일 계획](../../LiveDemo/docs/coordinator/ACTION_UNIFICATION_PLAN_20261023.md)은 **구현 전 설계**이며 현재 v1 동작을 변경하지 않는다.

**2026-10-16 음성·행동 신뢰성 체계화:** 발화 대장·기록 재현·문제 ID·실제 호출 추적·상태 변경 시 명령 전 재판단을 추가했다. Node 248/248, 동일 24사례×3회 Gemma 72/72·Qwen 36/72, 최종 실제 Unreal 6/6. 이 PC는 검증된 Gemma 12B 설정을 선택했고 팀 기본 모델은 유지한다. 새 사람 마이크·Live 말끝·청취 품질은 후속이다. [관리·적용·실패 포함 근거](../../LiveDemo/docs/coordinator/VOICE_RELIABILITY.md). 아래는 작성 시점별 이력이다.

**2026-10-16 녹화 두 STT 대조:** 핵심 4구간은 로컬 두 모델이 일치했지만, Live 말끝 누락과 미제출 답변 교체로 버튼은 실행되지 않았다. 레버 실제 성공·재생 빈 큐 0. [분석·재현·수정 우선순위](../../LiveDemo/docs/coordinator/PUZZLE_LAB_HUMAN_VOICE_ANALYSIS_20261016.md). 제품 추가 수정은 후속.

**2026-10-16 00:54 사람 마이크 후속:** 레버는 실제 도착·조작 성공, 버튼은 재질문 뒤 대상 답변 누락으로 미실행했다. 사람 전체 해결은 미완료. [로그·남은 문제](../../../게임캡스톤디자인/진행기록/20261016_사람마이크레버버튼재시험/README.md). 제품 코드 변경 없음.

**2026-10-16 음성 이동 후속 수정:** 확인 답변 문맥과 명사형 이동 요청 누락을 수정했다. Node 234/234, 실제 Qwen 12/12, 실제 엔진 연속 요청 4/4·기존 회귀 6/6. 새 사람 마이크·ASR·발판 경로는 후속. [원인·중간 실패·적용 방법](../../LiveDemo/docs/coordinator/VOICE_MOVEMENT_FIX_20261016.md). Play 재시작으로 적용하며 임포트·C++ 빌드는 필요 없다.

**2026-10-15 음성 재생 속도 보정:** 사람 로그에서 PCM 공급이 소비보다 느려 버퍼가 소진됨을 확인했다. 수신 속도·잔량에 따라 배속을 제한적으로 보정하고 긴 수신 중단의 재충전을 추가했다. 재구성 빈 큐 231→0, 3분 연속 발화 256→0, 실제 무음 믹서의 30초 분량 연속 공급 고갈 0, 네이티브 5/5·빌드 통과. 음높이 변화 가능성과 새 사람 청취·외부 ASR 문제는 남는다. [원인·수정·검증 범위](../../LiveDemo/docs/coordinator/VOICE_CLOCK_FIX_20261015.md). 커밋·푸시 없음. 아래는 작성 시점별 이력이다.

**2026-10-15 21:29 사람 마이크 재시험 — 부분 동작:** 레버·버튼은 실제 이동·조작 완료, 발판은 문이 닫힌 상태에서 경로 없음으로 실패했다. 재생 빈 큐 콜백 13회·초기 관측 만료 1회, 자유 표현의 불필요한 질문·후속 발화 보류가 남았다. [실시간 재시험·시각 대조·근거](../../LiveDemo/docs/coordinator/PUZZLE_LAB_HUMAN_MIC_RETEST_20261015.md). 제품 추가 수정·커밋·푸시 없음. 아래 기록은 작성 시점 기준이다.

**2026-10-15 사람 음성 실패 후속 수정:** 위임 없는 자유 발화 복구, 잘린 말 재질문, 목표 상태 대조, 근거 없는 실행 발언 정정, 대화용 관측 축소·재생 대기 개선을 적용했다. Node **228/228**, Unreal native **4/4**, 실제 Qwen 전사 **6/6**·기존 맵 **7/7**, 실제 Live 합성 음성 **6/6** 통과. 사람 마이크 청취·외부 인식 누락은 후속이다. [수정·실패 회차·검증 근거](../../LiveDemo/docs/coordinator/PUZZLE_LAB_HUMAN_VOICE_FIX_20261015.md). 아래는 각 작성 시점의 기록이다.

**2026-10-15 20:13 사람 녹화 분석 — 실행 실패 확인:** 로컬 large-v3-turbo·WhisperX large-v3는 `레버 좀 닫아봐`에 일치했으나 Live는 `레버 좀 닫`으로 끝났고, 위임·Qwen 호출·엔진 명령이 모두 0건이었다. 말끝을 복원한 진단 재생도 복구되지 않았다. 초기 맵 채택 지연과 재생 대기도 확인했으며, 말 중간 끊김의 단일 원인은 미확정이다. [두 STT·시각 대조·재현·수정 제안](../../LiveDemo/docs/coordinator/PUZZLE_LAB_HUMAN_VOICE_ANALYSIS_20261015.md). 분석 결과이며 제품 수정은 아직 하지 않았다. 아래 합성 음성 성공은 해당 시험 조건의 결과다.

**2026-10-15 실제 Live 후속 완료:** 사용자 전송 승인 후 최종 발판 회차 **13/13**, 음성 대기·레버·버튼/비행동 대조군 **8/8** 통과. 실제 위임 없는 세 요청도 같은 Qwen admission→selection으로 한 번씩 복구했다. 발판 중복 후보·좌우 대상 연결·대화 이력 초과를 추가 수정했고 Node **221/221**, Unreal **5/5**, Editor 재빌드를 통과했다. [실패 포함 결과·범위](../../LiveDemo/docs/coordinator/PUZZLE_LAB_VOICE_RETEST_20261015.md). 사람 장치와 자유 발화 품질, 설명의 인과 추정은 후속이다. 최신 맵을 다시 열고 Unreal·Node·음성을 재시작한다. 커밋·푸시 없음.

**2026-10-12 음성 연속성 수정:** 맵 시간 문자열의 전사 혼입과 반복 전송, 강한 복구 지시, 재생 버퍼 고갈, 인사·위임 시각 경계를 수정했다. Node **199/199**, Chrome **21/21**, Unreal native **4/4**, Qwen 의도 **10/10**·실제 Unreal 경계 **6/6**, Editor/Game 빌드 통과. 최종 긴 Live 기록의 엔진 FIFO 빈 큐 **108→0회**. 실제 위임 누락 3건의 복구·문 통과와 기능 12개를 통과했지만 맵 설명의 추정 표현 1건은 미통과로 남긴다. 두 AI·버튼 없는 음성·기존 변경 유지, 커밋·푸시 없음. [원인·실패 포함 검증·학기 근거](../../LiveDemo/docs/coordinator/VOICE_CONTINUITY_FIX_20261012.md). 이 PC 빌드 완료, Unreal·Node 재시작과 새 음성 연결로 적용한다. 아래 기록은 각 작성 시점 기준이다.


**2026-10-12 맵 관측 만료·전송 순서 수정:** 이전 관측의 만료가 새 complete 뒤에 끼어드는 경합과 ACK 대기 중 갱신 누락을 수정했다. 사람 로그 시각 재현, Node **191/191**, Chrome **21/21**, 실제 Qwen 의도 **10/10**·Unreal 경계 **6/6**, 실제 Live·Qwen·Unreal 전체 경로를 재검증했다. `map-expiry-motion-04` **12/12 저장 로그 재판정**, 맵 ACK 99회·전체 전송 20회·무효화 0회. 두 AI·버튼 없는 음성·기존 변경 유지. [수정·실패 회차·검증 범위](../../LiveDemo/docs/coordinator/MAP_CONTEXT_EXPIRY_FIX_20261012.md). Node 재시작·새 음성 연결로 적용, 추가 C++ 빌드·커밋·푸시 없음. 아래 기록은 각 작성 시점의 결과다.

**2026-10-12 실제 Live 위임 누락 수정:** 말끝 뒤 위임을 거절하던 시각 검사와 위임 없는 실행 약속·무응답의 복구를 수정했다. 최종 Node **181/181**, Chrome **21/21**, 실제 Qwen 의도 경계 **10/10**, 실제 Live·Qwen·Unreal 정상 위임 **9/9**·자연 발생 누락 복구 **8/8** 통과. 두 AI·확정 버튼 없는 음성·기존 변경을 유지한다. 합성 음성·시험용 플레이어 입력이며 사람 장치는 후속이다. 커밋·푸시 없음. [수정·검증·학기 근거](../../LiveDemo/docs/coordinator/LIVE_DELEGATION_FIX_20261012.md). 아래 기록은 각 작성 시점의 결과다.

**2026-10-11 후속 재검토 5건 수정:** P1부터 보류 교체·분할 정정·전사 대기 만료·답변 판정·종결 결과 보존을 수정했다. 동일 재현과 Node **166/166**, Chrome **21/21**, 실제 Qwen/Unreal 경계 **6/6** 통과. 두 AI·확정 버튼 없는 음성·기존 변경을 유지했다. 이번 새 Live API·사람 장치 시험은 없으며 앞선 위임 누락은 후속이다. [수정·검증·학기 근거](../../LiveDemo/docs/coordinator/REAUDIT_FIXES_20261011.md). 커밋·푸시 없음.

**2026-10-11 검토 지적 7건 수정:** 새 요청 판단 전 선취소, 늦은 전사와 취소 경계, 과거 질문 재사용, 맵 무효화 전송, 음성 종료, 답변 판정을 보완했다. 확정 버튼 없는 음성 실행·두 AI·기존 변경을 유지한다. Node 156개·실제 Qwen/Unreal 경계 6개·Chrome 9개 통과. 실제 Live 전체 시험은 마지막 2회 위임 누락으로 실패했다. 성공 회차와 구분한 [수정·검증 기록](../../LiveDemo/docs/coordinator/REVIEW_FIXES_20261011.md)을 따른다. 로컬 미커밋 상태이며 아래 독립 검토는 수정 전 기록이다.

**2026-10-11 독립 검토:** 현재 Node 140개 재통과와 기존 Live 성공 근거를 확인했지만, 부정 지시의 선취소·늦은 전사·취소 뒤 재실행 등 제품 결함 6건과 시험 판정 결함 1건을 재현했다. 자유로운 사람 시연 전 수정이 필요하다. 제품 코드는 이번 검토에서 변경하지 않았다. [우선순위·재현·검증 범위](../../LiveDemo/docs/coordinator/INDEPENDENT_REVIEW_20261011.md).

**2026-10-11 음성 자동 행동:** 요청 확정 버튼을 제거했다. 음성 지시가 행동 AI와 엔진에 자동 전달되고 “멈춰”로 취소한다. Node 140개·실제 Live/Qwen/Unreal 8개·맵 질문 회귀 8개·Chrome 7개·PIE 패널 1개·Editor/Game 빌드 통과. Node 재시작·새 음성 연결이 필요하며 다른 PC는 우리 플러그인도 재빌드한다. [변경·사용법·검증 범위](../../LiveDemo/docs/coordinator/AUTO_VOICE_ACTIONS_20261011.md).

**2026-10-11 대화 AI 맵 정보 수정:** 음성 연결 직후 공개된 발판·문·위치 정보를 전달하고 대화 중 상태를 갱신한다. Node 130개·실제 Live/Unreal 8개 통과. Node 서버 재시작과 음성 재연결로 적용하며 이번 변경의 추가 C++ 재빌드는 필요 없다. [원인·적용·검증](../../LiveDemo/docs/coordinator/MAP_CONTEXT_FIX_20261011.md).

사람과 AI 동료가 음성으로 협력하는 퍼즐 게임의 Unreal 구현 저장소. 초기 재질 변화 주제의 기본 프로젝트에서 이어서 개발한다.

**2026-10-21 이전 방의 조작 경험 검색:** 조작 전 상태·이후 관찰 변화를 최근 사건과 별도로 64개 보관하고, 현재 색상·종류와 관련된 최대 3개 경험을 행동 AI에 다시 전달한다. Volume 필수 관찰 객체 점검과 플레이어 전용 레버의 AI 조작 후보 차단도 추가했다. [빌드 후 문 BP·Volume 설정·기억 확인·시험](../../Docs/AgentVolumeMemory_20261016.md). Node 139개 통과, 이번 C++ 빌드·네이티브 시험·실제 모델 플레이는 사용자 진행 대기다. 규칙 확정·모델 가중치 학습 결과가 아니다.

**2026-10-16 첫 방부터 갈색 레버 스테이지까지 순서 고정 시험:** 사용자 선택에 따라 `PuzzleStageTestRunner`를 추가했다. 첫 노란 레버 → 첫 문 통과·두 번째 Volume 실제 진입 → 갈색 AI/플레이어/AI → 마지막 노란 레버 → 양쪽 출구 도착 순서다. 플레이어는 E로 조작한다. [실행기 BP 배치·참조 7개·출구 Box·Play 확인](../../Docs/ScriptedStageTest_20261016.md). C++ 빌드·시험·실제 클리어 확인은 사용자 진행 대기이며 행동 AI 추론 성과가 아니다.

**2026-10-16 갈색 레버 길 생성:** 기존 Device/Condition에 연결하는 `PuzzleBridgePlatform`을 추가했다. 레버 활성 시 다리 표시·물리 충돌을 켜고 내비게이션 갱신을 요청한다. 기본은 생성 후 유지이며 레버 상태를 따르는 설정도 가능하다. [빌드 후 BP 생성·레버 연결·NavMesh·시험 순서](../../Docs/BrownLeverBridge_20261016.md). 이번 C++ 빌드·네이티브 시험·실플레이는 사용자 진행 대기다.

**2026-10-16 AI별 공간 관찰·경험 기억:** AI가 실제로 들어간 Volume만 현재 정보로 공개하고, 퇴장 후 마지막 관찰과 직접 본 경험을 유지하도록 컴포넌트·Puzzle Lab 브리지·조정기를 연결했다. [빌드 후 BP 설정·T 키 탐색 교체·기억 수명·검증](../../Docs/AgentVolumeMemory_20261016.md). Node 135개 통과. 사용자 요청으로 이번 C++ 빌드와 Unreal 시험은 미실행이다.

**2026-10-16 레벨 데이터 추출 보완:** 레버 색상·조작 주체 태그, 크기·충돌·컴포넌트 변화, 경로 확인 지점, 행동 결과·스테이지 통지와 기록 재생 검사기를 추가했다. [레벨에 넣을 정보·BP 연결·검증 방법](../../Docs/LevelObservationSetup.md), [Unreal에서 따라 할 BP 연결 순서](../../Docs/LevelObservationBlueprintSteps.md). Python 검사기 13개 통과. 브리지 함수 이름 충돌 수정 후 사용자 빌드 성공 보고. 네이티브 시험·실플레이 검증과 AI 입력 전달은 후속이다.

**2026-10-14 통제 실험 실행기:** 1~2개 입력의 무행동/개별/조합 조건을 초기화 후 반복하고, 단일 원인·AND·OR 등 제한된 Boolean 규칙 후보와 근거를 실행별 JSON으로 기록하는 `CausalExperimentRunner`를 추가했다. 대상 관계를 입력받지 않는다. 실제 BP의 초기화·행동 어댑터와 구역 구성은 사용자 연결이 필요하다. [BP 연결·JSON 계약·검증 범위](../../Docs/CausalJsonDiscovery.md)를 참고한다.

**2026-10-09 JSON 관찰 v2:** 카메라·Controller 잡음을 제외하고 변화 임계값, 행동 전 전체 관찰 상태, 조건별 재현율과 실험 ID, 무행동 대조 기록을 추가했다. 기존 BP BeginIntervention 핀은 유지한다. 새 JSON의 재현율은 인과 확률이 아니며 모든 관계는 candidate다. [v2 사용법·검증 범위](../../Docs/CausalJsonDiscovery.md)를 참고한다.

**2026-10-08 개입 기반 JSON 추출 MVP:** 기존 초기 장면 JSON은 유지하고, 퍼즐 상호작용 전후의 Actor·Component·Blueprint 상태 차이를 `Saved/AI/InterventionLog.json`과 `Saved/AI/CausalGraph.json`으로 분리 저장하는 C++ Subsystem을 추가했다. Blueprint는 소스 Actor와 행동 시작만 전달하며 대상 Actor나 관계는 지정하지 않는다. 연결 노드, JSON 계약, 검증 범위는 [개입 기반 퍼즐 관계 JSON 추출](../../Docs/CausalJsonDiscovery.md)을 따른다.

**최신 — 2026-10-08 음성 요청 수정·I 키 패널·진단 로그:** 긴 대화 뒤 요청이 거절되던 전사 보관 오류를 고쳤다. `LV_Kyungmin`에서 일반 실행 후 **Play → I**로 조정기 패널을 열고 숨길 수 있으며 음성/게임 행동은 유지한다. 진단 로그는 `Saved/GameplayDiagnostics`에 저장한다. **받은 뒤 C++ 재빌드와 PC별 `.env` 설정이 필요하다.** [팀원 PC 설정·실행 방법](../../LiveDemo/NATIVE.md), [패널 검증과 남은 문제](../../LiveDemo/docs/coordinator/PANEL_SHORTCUT_20261008.md), [전사 수정](../../LiveDemo/docs/coordinator/VOICE_TRANSCRIPT_RETENTION_FIX_20261008.md). 검증: Node 117개, 네이티브 4개, 실제 엔진/시험용 판단 회귀 10개, Editor/Game 빌드 통과. 별도 앞선 실제 Live·Qwen·Unreal 자동 시험 9개 및 20:58 사용자 로그에서 실행 완료를 확인했다.

**최신 — 2026-10-08 Opus 5.5 최대 추론 검토 후 수정:** 통신 종료 판정·질문 길이·진행 알림·취소 확인/재요청·음성 재연결을 우리 코드에서 보완했다. Node 107개, 실제 Qwen+Unreal 24개, 브라우저 12개, 네이티브 자동화 3개, Editor/Game 빌드 통과. 팀원 원본 코드·맵은 추가 변경하지 않았다. 앞선 시점 정보·문자 경계 수정도 포함하며 [비판적 판정·변경·검증](../../LiveDemo/docs/coordinator/OPUS55_REVIEW_20261008.md)을 참고한다. Node/브라우저와 우리 Unreal 플러그인을 함께 갱신하고 재빌드한다. 아래는 앞선 단계의 결과다.

**2026-10-08 재검토 후 두 문제 수정(앞선 단계):** 플레이어 시점·거리 변화로 정상 지시가 거부되는 문제와 안내 이모지 절단을 우리 연결부에서 수정했다. Node 96개·실제 Qwen+Unreal 24개·Editor/Game 빌드 통과, 팀원 원본 코드·맵 추가 변경 없음. 당시 로컬 미커밋 수정으로 검증했으며 [판단·변경·검증](../../LiveDemo/docs/coordinator/VIEW_CONTEXT_FIXES_20261008.md)을 참고한다.

**최신 — 2026-10-08 키 갱신 후 실제 음성 재시험:** GPT Live·Qwen·Unreal 자동 음성 왕복 8개 항목, Node 92개 통과. 발판 유지·대화·취소·재지시·문 통과·완료 안내·정상 종료를 확인했다. 전사 경계와 모델의 예시 ID 반환 문제는 우리 연결부에서 수정했다. 팀원 C++·맵 변경 없음. 합성 음성과 자동 플레이어 입력을 사용했으며 사람 마이크·청취는 후속이다. [결과·수정·재실행](../../LiveDemo/docs/coordinator/LIVE_GAMEPLAY_TEST.md). 아래는 앞선 단계의 기록이다.

**2026-10-08 검토 후 수정(앞선 단계):** 우리 조정기·음성 연결부에서 음성 종료 후 텍스트 입력, 게임 재접속, 대화 뒤 취소, 늦게 도착한 전사와 정지 확인 처리를 보완했다. 이번 후속 수정에서 팀원 C++·맵·Blueprint는 변경하지 않았다. Node 89개·실제 Qwen+Unreal 19개·브라우저 5개 통과. 실제 GPT Live 음성 왕복은 인증 HTTP 401 이후 재시험이 남아 있다. [수정 내역·팀원별 전달 요약·검증 범위](../../LiveDemo/docs/coordinator/REVIEW_FIXES_20261008.md)를 참고한다.

**2026-10-08 준영 연결:** main의 준영 작업을 우리 조정기에 연결했다. Tab·숫자 1·웹 입력이 실제 Qwen 행동 판단과 준영 NPC 실행기를 사용한다. [모델 설정·실행 방법·함수별 수정 기록](../../LiveDemo/docs/coordinator/SJY_INTEGRATION.md)을 참고한다. 이 연결은 main `0b0746d`에 반영됐으며 위 검토 후 수정의 기준이다.

학기 전체의 현재 기준·결정·연구 자료·과제는 [프로젝트 지식 관리](../../../게임캡스톤디자인/지식관리/README.md)에서 찾는다. 기획·발표·진행 기록은 기존 문서 폴더에, 실행 방법·계약·코드는 이 저장소에 유지한다.

**2026-09-30:** 요청·양쪽 발화·최신 관측을 행동 AI 입력으로 조립하는 조정기, 공통 계약, 모의 왕복 검증, 팀원 모듈용 어댑터를 추가했다. [실행·구조 안내](../../LiveDemo/docs/coordinator/README.md), [팀원 연결 위치](../../LiveDemo/docs/coordinator/INTEGRATION.md), [검증 결과](../../LiveDemo/docs/coordinator/TEST_RESULTS.md)를 참고한다. 실제 팀원 퍼즐·행동 모델은 아직 연결되지 않았다.

**2026-10-08 후속:** 경민의 `LV_Kyungmin`에 초기 JSON·현재 관측·이동/발판 유지/취소·출구 완료를 연결했다. [경민 기존 코드 수정 내역과 실행 방법](../../LiveDemo/docs/coordinator/KYUNGMIN_CONNECTION.md)을 참고한다. 에디터/게임 빌드, Node 70개, 실제 엔진 시나리오 12개가 통과했다. 판단은 시험용 선택기로 검증했으며 실제 행동 모델/API·음성 전체 통합은 남아 있다.

**2026-10-08 SJY 병합:** 준영의 `40a3302` 작업을 최신 경민 맵에 합쳤다. 이전 SJY 병합에서 손상된 맵·AI 캐릭터를 복구하고 Tab 자연어 입력, 발판 3개, 숫자 1 이동, 실제 출구 완료를 연결했다. [충돌 처리·수정 내역·검증](../../Docs/SJY_MAIN_MERGE_20261008.md), [자연어 명령 사용법](../../Docs/NaturalLanguageCommands.md)을 참고한다. 조정기와 준영의 모델/실행 경로를 하나로 묶는 작업은 후속 범위다.

## 개발 환경

- 엔진 계열: **Unreal Engine 5.8**. 기존 검증은 5.8.2, 2026-09-30 설치 엔진과 이번 빌드는 **5.8.3** (EngineAssociation: `5.8`). 팀의 통일 버전은 별도 확인한다.
- 프로젝트: Games / Blank 기반 C++, Windows 데스크톱
- 그래픽: DirectX 12, Shader Model 6, Lumen, Virtual Shadow Maps
- 시작 레벨: `Content/Maps/L_Main.umap` — 엔진의 기본 낮 장면에서 생성
- `Content/Materials`, `Content/Blueprints`, `Content/Profiles`: 앞으로 추가할 캡스톤 에셋 폴더

`CapstoneDesign.uproject`를 열면 된다. C++ 작업은 생성된 `CapstoneDesign.sln` 또는 `CapstoneDesign.slnx`를 열어 진행한다. 솔루션과 빌드 파일은 각 PC에서 다시 생성하며 Git에 올리지 않는다.

재질 변화 기능이나 조사 중인 외부 재질 플러그인은 아직 포함하지 않았다.

## GPT-Live 한국어 음성 출력 데모

로컬 웹페이지 → GPT-Live/Responses → Node WebSocket → Unreal 화면·로그 출력 데모를 추가했다. 테스트 레벨은 `Content/LiveDemo/L_GPTLiveDemo.umap`, 연동 모듈은 `Plugins/GPTLiveBridge`다. 기존 시작 레벨은 그대로 유지한다.

**현재는 웹페이지를 열지 않고 Unreal 게임 안에서 키 입력·음성 연결·마이크·AI 음성 재생·자막·수동 출력을 사용할 수 있다.** [네이티브 실행 안내](../../LiveDemo/NATIVE.md)를 참고한다. Node 중계 서버는 필요한 경우 엔진에서 숨김 실행한다. [이번 실제/모의 검증 결과](../../LiveDemo/NATIVE_TEST_RESULTS.md)도 별도로 기록했다.

실행·PIE 배치·API 키 설정은 [데모 README](../../LiveDemo/README.md), 검증 범위는 [테스트 결과](../../LiveDemo/TEST_RESULTS.md), 발표 순서는 [1분 시연](../../LiveDemo/DEMO.md)을 참고한다. 기존 출력 데모는 [9/22 네이티브 검증 기록](../../LiveDemo/NATIVE_TEST_RESULTS.md)에 사람 마이크·실제 API·실행 결과와 사용자 청취 확인이 있다. 9/30 새 게임 모드의 실제 퍼즐·행동 모델·음성 종단 통합은 아직 미검증이며, 두 검증 범위를 구분한다.

## GitHub 저장소와 대용량 파일

저장소는 Git으로 관리하며 Unreal 바이너리 에셋은 **Git LFS**로 저장한다. `.gitattributes`에 `.uasset`, `.umap`과 주요 모델·텍스처·오디오 확장자 규칙이 있다. 자동 분류는 파일 크기가 아니라 이 규칙을 기준으로 한다. 목록에 없는 확장자의 대용량 파일은 처음 커밋하기 전에 LFS 추적 규칙을 추가한다.

GitHub: [205sla/CapstoneDesign](https://github.com/205sla/CapstoneDesign) — 비공개 저장소, 기본 브랜치 `main`.

로컬 `origin`은 GitHub, `azure`는 [Azure Repos의 CapstoneDesign](https://dev.azure.com/lyh2315-capstone/CapstoneDesign/_git/CapstoneDesign)에 연결되어 있다. **대용량 파일은 Azure Git LFS에 저장**하며, `.lfsconfig`가 이 위치를 지정한다. GitHub에서 clone해도 Unreal 에셋은 Azure에서 받는다. 최초 프로젝트의 LFS 파일은 시작 레벨 한 개(47,083바이트)다.

파일은 프로젝트 폴더에서 Git 명령이나 Git LFS를 지원하는 클라이언트로 업로드한다. 웹 화면에 파일을 끌어다 놓는 방식으로는 LFS가 적용되지 않는다.

```powershell
git pull --ff-only
git add .
git lfs status
git commit -m "Describe the change"
git push origin main
```

**평소에는 GitHub에 push하면 된다.** `git push origin main` 한 번으로 소스·설정·에셋 참조는 GitHub에, LFS 에셋의 실제 파일은 Azure에 자동으로 업로드된다. pull과 clone에서도 LFS 파일은 Azure에서 자동으로 받는다. 에셋 전송을 위해 별도의 Azure push나 원격 저장소 추가는 필요 없다.

현재 PC의 `azure` 원격은 Git 기록도 Azure에 복사해 둘 때 쓰는 선택 사항이다. `git push azure main`으로 기록을 복사할 수 있지만, 두 저장소의 Git 기록은 자동 동기화되지 않으며 평소 작업의 기준은 GitHub다.

팀원이 처음 받을 때는 **GitHub와 Azure의 초대를 모두 수락**한 뒤 아래 명령으로 내려받는다. Git과 Git LFS가 설치되어 있어야 하며, Azure 인증에는 초대를 수락한 Microsoft 계정을 사용한다. GitHub 로그인만으로는 Azure 에셋을 받을 수 없다.

```powershell
git lfs install
git clone https://github.com/205sla/CapstoneDesign.git
cd CapstoneDesign
git lfs install --local
git lfs pull
```

이후 `.uproject`를 우클릭해 Visual Studio 프로젝트 파일을 생성하고 에디터를 연다. 기존 팀 안내는 UE 5.8.2이며 현재 로컬 설치는 5.8.3이다. 팀원과 통일 버전을 확인한다.

`Binaries`, `Intermediate`, `Saved`, `DerivedDataCache`는 플러그인 내부를 포함해 `.gitignore`로 제외한다. IDE 캐시·자동 생성 프로젝트 파일·디버그 산출물·로컬 인증 파일도 제외한다. 패키징 결과는 `BuildOutput`, `Packaged`, `StagedBuilds` 중 한 폴더에 저장한다.

`Config`, `Content`, `Source`, `.uproject`, `.uplugin`과 플러그인 소스·리소스는 함께 관리한다. `Build`의 플랫폼 설정·아이콘, `SourceArt`의 원본 파일도 보존하며, `.obj` 모델과 `*_BuiltData.uasset`은 Git LFS로 관리한다. 소스 없이 바이너리만 제공되는 플러그인을 추가할 때는 해당 플러그인의 `Binaries`를 보관하도록 별도 예외가 필요하다. 동일한 `.uasset`이나 `.umap`을 두 사람이 동시에 수정하지 않도록 작업을 나눈다.

## Azure 연결과 무료 사용 범위

Azure DevOps 조직 `lyh2315-capstone`과 비공개 프로젝트 `CapstoneDesign`을 일반 무료 체험 구독으로 생성했다. 조직의 지역은 Asia Pacific / Southeast Asia, 시간대는 서울이다. Git과 LFS 모두 HTTPS로 접속한다.

팀원은 Basic 접근 수준과 프로젝트 Contributors 권한을 사용한다. 처음 5명의 Basic 사용자는 무료다. 유료 Pipelines 작업은 0개, 사용량 기반 GitHub-hosted agents는 꺼짐, Artifacts는 무료 2GiB 한도로 설정되어 있다. **Artifacts의 용량 한도는 Git LFS와 별개**다.

무료 체험 구독의 지출 보호를 유지한다. 종량제 전환, 유료 추가 기능 구매, 5명을 넘는 Basic 사용자 추가는 별도로 검토한다. GitHub의 기존 LFS 파일은 삭제하지 않았으며 이후 대용량 업로드 위치만 Azure로 전환했다.

**2026-10-14 12:51 후속 확인:** GitHub 원격 `main`의 `.lfsconfig`와 Azure Portal의 조직 리소스, DevOps 조직 소유자를 대조했다. 무료 체험은 **10월 16일 만료**, 현재 비용 `0.00`, 남은 크레딧 `US$200`이며 구독 리소스는 `lyh2315-capstone` 조직 1개뿐이다. DevOps Billing에는 **메일과 같은 Azure 구독이 연결**되어 있고 유료 병렬 작업은 각각 0개다. 첫 조회의 ‘청구 미설정’ 판단은 정정했다. 사용자 4명 전원 Basic, Microsoft-hosted 파이프라인 사용량 0/1,800분, GitHub-hosted 에이전트 사용량 과금 Off, Artifacts 사용량 1GiB 미만·무료 2GiB 한도를 확인했다.

GitHub `main`의 LFS 파일은 1,014개·503,300,018바이트(503.3MB)다. GitHub·Azure 원격 브랜치 7개의 도달 가능한 이력을 포함하면 중복 제외 1,136개·685,135,169바이트(685.1MB)다. 이는 Git LFS 포인터에 기록된 크기 합계이며 Azure 서버 전체 저장량이나 전송량의 직접 측정값은 아니다. Artifacts의 무료 2GiB 한도와도 별개다.

현재 저장소·Git LFS 사용을 유지하기 위한 종량제 전환은 필요하지 않다는 판단이다. Azure 구독의 체험 만료와 DevOps 무료 등급을 구분한다. 실제 만료 후 LFS 다운로드는 아직 검증하지 않았다. [확인 근거와 공식 정책](../../../게임캡스톤디자인/진행기록/20261014_Azure체험종료확인/README.md)을 참고한다.

## Azure 검증 — 2026-09-16

- 기존 Git 기록과 시작 레벨을 비공개 Azure 저장소에 업로드했다.
- Azure 저장소를 새 폴더에 clone하여 시작 레벨의 SHA-256이 원본과 일치하고 `git lfs fsck`가 통과하는 것을 확인했다.
- GitHub도 새 폴더에 clone해 Azure LFS에서 레벨을 내려받는 경로를 검증했다. 원본과 SHA-256이 일치하고 `git lfs fsck`가 통과했다.

## 확인 결과 — 2026-09-14

- UE 5.8.2의 `CapstoneDesignEditor / Win64 / Development` 빌드 성공
- `CapstoneDesign / Win64 / Development` 게임 타깃 빌드 성공 (패키징은 별도)
- 기본 레벨 생성·저장 성공: Unreal commandlet 오류 0개, 경고 0개
- Visual Studio 솔루션 생성 성공
- `.uasset`·`.umap`의 LFS 규칙과 생성 파일 제외 규칙 확인
- 첫 커밋 생성 및 `git lfs fsck` 통과
- 비공개 GitHub에 첫 업로드 완료. 별도 폴더에 clone한 레벨의 SHA-256이 원본과 일치하며 LFS 무결성 검사 통과

## 공식 자료

- [Unreal 디렉터리 구조](https://dev.epicgames.com/documentation/en-us/unreal-engine/unreal-engine-directory-structure)
- [GitHub의 UnrealEngine gitignore 템플릿](https://github.com/github/gitignore/blob/main/UnrealEngine.gitignore) — 프로젝트 원본 파일을 보존하도록 조정해 적용
- [UE 5.8.2 배포 공지](https://forums.unrealengine.com/t/5-8-2-hotfix-released/2746335)
- [Azure Repos 대용량 파일 관리](https://learn.microsoft.com/en-us/azure/devops/repos/git/manage-large-files?view=azure-devops)
- [Azure Repos 크기 제한](https://learn.microsoft.com/en-us/azure/devops/repos/git/limits?view=azure-devops)
- [Azure DevOps 조직 생성 요건](https://learn.microsoft.com/en-us/azure/devops/organizations/accounts/create-organization?view=azure-devops)
- [Azure DevOps 무료 범위와 청구 FAQ](https://learn.microsoft.com/en-us/azure/devops/organizations/billing/billing-faq?view=azure-devops)

Azure DevOps Services는 Git LFS를 무료로 제공한다. 일반 Git push의 5GB 제한에는 LFS 객체가 포함되지 않지만 전송 시간과 서비스 제한은 적용된다.
