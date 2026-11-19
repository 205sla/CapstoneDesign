# Test1016 관측 복사본 레버 A~G 라벨

2026-11-06 KST. 기준 HEAD `872dd51176ac5a9b19d339bfac32e1ca065b3542`, 작업 브랜치 `codex/procedural-coop-20261103`. 사용자 요청으로 `LV_ProceduralCoop`의 문자 표지 방식을 `LV_Test1016_Observation`에 적용했다. 이번 라벨 변경은 미커밋이며 main 반영·푸시하지 않았다.

## 화면과 AI가 같은 이름 사용

레버마다 **A~G 문자와 AI/PLAYER 표지**를 붙이고, AI 공개 관측의 `label`도 같은 문자로 설정했다. 관측의 레버 종류 정보와 함께 “A 레버”처럼 구분할 수 있다. 기존 ProceduralCoop의 `ActorLabel`과 월드 텍스트 표지 방식을 따르며, 모델 프롬프트에 특정 이름의 예외를 넣지 않았다.

| 라벨 | 배치 | 기존 조작 권한 | 변경하지 않은 액터 이름 |
|---|---|---|---|
| A | 첫 공간 왼쪽 노란 레버 | AI | `BP_LabLever_C_1` |
| B | 첫 공간 오른쪽 노란 레버 | PLAYER | `BP_LabLever_C_3` |
| C | 이후 갈색 레버 중 먼저 만나는 레버 | AI | `BP_LabLever_C_5` |
| D | 뒤쪽 갈색 레버 왼쪽 | AI | `BP_LabLever_C_2` |
| E | 뒤쪽 갈색 레버 오른쪽 | PLAYER | `BP_LabLever_C_0` |
| F | 마지막 노란 레버 왼쪽 | AI | `BP_LabLever_C_4` |
| G | 마지막 노란 레버 오른쪽 | PLAYER | `BP_LabLever_C_6` |

좌우는 시작점에서 진행하는 방향 기준이다. 공개 관측 구역은 기존과 같다. Stage_01에서는 A/B, Stage_02에서는 C~G, 기존 경계 겹침에서는 A~G를 본다. 새 문자 표지는 관측 장치로 등록하지 않아 행동 후보를 늘리지 않는다.

## 보존 범위

- 레버 7개의 표시 이름과 부착 텍스트 액터 7개만 추가·변경했다. 원래 액터 202개에서 209개가 됐다.
- 기존 액터 경로/공개 ID, 장치 연결, 위치·회전·스케일, 태그·조작 권한, 두 관측 볼륨 설정을 보존했다. 기존 액터의 T3D 직렬화 블록을 비교해 의도한 7개 ActorLabel 이외 변경이 없음을 확인했다. T3D가 내보내지 않는 생성 내비게이션 액터는 별도 속성 스냅샷으로 검사했다.
- 텍스트는 레버에 부착하고 충돌을 끈다. 원점 위 150cm, 레버 정면으로 35cm, 글자 크기 32cm다. 월드 수직을 유지하고 레버의 접근 방향을 향한다.
- 원본 `LV_Test1016`, `LV_ProceduralCoop`, 공용 `BP_LabLever`는 수정하지 않았다. 대화/행동 AI, C++ 실행기, 모델 설정도 그대로다.

## 검증과 한계

최종 맵을 별도 UE **5.8.3** 프로세스에서 다시 열어 실제 `build_game_observation` 결과를 검사했다. 기존 관측 복사본의 9개 위치를 회귀 조건으로 재사용했으며, 실행 전 기대값을 파일로 저장했다.

- 실제 엔진 관측 **9/9**: 시작/레버 앞/경계 전후/기존 빈틈/두 번째 구역/높은 측면/복귀/영역 밖에서 공개 ID·범위·사람 위치·권한을 이전 관측과 대조했다. A~G 이름, 표지 7개, 부모 레버와 이름 일치, 충돌 없음, 수직·정면 방향도 통과했다.
- 인터페이스 검사 **31/31**. 라벨·에셋 수정으로 C++ 재빌드는 필요하지 않았다.
- 별도 카메라로 A~G 실제 렌더링 화면을 저장해 가독성을 확인했다. 임시 카메라는 저장하지 않았다.

