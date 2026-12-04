# CapstoneDesign

**사람과 AI 동료가 대화하며 함께 푸는 Unreal Engine 협동 퍼즐 게임**

2026년 2학기 게임캡스톤디자인 **1팀 더미**의 구현 저장소다. 연구 주제는 *계층형 AI 에이전트 구조 기반 실시간 인간-AI 협동 게임 시스템 개발 및 성능 분석*이며, 상황 변화에 따른 행동 재판단과 행동 AI 파인튜닝의 효과 비교를 목표로 한다.

[빠른 시작](#빠른-시작) · [시스템 구조](#시스템-구조) · [문서 안내](#문서-안내) · [검증 범위](#검증-범위)

> 이 안내는 2026-12-04에 확인한 `main` (`a9952e8`, 11월 25일 반영)을 기준으로 한다. 다른 개발 브랜치의 후속 작업과 학기 전체 진행 상황은 별도로 관리한다.

## 주요 기능

- **대화와 역할 협의:** 사람의 음성 요청, 동료의 제안, 확인 질문을 실제 행동에 연결한다.
- **협동 퍼즐:** 레버·문·다리·리프트를 활용하는 `LV_Test1016`의 7개 구역을 진행한다.
- **관측과 기억:** 현재 구역에서 공개된 상태와 이전에 관찰한 내용·행동 경험을 구분해 활용한다.
- **실행과 재판단:** 접근 가능성·권한·상태를 확인하고 이동, 조작, 대기, 취소와 실행 결과를 연결한다.
- **시험과 진단:** 음성 연결 전 시작 구역을 선택하고, 대화·판단·엔진 실행 기록으로 실패 원인을 추적한다.

## 시스템 구조

AI의 역할은 **대화 AI와 행동 AI 두 개**로 나눈다. 조정기·기억·Unreal 실행기는 일반 코드이며, 행동 선택·계획·재판단은 같은 행동 AI가 맡는다.

```mermaid
flowchart LR
    P[사람] <-->|음성 대화| D[대화 AI]
    D <-->|발화·맥락| C[조정기·기억]
    P -->|요청·정정·취소| C
    C <-->|판단 입력·행동 계획| A[행동 AI]
    C -->|검증된 명령| U[Unreal 실행기]
    U -->|공개 관측·실행 결과| C
```

| 담당 | 구현 범위 |
|---|---|
| 이영호 | 조정기·대화 연결 |
| 방경민 | 게임·게임 상태 필터 |
| 서준영 | 행동 AI·Unreal 동작 연결 |

게임 필터는 게임 상태를 제공하고, 조정기는 사용자·대화 AI의 발화와 기억을 결합한다. 계약과 연결 경계는 [조정기 안내](LiveDemo/docs/coordinator/README.md)와 [통합 안내](LiveDemo/docs/coordinator/INTEGRATION.md)를 참고한다.

## 빠른 시작

### 1. 개발 환경 준비

| 항목 | 기준 |
|---|---|
| 운영체제 | Windows / Win64 |
| Unreal Engine | **5.8 계열** (`EngineAssociation: 5.8`), 11월 25일 빌드 검증은 **5.8.3** |
| C++ 도구 | 해당 엔진과 호환되는 Visual Studio C++ 도구 및 Windows SDK |
| Node.js | **22.17.0 이상** — [package.json](LiveDemo/package.json) 기준 |
| 저장소 접근 | Git, Git LFS, GitHub·Azure Repos 접근 권한 |
| 음성·행동 API | 선택한 모델을 사용할 수 있는 API 키 |

기본 렌더링 설정은 DirectX 12 / Shader Model 6다. 엔진 패치 버전은 팀 환경과 맞추고, 설치 경로가 다르면 실행 시 `-EngineRoot`를 지정한다.

### 2. 저장소와 에셋 받기

소스와 Git 이력은 **GitHub**, Unreal 에셋의 실제 파일은 **Azure Git LFS**에서 받는다. 두 서비스의 초대와 접근 권한이 모두 필요하다.

```powershell
git lfs install
git clone https://github.com/205sla/CapstoneDesign.git
cd CapstoneDesign
git lfs install --local
git lfs pull
```

LFS 주소는 [.lfsconfig](.lfsconfig)에 설정되어 있다. 에셋이 없거나 로드되지 않으면 Azure 인증과 `git lfs pull` 결과를 먼저 확인한다.

### 3. 의존성 설치와 C++ 빌드

```powershell
cd LiveDemo
npm ci
cd ..
```

`CapstoneDesign.uproject`를 우클릭해 **Generate Visual Studio project files**를 실행한다. 생성된 솔루션을 Visual Studio에서 열고 **Development Editor / Win64**로 `CapstoneDesign` 프로젝트를 빌드한다. C++·플러그인을 갱신한 경우 에디터를 닫고 다시 빌드한다.

### 4. Test1016 실행

프로젝트 루트에서 키 파일 경로를 지정한다. 키 파일에는 API 키를 넣고 저장소 밖에 보관한다.

```powershell
.\Start-Test1016.cmd -ApiKeyFile 'C:\keys\gpt-live-api-key.txt'
```

1. **Play**를 누른다.
2. 특정 구역부터 시험하려면 AI 패널의 **디버그 시작 스테이지**에서 1~7을 선택하고 **적용**한다.
3. **음성 연결**을 누른 뒤 마이크로 대화한다. 음성은 자동 연결하지 않는다.

기본 맵은 `/Game/Maps/LV_Test1016`이다. [시작 스크립트](LiveDemo/scripts/start-test1016.ps1)의 행동 AI 기본 설정은 `gpt-6.1-terra` / `high`이며, API 사용 비용이 발생한다. 기본 실행에는 별도의 웹페이지나 수동 Node 서버 기동이 필요 없다.

엔진 경로 변경은 `-EngineRoot 'D:\Epic Games\UE_5.8'`, 실행 없이 설정 확인은 `-Preview`를 덧붙인다. 미리보기에도 엔진·Node 의존성·키 파일이 필요하다. 음성 연결 후 시작 구역을 다시 바꾸려면 **Stop → Play**한다. 자세한 옵션은 [실행 안내](Docs/Test1016Terra_20261105.md)와 [시작 구역 선택](Docs/DebugStartStage_20261124.md)을 참고한다.

## 저장소 구성

| 경로 | 내용 |
|---|---|
| [Source/CapstoneDesign](Source/CapstoneDesign) | 게임 로직, 관측·기억, 퍼즐과 캐릭터 동작 |
| [Source/CapstoneDesignTools](Source/CapstoneDesignTools) | 에디터·시험용 도구 |
| [Content](Content) / [Config](Config) | 맵·Blueprint·에셋 / 엔진·게임 설정 |
| [Plugins/GPTLiveBridge](Plugins/GPTLiveBridge) | Unreal 음성 패널과 Node·게임 연결 |
| [Plugins/TVHeadExpressions](Plugins/TVHeadExpressions) | 동료 TV 헤드의 표정·입 움직임 |
| [LiveDemo](LiveDemo) | Node 서버, 대화·행동 연결, 조정기와 검사 도구 |
| [Docs](Docs) | 기능별 사용법·설계·검증 기록 |
| [Tools](Tools) / [SourceArt](SourceArt) | 맵·에셋 작업 도구 / 원본 아트 자료 |
| `Saved/GameplayDiagnostics` | 실행 중 생성되는 로컬 진단 기록 — Git 제외 |

## 개발과 검사

Node 코드와 인터페이스 검사는 `LiveDemo`에서 실행한다.

```powershell
cd LiveDemo
npm test
npm run test:interface
```

`npm test`는 단위·회귀 검사이며 실제 게임·사람 음성 시험을 대체하지 않는다. `test:interface`는 행동 v2 계약 검사로, 실행 중인 v1 API가 자동으로 v2로 전환된다는 뜻은 아니다. 실제 모델·엔진 시험의 사전 조건과 명령은 해당 기능의 검증 문서를 따른다.

- 공통 맵·계약·연결부는 `main`, 방식별 개발은 `LYH-CoopAgent`와 `SJY-RuleBase`에서 관리한다. 변경 대상과 PR 기준은 [두 트랙 운영](Docs/TwoTrackWorkflow.md)을 따른다.
- `.uasset`·`.umap` 등은 [.gitattributes](.gitattributes)의 LFS 규칙으로 관리한다. 같은 바이너리 에셋을 동시에 편집하지 않는다.
- `Binaries`, `Intermediate`, `Saved`, `DerivedDataCache`, `node_modules`와 로컬 키·설정은 Git에서 제외한다. 생성된 솔루션도 각 PC에서 다시 만든다.
- GitHub에 push할 때 설정된 Azure LFS로 에셋이 함께 전송된다. 에셋 전송만을 위한 별도의 Azure Git push는 필요 없다.

## 문서 안내

| 필요한 내용 | 문서 |
|---|---|
| 게임 실행·음성 패널 | [Test1016 실행](Docs/Test1016Terra_20261105.md) · [네이티브 음성 안내](LiveDemo/NATIVE.md) |
| 발화에서 행동까지 | [Test1016 대화·행동 흐름](LiveDemo/docs/coordinator/TEST1016_COMPANION_TURNS.md) |
| 조정기·모듈 연결 | [구조](LiveDemo/docs/coordinator/README.md) · [통합](LiveDemo/docs/coordinator/INTEGRATION.md) · [행동 계약](LiveDemo/docs/coordinator/ACTION_CONTRACT.md) |
| 맵 관측·기억 | [레벨 관측 설정](Docs/LevelObservationSetup.md) · [동료 기억](Docs/AgenticPuzzleMemory_20261121.md) |
| 최근 main 반영과 검증 | [11월 25일 게시 기준](Docs/Test1016Publication_20261125.md) · [조정기 검증 기록](LiveDemo/docs/coordinator/TEST_RESULTS.md) |
| 이전 출력 데모 | [LiveDemo README](LiveDemo/README.md) · [데모 검증](LiveDemo/TEST_RESULTS.md) |
| 날짜별 개발·설치 이력 | [정리 전 README 보관본](Docs/History/README_before_20261204.md) |

학기 기획·발표·보고서·결정·과제는 형제 폴더 **`../게임캡스톤디자인`**에서 관리한다. [지식 관리 시작점](../게임캡스톤디자인/지식관리/README.md)과 [현재 현황](../게임캡스톤디자인/지식관리/현재현황.md)은 해당 폴더를 함께 보유한 로컬 환경에서 열린다.

## 검증 범위

`main`의 [2026-11-25 게시 기록](Docs/Test1016Publication_20261125.md)에 보관된 결과다. README 정리 과정에서 새로 실행한 시험 수치가 아니다.

| 구분 | 기록된 결과 |
|---|---|
| 빌드·코드 검사 | UE 5.8.3 Development Editor 빌드, Node **827/827**, 인터페이스 **31/31**, native **11개 통과** |
| 실제 엔진 | 레버 접근·문턱·출구·리프트·계단을 기능별 시나리오로 검증 |
| 사람 시험 | 문턱·출구 통과, 리프트 탑승, 계단을 지나 보라 레버를 조작한 장면 확인 |

수락 문맥 누락, 위치 교환·리스폰 뒤 요청 취소, 일부 관측 구역 중첩과 합류 실패가 남아 있다. 개별 기능 통과를 전체 퍼즐의 무개입 성공이나 자유 대화 품질의 해결로 확대하지 않는다. 모델 비교·학습 효과도 해당 실험의 근거와 조건을 따로 확인한다.

이전 문서의 “최신”, “미커밋”, “미검증”은 작성 당시 상태다. 이후 반영 여부는 게시 기록과 해당 브랜치의 코드를 함께 확인한다.
