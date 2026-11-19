# 최신 main을 LYH에 반영 — 2026-11-12

**23:35 사람 시험 후속:** 사용자가 바꿔 연 Test1016에서 음성 지시는 인식됐으나 후속 발화에 따른 판단 취소·계획 폐기로 AI 명령0, 미처리 요청64초와 근거 없는 완료 발언을 확인했다. 해당 조정기 코드는 main 병합 전과 동일하다. 오프라인 재현5/5는 현상 확인이며 수정 완료가 아니다. [원인·원시 근거·수정 경계](../LiveDemo/docs/coordinator/HUMAN_ACTION_REVIEW_20261112_2335.md).

사용자 요청으로 `LYH-CoopAgent`의 `ee587e9`에 GitHub `main` 변경을 병합했다. 작업 중 새 main 커밋도 받으라는 요청에 따라 `ad71aed`를 병합한 뒤 `0c3be2c`까지 추가 반영했다. 병합 커밋은 각각 `af590d1`, `aab4cf7`이다. 이번 작업은 로컬 반영이며 원격 푸시는 하지 않았다.

## 반영 범위

- 자동 관측을 동료가 들어간 구역의 Kind 태그 객체·사람/AI Pawn으로 제한하고, 관측 스냅샷·메모리 전달·진단 파일 저장 주기를 최적화한 main 변경.
- 고정된 플레이어 위치 공유 볼륨, 파랑 레버 위치 교환 함수, 초록 발판 왕복 동작, 탐색 후보의 platform/hazard 종류.
- `LV_Test1016`와 레버/Rainbow BP 등 LFS 자산 11개. 추가 main `0c3be2c`는 Test1016 맵만 바꾼다.
- README 충돌은 양쪽 기록을 모두 보존했다. `PuzzleLabAIBridge`는 LYH의 TV 헤드·공간 주체 정보를 유지한 상태로 main의 위치 공유 조건이 자동 병합됐다.

사용자가 취소한 **동적 관측 볼륨 이동·크기 조정**은 구현하지 않았다. main의 플레이어 위치 공유 볼륨은 고정 설정이며 다른 기능이다.

기존 미커밋 `LV_Test1016_Observation.umap`, 관측 복사 안내, 레버 라벨 안내·도구, Computer Use 검토 문서 총5개는 사본·SHA-256을 확인해 보존했다. 최신 원본 Test1016의 변경을 별도 관측 복사 맵에 덮어쓰지 않았다. SJY 트랙 전체를 병합하지 않았다.

## 검증

| 범위 | 결과 |
|---|---|
| Unreal 5.8 Editor Development | 최초 병합 빌드·시험 환경 수정 후 빌드 모두 성공 |
| Node 전체 | 637/637, 실패·취소·생략0 |
| 인터페이스 | 31/31, 전체 Node 수와 중복되므로 합산하지 않음 |
| Unreal 자동화 | 최종17개 중16개 성공(경고 동반4개 포함), 구형 I키 패널1개 실패 |
| 기존 작업 | 미커밋5개 해시 보존, main 변경 대상 밖 제품189개 해시 보존 |
| LFS | main 자산11개 크기·SHA-256 확인, 최신 Test1016은 추가 병합 뒤 다시 확인 |

최초 엔진 시험은13/17이었다. 제품의 판단 조건·관측 정책·시험 기대값을 완화하지 않고 시험 환경3건을 고쳤다.

1. `ObservationScheduling`: 새 타이머는 첫 월드 tick 종료 후 활성화되므로 짧은 준비 tick 뒤 느린 프레임의 호출 횟수를 측정한다. 명시적 샘플2회와 느린 프레임1회 기대값을 유지한다.
2. `VolumeOnly`: 바닥 없는 시험 월드의 캐릭터 이동 중지는 초기화 뒤에 설정한다. 초기화가 기본 이동 모드를 복원하므로 이전 설정만으로는 관측자가 낙하해 구역을 벗어났다. 캐릭터 위치 유지도 검사한다.
3. `OverlappingInitialGraph`: 동일 subsystem에 BeginPlay를 두 번 호출하던 검사를 별도 월드 두 개로 분리한다. legacy 초기 그래프와 자동 구역의 전체 맵 내보내기 차단을 각각 검사한다.

처음에는 `-GPTLiveNoVoice` 때문에 패널 시험이 시작 조건에서 실패했다. 해당 옵션을 제거한 재검사에서는 **실제 호환 문제**가 남았다. main은 자동 구역이 있으면 `InitialLevelStateExporterSubsystem`의 전체 맵 내보내기를 막지만, 구형 `UCoordinatorPuzzleComponent`는 이 초기 그래프로 동료 Controller를 찾는다. `LV_Kyungmin` I키 패널은 떠도 동료 명령 interceptor가 연결되지 않았다. 이 실패를 숨기거나 자동 구역의 전체 맵 정보 공개를 되살리지 않았다. 구형 연결부의 관측 방식 전환은 후속 작업이다.

현재 LYH에서 사용하는 `LV_ProceduralCoop` 공간 관측과 TV 헤드 수명, 플레이어 위치 공유, 관측/기억 및 Rainbow 네이티브 검사는 통과했다. 이 결과는 실제 AI 모델·사람 음성·최신 Test1016 전체 기믹 플레이·FPS 개선 검증이 아니다. 새 맵의 BP 연결과 기존 음성 품질 문제는 별도 확인이 필요하다.

## 근거와 적용

원본은 `Saved/MainMerge_20261112/`의 `before.json`, `merge-verification.json`, `build-*.log`, `node-all.log`, `interface.log`, `native/index.json`(최초 실패 포함), `native-final/index.json`, `fixture-fixes.diff`에 있다. 학기 기록 `진행기록/20261112_main최신LYH반영/`에 선별 보존한다. 코드·맵 병합과 로컬 검증을 원격 게시·사람 플레이 성공으로 표현하지 않는다.

이 PC의 에디터 바이너리는 새 C++로 빌드했다. 이미 실행 중인 다른 에디터가 있으면 저장 후 다시 열어야 한다. 다른 PC에서 이 병합을 받은 경우 Git LFS 자산을 받고 Unreal을 재빌드한다. [최신 맵 기믹 안내](ProjectStatus_20261112.md), [고정 위치 공유 볼륨 설정](PlayerLocationSharingVolume.md), [LYH 상태·공간 전달](../LiveDemo/docs/coordinator/CONTEXT_CHANNELS_20261112.md)을 함께 확인한다.
