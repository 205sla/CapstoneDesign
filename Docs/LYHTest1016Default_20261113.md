# LYH 로컬 커밋·Test1016 기본 맵 — 2026-11-13

사용자 요청: “로컬 커밋하고 에디터 열어줘 Test1016 맵으로 앞으로는 Test1016 맵을 메인으로 사용할거야.”

앞으로 기본 개발·사람 시험 맵은 `/Game/Maps/LV_Test1016`이다. `Config/DefaultEngine.ini`의 EditorStartupMap/GameDefaultMap과 `run-coordinator-editor.ps1`의 Map 기본값을 바꿨다. 명시적으로 맵을 지정하는 자동 fixture 검사와 ProceduralCoop 실행기는 각 목적에 맞는 기존 맵을 유지한다. 관측 복사맵 `LV_Test1016_Observation`과 혼동하지 않는다.

LYH 작업 위치: `.worktrees/procedural-coop-20261103`, 브랜치 `LYH-CoopAgent`.

```powershell
.\Start-Test1016.cmd -ApiKeyFile C:\tmp\gpt-live-api-key.txt
```

Live 대화 + GPT-6.1 Terra high 행동 AI, 협동 모드, 기존 TV 헤드가 적용된다. 에디터에서 Play 후 AI 패널의 음성 연결은 사용자가 직접 누른다. 키 파일의 내용은 출력/커밋하지 않는다. 다른 PC에서는 해당 PC의 기존 키 파일 경로를 지정한다.

로컬 커밋 범위는 연속 발화 판단 보존·확인 질문 수명·조용한 요청 상태·발언 검사 수정, 관련 시험/진단 문서, 이번 기본 맵 설정이다. 기능 검증은 Node659/659·인터페이스31/31·실제 행동 모델 별도12/12·실제 Test1016 명령1회/도착 성공이다. 이번 기본값 변경은 설정과 실행 미리보기로 확인한다. 상세 근거는 [수정 기록](../LiveDemo/docs/coordinator/COOPERATIVE_PENDING_FIX_20261113.md)을 따른다.

기존 별도 미커밋 5개(관측 복사맵, 라벨/Computer Use 문서와 도구)는 포함하지 않는다. main/SJY 변경이나 원격 push는 요청 범위에 포함하지 않았다. 커밋 ID와 실제 실행 확인은 학기 기록의 `로컬커밋_Test1016기본맵.md`에 보관한다.
