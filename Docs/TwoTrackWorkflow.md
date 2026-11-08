# 두 AI 개발 트랙 운영

2026-11-08 사용자 요청으로 기존 개발본과 준영의 가이드라인 적용 버전을 병행한다. 두 트랙은 시스템 구현의 비교 조건이며, 각 구현의 대화 AI + 행동 AI 구조와 담당은 별도 설계 결정 없이 바꾸지 않는다.

## 브랜치와 병합 대상

| 브랜치 | 용도 | 변경을 받는 곳 |
|---|---|---|
| `main` | 팀 공통 기준: 맵·에셋·공통 계약·연결부 | 공통 수정 PR |
| `SJY-RuleBase` | 준영의 가이드라인/규칙 기반 실행 경로 트랙 | 이 방식의 개선 PR, 검토한 `main` 변경 |
| `LYH-CoopAgent` | 영호의 대화 맥락·역할·협동 실행 개선 트랙 | 이 방식의 개선 PR, 검토한 `main` 변경 |
| `kyungmin` | 게임·맵 작업 | 공통 변경을 PR로 `main`에 전달 |

`CoopAgent`는 협동 에이전트를 뜻한다. 이름만으로 두 방식의 성능 우열을 나타내지 않는다. `main`은 비교에 쓰는 공통 기반이며 모든 사람 플레이 문제가 해결됐다는 뜻이 아니다.

- `main`의 공통 수정은 양쪽 트랙에서 받아 확인한다. 트랙 전체를 서로 병합하거나 비교 도중 한 트랙 전체를 `main`에 넣지 않는다.
- 공통 수정은 최신 `main`에서 짧은 작업 브랜치(예: `codex/fix-shared-connection`)를 만들어 PR로 반영한다. 한 트랙에서 먼저 고친 문제는 그 방식에 종속된 변경을 분리하고 계약·회귀를 확인한다.
- PR의 base는 기능 개선이면 해당 트랙, 공통 변경이면 `main`이다. 트랙 PR을 자동으로 `main`에 보내지 않는다.
- 공유 브랜치는 이력을 재작성하지 않는다. 강제 푸시·임의 삭제 대신 새 커밋으로 수정한다.
- 같은 `.umap`/`.uasset`은 한 사람이 맡아 저장한다. 다른 트랙에 필요한 공통 에셋은 `main`을 통해 전달한다.
- 최종 채택/통합은 비교 후 별도로 결정한다. 차이가 프롬프트·설정으로만 좁혀지면 공통 코드의 선택 모드로 전환할 수 있다.

2026-11-08 GitHub의 `main` 보호 규칙을 적용했다. 관리자에게도 PR 경유를 요구하며 강제 푸시와 삭제를 막는다. 승인 리뷰의 필수 인원은 0명이고 필수 CI 상태 검사는 아직 설정하지 않았다. PR 사용과 사람 리뷰/시험 완료를 같은 의미로 표시하지 않는다.

## 이번 정리의 기준

- 기존 영호 개발본: `codex/procedural-coop-20261103`, `872dd51176ac5a9b19d339bfac32e1ca065b3542`.
- 반영한 공통 기준: `main`의 `593efea2c36415ff9688f8469c7f284a6dcd6ba8`. 경민의 `2041bd8` 에셋/맵 저장과 병합 커밋을 포함하며 C++·LiveDemo 제품 소스 변경은 없다.
- 확인한 준영 트랙: `SJY-RuleBase`의 `ecbe1530d9ba9181c133421da40ad2c6d9922b99`. 위 공통 기준에서 1커밋 앞선다. 그 변경은 `LYH-CoopAgent`에 병합하지 않았다.
- `LYH-CoopAgent`는 기존 개발본에서 분기하고 최신 `main`을 빠른 전진으로 반영했다. 기존 로컬/원격 `codex/procedural-coop-20261103`는 이전 작업의 참조로 보존하며 앞으로의 개발·푸시는 `LYH-CoopAgent`를 사용한다.

## 이 PC의 작업 위치와 미커밋 보존

현재 개발 위치는 기존 경로를 유지한다.

```text
C:\Users\young\prg\School\CapstoneDesign\.worktrees\procedural-coop-20261103
branch: LYH-CoopAgent
```

폴더 이름은 과거 이름이다. Unreal 프로젝트와 실행 경로를 옮기지 않았으며, 실제 브랜치는 `git branch --show-current`로 확인한다. `Start-Test1016.cmd`, `Start-Test1016-Observation.cmd`, `Start-ProceduralCoop.cmd`도 이 폴더에서 실행한다.

