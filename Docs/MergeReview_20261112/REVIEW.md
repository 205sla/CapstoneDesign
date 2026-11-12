# main 병합 충돌 검토 — 2026-11-12

사용자 요청: 최신 main과 병합하되 충돌 처리 방법은 함께 결정한다.

현재 SJY-RuleBase(ecbe1530)에 최신 origin/main(0c3be2ce)을 가져오는 방향으로 검토했다. git fetch origin main 완료. 로컬 main 브랜치는 이동하지 않았다.

git merge-tree --write-tree HEAD origin/main 결과 충돌은 루트 README.md의 첫 변경 안내 영역 한 곳이다. 코드·맵·에셋의 Git 충돌은 없다. 이는 정적 병합 결과이며 런타임 호환성 통과를 뜻하지 않는다.

| 현재 브랜치 | main |
|---|---|
| 11/6 대화 AI·행동 AI 분리 안내 | 11/12 관찰 대상 명시화, 현재 방 수집, 관찰 성능 보완, 파랑 위치 교환 등 안내 |

미커밋 README에는 11/10 음성 끼어들기와 11/12 목적 유지·대화 후속 수정 안내도 있다. 이 기록까지 포함한 [양쪽 보존 제안](README.proposed.md)을 만들었다. main의 안내는 기존 검증/미검증 표시를 그대로 보존하고, 현재 브랜치의 구조 안내 및 최근 미커밋 기록도 모두 남긴다. 다른 문단은 바꾸지 않는다.

- 추천: 제안대로 두 쪽 기록 모두 보존.
- 현재 쪽만 선택하면 main의 새 기능/관측 변경 안내가 빠진다.
- main 쪽만 선택하면 두 AI 구조 안내와 최근 로컬 수정 기록이 빠진다.

[원본 충돌 블록](README.conflict.txt) · [참조 커밋·해시](manifest.json).

첫 검토에서는 제안만 생성했다. 이후 사용자가 방향을 재확인하여 실제로 SJY-RuleBase에서 main 변경을 가져왔다. 충돌 없는 미커밋 파일113개는 원래 바이트로 복원했고, README의 미커밋 원본은 [별도 사본](README.local-before-merge.md)과 보존 stash에 남겼다.

사용자가 README 양쪽 내용 보존을 승인하여 병합 커밋 8685450affb36e99dbfae9791db818202f48c3d3으로 완료했다. 현재 브랜치는 SJY-RuleBase이며 부모는 기존 ecbe1530과 가져온 main 0c3be2ce다. main 브랜치는 변경하지 않았다. README는 양쪽 문장 순서와 최근 로컬 추가 기록을 모두 보존했으며 미해결 충돌0, 추가 staged 변경0이다. 기존 다른 미커밋 구현/문서는 작업 트리에 남기고 보존 stash도 삭제하지 않았다. 원격 push는 하지 않았다.

집중 Node 검사57/57, 인터페이스31/31 통과. 기존 저장 역할/엔진 trace의 현재 계약 검사 통과이며 새 엔진 실행 결과는 아니다. main의 Unreal 에셋11개를 실제 파일 SHA-256과 LFS 원본 해시로 대조했다. main의 C++ 변경은 재빌드/실행 전이다. [병합 상태](merge-state.json), [검증](validation.json).