이 검사는 위치를 지정한 관측 시험이다. 실제 경로 이동·레버 조작·음성/모델 호출·사람 플레이·패키징 빌드는 새로 검증하지 않았다. 기존 위치를 반복한 성공을 새 퍼즐 구조에 대한 일반화로 세지 않는다. 기존 S-213의 협동·발언·지연 문제를 고친 작업도 아니다. `ActorLabel` 관측은 현재 Editor 실행 기준이며 cooked 배포에 대한 보장은 아니다.

## 열기와 재적용

현재 작업 트리의 `Start-Test1016-Observation.cmd`를 실행하거나 해당 프로젝트에서 `Content/Maps/LV_Test1016_Observation`을 연다. 에디터에 변경 전 맵이 열려 있었다면 저장된 새 버전을 다시 로드한다. 레버 앞에서 표지와 AI가 사용하는 이름을 대조한다.

재적용 도구는 `Tools/label_test1016_observation_levers.py`다. **별도로 시작한 에디터에서만 실행**한다. 맵을 로드·저장한 뒤 에디터를 종료한다. 다른 작업 중인 에디터에 실행하지 않는다. 대상 파일 SHA-256이 명시한 값과 다르거나 레버 구성/역할이 예상과 다르면 저장하지 않는다.

```powershell
$project = (Resolve-Path '.').Path
$env:CAPSTONE_LABEL_EXPECTED_SHA256 = (Get-FileHash -LiteralPath "$project/Content/Maps/LV_Test1016_Observation.umap" -Algorithm SHA256).Hash.ToLower()
$env:CAPSTONE_LABEL_OUTPUT = "$project/Saved/LeverLabels-$(Get-Date -Format yyyyMMdd-HHmmss)"
& 'C:/Program Files/Epic Games/UE_5.8/Engine/Binaries/Win64/UnrealEditor-Cmd.exe' "$project/CapstoneDesign.uproject" -unattended -nop4 -nosplash -NullRHI -EnablePlugins=PythonScriptPlugin "-ExecCmds=py '$project/Tools/label_test1016_observation_levers.py'"
```

엔진 위치는 PC 설치 경로에 맞춘다. 출력의 `apply-report.json`에서 `ok=true`와 보존 검사를 확인한다. 기존 표지에는 식별 태그를 사용해 중복 생성을 막는다. 이미 라벨이 있는 맵의 다른 표지 설정을 바꾸려는 도구는 아니며, 의도하지 않은 기존 액터 변경이 검출되면 중단한다.

## 실패를 포함한 근거

첫 적용 시도는 T3D 내보내기에서 생성 내비게이션 액터가 빠지고 자식 액터가 추가되는 특성을 잘못 가정해 저장 전에 중단했다. 두 번째는 검사 과정의 `get_actor_label()` 호출이 편집기 보조 액터의 기본 라벨을 초기화해 비교가 실패했다. 검사 전에 초기화하도록 측정 순서를 수정했으며, 연결 비교를 느슨하게 바꾸지 않았다.

세 번째 적용 뒤 이름·관측 검사는 통과했지만 화면에서 B가 뒤집히고 D~G가 눕는 오류를 발견했다. Python `Rotator` 위치 인자의 축 순서를 잘못 사용한 원인이었다. 실패 맵/화면을 보존하고 이 작업의 원본 해시를 확인한 뒤 복구했다. 축 이름을 명시하도록 수정하고 수직·정면 검사를 추가한 네 번째 적용과 재관측이 최종 결과다. 초기 관측 성공만으로 표시 품질까지 통과로 처리하지 않았다. 화면 수집 도구의 미지원 API 호출 실패 두 회도 보존했다.

| 파일 | SHA-256 |
|---|---|
| 라벨 적용 전 관측 복사본 | `093195a7b6b3510461ede9715d0489ae6f7f5ad55de65660933e589784a6cb97` |
| 최종 관측 복사본 | `fd25d3fff0d52e17818516070efdc0dfa63ee581c4440cde325a6f6080ccb4b6` |
| 원본 Test1016 (변경 없음) | `2812ac07bbfe49ca6c43c92b3600fd981ed92659668d839b75d01bd4fe2b77eb` |

원시 결과는 `Saved/Test1016LeverLabels20261106/`의 `apply-04`, `runtime-02`, `render-04`가 최종이다. 앞선 회차는 실패/개발 근거다. 학기 기록 **S-215**, `게임캡스톤디자인/진행기록/20261106_Test1016레버문자라벨/`에 보고서·로그·화면·수정 전후 맵·실행 스크립트와 해시 목록을 선별 보존한다.