루트 `CapstoneDesign`의 오래된 음성 작업 트리와 별도 `main-20261030` 작업 트리는 이번 개발 출발점이 아니다. 각각 기존 HEAD와 미커밋 내용을 유지했다.

이번 작업 직전 미커밋 44개 파일(루트 39, 최근 개발본 4, 이전 통합 트리 1)을 로컬 복사하고 SHA-256을 기록했다. 최근 개발본의 다음 4개는 미커밋 그대로 유지하며 브랜치 안내 커밋에 포함하지 않는다.

- `Content/Maps/LV_Test1016_Observation.umap`
- `Docs/Test1016ObservationCopy_20261106.md`
- `Docs/Test1016LeverLabels_20261106.md`
- `Tools/label_test1016_observation_levers.py`

따라서 이 PC의 A~G 라벨 작업과 GitHub의 커밋된 버전은 구분한다. 원격에서 새로 받은 버전에는 위 미커밋 라벨 변경이 포함되지 않는다. 라벨을 비교·발표에 쓸 때에는 별도 검토 후 커밋하거나 파일 해시를 함께 기록한다.

보존 사본은 루트의 `Saved/TwoTrack_20261108_01/preserved/`, 해시 목록은 `preservation-before.json`에 있다. 같은 디스크의 복구 사본이며 외부 백업이 아니다. 학기 기록에도 필요한 상태·해시·검증 근거를 선별 보관한다.

## 일상 작업

미커밋 파일과 현재 브랜치를 먼저 확인한다. 공통 변경과 겹치는 작업은 선택한 파일만 커밋하거나 별도 복사·해시로 보존한 뒤 진행한다. 일괄 `reset --hard`, `clean`, 자동 stash/pop을 기본 절차로 쓰지 않는다.

```powershell
# 위 최근 개발 폴더에서 실행
git status --short --branch
git fetch origin
git log --oneline HEAD..origin/main
git merge origin/main

# 변경 영향에 맞는 검사 후, 영호 트랙으로 게시
git push origin LYH-CoopAgent
```

브랜치가 이후 갈라지면 정상 merge commit이 생길 수 있다. 충돌은 양쪽 의도를 확인해서 해결하고, 맵 바이너리를 임의의 ours/theirs 선택으로 덮어쓰지 않는다. 미커밋 변경은 `git push`에 포함되지 않는다.

## 비교와 발표

두 트랙에서 같은 맵/공통 에셋 버전, 시드, 공개 관측, 모델·생성 설정, 입력·판정 기준을 기록한다. 서로 다른 구성 요소는 통제하거나 비교의 한계로 명시한다. 자주 하는 질문 외에 미사용 표현·대상·상태·대화 순서와 정정·취소·정보 질문·구역 전환을 포함한다. 결과를 보고 고친 사례는 미사용 평가에서 제외한다.

비교/발표가 실제로 준비된 시점의 커밋에 `eval-guideline-YYYYMMDD`, `eval-coop-YYYYMMDD` 또는 `demo-...` 태그를 붙이고, 실행 설정·미커밋 여부·원시 결과·영상과 연결한다. 브랜치 이름만으로 실행 버전을 기록하지 않는다. 이번 브랜치 정리 자체를 성능 비교나 사람 플레이 검증으로 표시하지 않는다.

주간 발표에는 실제 Visual Studio 코드 화면과 해당 기능의 실제 실행 영상을 함께 준비한다.

## 이번 동기화 검증

- 기존 미커밋 파일 44개 SHA-256 일치, 이전 두 작업 트리의 HEAD·작업 상태·staged 차이 보존.
- `main`에서 추가·변경된 LFS 에셋 15개: 실제 파일 크기와 SHA-256이 커밋 포인터와 일치. 이전 경로에서 삭제된 레버 7개는 main의 경로 정리 변경을 그대로 적용했다.
- `node --test test/action-interface-v2.test.mjs test/exploration-policy.test.mjs test/puzzle-lab-actions.test.mjs`: 50/50, 실패·취소·생략 0. 이 중 인터페이스 검사는 31개다.
- `npm run test:cooperative:inputs`: 고정 입력 18개 파일 무결성 통과(35 JSON 사례 + 14 합성 WAV 및 전사 자료).
- `git diff --check` 통과. C++/LiveDemo 제품 소스 변경이 없는 공통 동기화로, 새 빌드·Unreal 실행·실제 AI/음성·사람 시험은 수행하지 않았다. 기존 협동 품질 문제를 해결했다고 판정하지 않는다.
