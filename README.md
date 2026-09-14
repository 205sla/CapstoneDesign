# CapstoneDesign

환경 조건에 따른 재질 상태 변화를 구현할 Unreal Engine 캡스톤 프로젝트.

## 개발 환경

- 엔진: **Unreal Engine 5.8.2** (EngineAssociation: `5.8`)
- 프로젝트: Games / Blank 기반 C++, Windows 데스크톱
- 그래픽: DirectX 12, Shader Model 6, Lumen, Virtual Shadow Maps
- 시작 레벨: `Content/Maps/L_Main.umap` — 엔진의 기본 낮 장면에서 생성
- `Content/Materials`, `Content/Blueprints`, `Content/Profiles`: 앞으로 추가할 캡스톤 에셋 폴더

`CapstoneDesign.uproject`를 열면 된다. C++ 작업은 생성된 `CapstoneDesign.sln` 또는 `CapstoneDesign.slnx`를 열어 진행한다. 솔루션과 빌드 파일은 각 PC에서 다시 생성하며 Git에 올리지 않는다.

현재는 새 프로젝트와 시작 레벨만 준비된 상태다. 재질 변화 기능이나 조사 중인 외부 플러그인은 아직 포함하지 않았다.

## GitHub 저장소와 대용량 파일

저장소는 Git으로 관리하며 Unreal 바이너리 에셋은 **Git LFS**로 저장한다. `.gitattributes`에 `.uasset`, `.umap`과 주요 모델·텍스처·오디오 확장자 규칙이 있다.

GitHub: [205sla/CapstoneDesign](https://github.com/205sla/CapstoneDesign) — 비공개 저장소, 기본 브랜치 `main`.

로컬 `origin`은 GitHub에 연결되어 있다. Azure Repos는 향후 대용량 에셋 저장소로 연결할 예정이며, 아직 Azure 구독과 조직 생성이 완료되지 않았다. **현재 LFS 저장소는 GitHub**다. 최초 프로젝트의 LFS 파일은 시작 레벨 한 개(47,083바이트)다.

파일은 프로젝트 폴더에서 Git 명령이나 Git LFS를 지원하는 클라이언트로 업로드한다. 웹 화면에 파일을 끌어다 놓는 방식으로는 LFS가 적용되지 않는다.

```powershell
git pull --ff-only
git add .
git lfs status
git commit -m "Describe the change"
git push
```

팀원이 처음 받을 때는 GitHub 저장소 초대를 수락한 뒤 아래 명령으로 내려받는다. Git과 Git LFS가 설치되어 있어야 한다.

```powershell
git clone https://github.com/205sla/CapstoneDesign.git
cd CapstoneDesign
git lfs install --local
git lfs pull
```

이후 `.uproject`를 우클릭해 Visual Studio 프로젝트 파일을 생성하고 에디터를 연다. 팀원도 UE 5.8.2를 사용한다.

`Binaries`, `Intermediate`, `Saved`, `DerivedDataCache`, IDE 파일과 로컬 인증 파일은 `.gitignore`로 제외한다. `Config`, `Content`, `Source`, `.uproject`, `.gitignore`, `.gitattributes`는 함께 관리한다. 동일한 `.uasset`이나 `.umap`을 두 사람이 동시에 수정하지 않도록 작업을 나눈다.

## Azure 연결 예정

Azure DevOps 조직을 새로 만들려면 활성 Azure 구독이 필요하다. 학생 구독 또는 기존 구독을 연결한 다음 비공개 저장소를 만들고, HTTPS 주소를 `azure` remote로 추가한다. Azure 인증과 파일 업로드를 먼저 확인한 뒤 LFS 저장 위치를 전환한다. 연결 전에는 `.lfsconfig`에 임시 주소를 넣지 않는다.

Azure로 전환한 뒤에는 팀원도 해당 Azure 저장소 접근 권한과 학교 계정 로그인이 필요하다. GitHub 초대 수락만으로 Azure 에셋을 받을 수 있는 것은 아니다.

## 확인 결과 — 2026-09-14

- UE 5.8.2의 `CapstoneDesignEditor / Win64 / Development` 빌드 성공
- `CapstoneDesign / Win64 / Development` 게임 타깃 빌드 성공 (패키징은 별도)
- 기본 레벨 생성·저장 성공: Unreal commandlet 오류 0개, 경고 0개
- Visual Studio 솔루션 생성 성공
- `.uasset`·`.umap`의 LFS 규칙과 생성 파일 제외 규칙 확인
- 첫 커밋 생성 및 `git lfs fsck` 통과
- 비공개 GitHub에 첫 업로드 완료. 별도 폴더에 clone한 레벨의 SHA-256이 원본과 일치하며 LFS 무결성 검사 통과

## 공식 자료

- [UE 5.8.2 배포 공지](https://forums.unrealengine.com/t/5-8-2-hotfix-released/2746335)
- [Azure Repos 대용량 파일 관리](https://learn.microsoft.com/en-us/azure/devops/repos/git/manage-large-files?view=azure-devops)
- [Azure Repos 크기 제한](https://learn.microsoft.com/en-us/azure/devops/repos/git/limits?view=azure-devops)
- [Azure DevOps 조직 생성 요건](https://learn.microsoft.com/en-us/azure/devops/organizations/accounts/create-organization?view=azure-devops)

Azure DevOps Services는 Git LFS를 무료로 제공한다. 일반 Git push의 5GB 제한에는 LFS 객체가 포함되지 않지만 전송 시간과 서비스 제한은 적용된다.
