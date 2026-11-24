# 최신 로컬 Editor 빌드 테스트 절차 — 2026-11-22

## 확인 기준과 한계

- 작업 폴더: `D:\Unreal Projects\CapstoneDesign`, 브랜치 `kyungmin`, HEAD `530e9ef975cad427dd5ae2f2b47a61b222677535`.
- 최신 확인 산출물: `Binaries/Win64/CapstoneDesignEditor.target`, 게임/도구 모듈 DLL, 2026-11-22 15:45 로컬 파일 시각. receipt와 실행 로그는 **UE 5.8.2 / Win64 / Development Editor**다. README의 예전 5.8.3 기록보다 이번 파일 근거를 우선한다. 패키징 게임 빌드 성공을 의미하지 않는다.
- 해당 receipt보다 나중에 수정된 프로젝트/플러그인 C++ 소스는 이번 시각 비교에서 발견되지 않았다. 파일 시각만으로 빌드 당시 소스와 완전 동일함을 증명할 수는 없다.
- `ScriptInventory.csv`: Source 105, Plugins 30, LiveDemo 243, Tools 8, 루트 실행기 5 = 391개, 48,629줄. 생성물·node_modules를 제외한 C++/헤더/Build.cs/JS/MJS/Python/PowerShell/CMD를 전수 열거하고 읽어 해시·자동화 시험명을 추출했다. 기능별 핵심 실행 경로와 테스트를 대조한 것이며, 모든 줄의 결함 부재를 보증하는 감사는 아니다.
- `.uasset`/`.umap` 안의 Blueprint 그래프와 배치 참조는 텍스트 스크립트 목록에 포함되지 않는다. 아래 에디터 점검으로 별도 검증해야 한다.
- 기존 TVHead 이미지 수정은 보존했다. 코드·맵·BP 수정, 빌드 재실행, 외부 모델 호출, 사람 마이크 시험은 이번 확인에 포함하지 않았다.
- 형제 학기 문서 폴더 `../게임캡스톤디자인`이 없어 이 저장소에 실행 안내와 근거를 보관한다. 대체 학기 폴더는 만들지 않았다.

## 1. 사전 점검

1. 현재 에디터에서 미저장 작업을 저장한다. AI 통합 실행 전에는 같은 프로젝트의 에디터를 닫는다. 실행기는 이미 열린 에디터에 새 환경 설정을 주입할 수 없어 중복 실행을 거부한다.
2. `Saved/Logs/CapstoneDesign.log`의 최근 실행에는 `Platformer_8_Underworld`의 BML_Platformer, BP_DeformatorBase, BP_AngleRotator, BP_Mover, BP_Mover_Betwean, BP_Rotator, BP_Scaler 등 총 9경로에 `Invalid value for PACKAGE_FILE_TAG` 로드 오류가 있다. 원인은 아직 확정하지 않았다. Test1016이 이 에셋을 참조하는지 확인하고 Content Browser에서 관련 BP를 열어 로드/Compile 성공 여부를 확인한다. 오류를 보고 일괄 삭제하거나 임의 재저장하지 않는다.
3. `LV_Test1016`을 열고 플레이어/동료 BP, 레버·문·발판 BP를 Compile한다. Output Log의 오류를 먼저 기록한다. P 키로 NavMesh를 확인하고 AI가 서 있는 바닥·레버 접근점·문 너머 통로가 연결되는지 확인한다.
4. Node는 `>=22.17.0`이 필요하다. 이번 PC는 v24.22.0 / npm 11.19.1. `LiveDemo/node_modules`가 없을 때만 `LiveDemo`에서 `npm ci`한다.
5. API 키 파일의 실제 경로를 준비한다. 키 내용은 로그/기록에 복사하지 않는다. 기본 실행기는 `%USERPROFILE%\Downloads\GPTliveKey.txt`, 없으면 `C:\tmp\gpt-live-api-key.txt`를 찾는다.
6. 기본 맵은 반드시 `/Game/Maps/LV_Test1016`. Observation 복사맵·ProceduralCoop는 이 사람 시험의 대체 맵으로 사용하지 않는다.

## 2. 엔진과 API 없이 실행하는 회귀 검사

PowerShell:

```powershell
Set-Location 'D:\Unreal Projects\CapstoneDesign\LiveDemo'
npm run test:interface
npm run test:cooperative:inputs
npm test
```

각 명령의 종료 코드와 pass/fail/skip를 따로 기록한다. 인터페이스 검사는 v2 계약 도구를 검사하며, 기존 v1 런타임이 v2로 전환됐다는 의미가 아니다. 고정 입력 검사는 입력 파일의 무결성 검사다. 전체 Node 검사는 조정기·상태·기억·음성 수명·취소·재연결 등 일반 코드 회귀를 검사하며 실제 엔진/마이크 품질을 증명하지 않는다. 로컬 소켓이 필요한 검사도 있으므로 실패 시 예외 원문을 확인하고 환경 실패와 제품 실패를 구분한다.

## 3. Unreal 자동화 검사

에디터의 Session Frontend → Automation에서 아래 그룹을 선택해 실행한다. UE 메뉴 위치가 다르면 Tools/Window에서 Session Frontend를 검색한다. 일부 검사는 자체 fixture 맵을 로드하거나 PIE를 실행하므로 저장 후 전용 시험 에디터에서 실행한다. fixture 지정 맵은 Test1016으로 강제 교체하지 않는다.

| 그룹 | 확인하는 코드/기능 |
|---|---|
| `Capstone.CausalDiscovery` | 장치·시간 조건, JSON 관찰/개입, Volume 공개 경계, 스케줄링, 경험·동료 기억, PuzzleLab AI 계약과 플레이어 위치 |
| `Capstone.Puzzle` | 갈색 다리, 고정 순서 StageTestRunner, Rainbow 기믹 |
| `Capstone.Coordinator` | 로컬 정지·입력 수명·초기 그래프·패널 PIE |
| `Capstone.Spatial` | 공간 관측 |
| `Capstone.NaturalLanguage` | 자연어 행동 검증·협동 PIE |
| `Capstone.Integration` | 기존 버튼 통합 PIE |
| `Capstone.ProceduralCoop` | 별도 생성맵 물리 fixture; Test1016 사람 시험과 결과 분리 |
| `GPTLive` | PCM·재생·장치 시계·키·게임 결과·배경 정책·음성 상태 |
| `TVHead` | TV 표시 수명 |

개별 시험명은 CSV의 AutomationTests 열 참조. 각 그룹의 성공/실패 수, 실패 시험명, 종료 정상 여부를 저장한다. 특히 낙하 복귀·클리어·실제 파란 위치 교환은 위 자동화 통과만으로 끝내지 말고 5절에서 직접 확인한다.

## 4. Test1016 통합 실행

프로젝트 루트에서 키 경로를 실제 파일로 바꿔 실행한다.

```powershell
Set-Location 'D:\Unreal Projects\CapstoneDesign'
.\Start-Test1016.cmd -ApiKeyFile 'C:\실제경로\GPTliveKey.txt' -Preview
.\Start-Test1016.cmd -ApiKeyFile 'C:\실제경로\GPTliveKey.txt'
```

Preview는 엔진/의존성/키 파일 존재도 검사하며 에디터를 실행하지 않는다. 기본 엔진 경로가 다르면 두 명령 모두 `-EngineRoot '실제 UE_5.8 경로'`를 붙인다.

현재 스크립트는 cooperative play, Test1016 turns, OpenAI 행동 backend, `gpt-6.1-terra/high`, 기억을 기본 설정한다. 대화/음성은 별도 경로다. 이 값은 저장소 설정이며 이번에 서비스 사용 가능성을 호출로 확인하지 않았다.

Play → AI 패널의 서버·게임 연결 확인 → **사용자가 음성 연결 버튼을 누른다**. `.uproject` 더블클릭으로 연 에디터는 이 실행기의 협동 환경 설정과 같다고 가정하지 않는다. 마이크·스피커 장치와 음량을 확인한다. 키를 전달했더라도 음성 자동 연결을 가정하지 않는다.

## 5. 사람이 진행하는 기능별 시험

시험마다 시작 방, 장치 상태, 입력, 기대 결과를 먼저 기록한다. 기능 단독 확인 시 음성 연결 전 플레이어 E 상호작용부터 확인하고, AI 조작이 필요한 단계에서 통합 연결을 사용한다. 아래 항목은 실제 맵에 배치된 기능에 적용한다. 미배치는 실패 대신 미배치로 기록한다.

| 순서 | 조작/상황 | 합격 기준 |
|---|---|---|
| 1 | 이동·시점·레버 E 1회, 재조작 | 키 1회에 Toggle 1회. 입력 중복으로 ON→OFF가 되지 않음. 사람/AI 전용 권한 구분 |
| 2 | 노란 문: 사람 레버만 → AI 레버도 ON | 하나만 ON이면 닫힘, 서로 다른 담당의 두 레버 성공 후 열림. 개방 유지 설정이면 이후 레버 OFF에도 유지. 열린 문을 실제 두 캐릭터가 통과 |
| 3 | 갈색/주황 다리 ON/OFF | 표시뿐 아니라 발 충돌·NavMesh/AI 경로도 변화. 갈색의 생성 후 유지 설정과 주황 회수 설정을 혼동하지 않음. 안전영역 내 Pawn이 있을 때 지연 동작은 해당 장치 설정과 대조 |
| 4 | 빨강 작동 중 사람/AI 각각 HitBox 접촉 → 레버 정지 후 재접촉 | 작동 중 접촉한 당사자가 지정 체크포인트로 복귀, 정지 후에는 복귀하지 않음. 실제 맵의 HitBox 연결 기준 사용; 기본 C++ SafetyVolume 설명만으로 판정하지 않음 |
| 5 | 초록 발판 단독/두 명 탑승, 출발·도착·취소 | 발판을 따라 이동하고 끼임·추락 없음. “아직 출발하지 마” 동안 레버 미조작. “멈춰”는 실제 명령/기믹의 지원 동작과 대조하며 발판 즉시 정지 기능을 가정하지 않음 |
| 6 | 파란 레버 1회 → 재조작 → ResetDevice | 두 캐릭터 좌표만 한 번 교환, 방향 유지. 재조작은 다시 교환. Reset만으로 교환하지 않음. 기존 Test1016은 90도 회전 기믹 시험이 아님 |
| 7 | 보라 리프트: 관측된 정차점, 단독 탑승 후 동승 | 현재 도달 가능한 정차점만 안내. 실제 탑승·운반·하차 확인. 캡슐만 옮겨졌거나 도착 발언만 나온 경우 성공 처리하지 않음 |
| 8 | 남색 전원(배치된 경우) OFF/ON과 연결 기믹 | 연결된 PowerSource에 따라 효과 변화. 미배치 기능을 억지로 추가하지 않음 |
| 9 | 사람 낙하 / AI만 낙하 / 다음 방 진입 후 낙하 | 둘 중 하나가 FallZ 아래로 가면 **둘 다 플레이어의 마지막 진입 스테이지 시작점**으로 복귀. AI가 먼저 간 방으로 기준 변경 안 됨. 두 캐릭터 분리 착지, 이동 정지, 문/레버 상태·경험 유지 |
| 10 | 출구에 사람만 / AI만 / 둘 다 / 나갔다 재진입 / 새 Play | 하나만으로 클리어 없음. 지정 AIController 소유 동료와 플레이어 원점이 동시에 ClearBounds 안이면 1회 문구·페이드. 같은 Play 재진입 중복 없음, ResetClear/새 Play 후 재시험 가능 |

낙하 사전 설정: RespawnManager.Companion, 각 PuzzleContextVolume의 PlayerRespawnPoint/AIRespawnPoint, 안전한 바닥의 서로 떨어진 TargetPoint 확인. `FallZ`는 바닥보다 낮고 Kill Z보다 높게 둔다. 클리어는 ClearZone.Companion 지정, Bounds의 Z가 두 Pawn의 원점을 포함해야 한다. 플레이어 참조를 비우면 로컬 Player 0을 사용한다.

## 6. 관찰·기억·AI 협동 대조 시험

1. AI는 첫 방에 두고 사람만 다음 방에 들어간다. 다음 방 장치의 현재 상태/풀이가 AI 관측에 새로 공개되면 실패. AI가 다음 방에 실제 들어간 뒤에는 새 상태가 보여야 한다.
2. AI가 방 밖으로 나가면 그 방의 객체는 현재 관찰에서 빠지고, 이전에 직접 본 내용은 과거 기억으로 남아야 한다. 과거 기록을 현재 실행 허가로 쓰지 않아야 한다.
3. 관찰 대상은 현재 Volume의 `Observation.Kind.*` 태그 객체와 관련 Pawn 기준이다. 배경 메시/무태그 장치가 모두 유출되지 않는지 확인한다. Kind 태그 제거→현재 관찰 중단→복원/재진입 후 다시 관찰을 별도 시험 환경에서 확인한다.
4. “네 쪽 노란 레버를 당겨줘” → 실제 접근·1회 조작·결과 일치. 같은 부탁을 판단 중/이동 중/완료 직후 각각 반복해 중복 조작이 없는지 확인한다. 명시적 “한 번 더 당겨”는 별도 재조작으로 구분한다.
5. 이동 중 “아니, 주황 레버 말고 노란 레버”와 “그만, 취소해”를 각각 시험한다. 이전 대상 실행이 남지 않는지 실제 이동·장치·로그를 함께 확인한다.
6. “문이 열렸어?”, “응”, “내가 당길게”, “아직 당기지 마”는 각각 정보 질문·맞장구·사람 역할·금지 조건으로 판정하며 불필요한 AI 조작을 하지 않아야 한다.
7. 끊긴 길 건너편 레버 요청은 현재 접근 불가 근거로 설명하고, 다리 연결 후 같은 대상 접근을 재평가해야 한다. 이미 사용한 가까운 레버를 대신 다시 당기면 실패.
8. 양쪽 노랑 개방 후 다음 구역으로 이동, 긴 연결 복도를 포함해 AI의 실제 다음 Volume 진입까지 확인한다. 문 닫힘·취소·리스폰 시 오래된 이동이 이어지지 않아야 한다.
9. 이전 방 경험을 물은 뒤 새로운 색/상태에서는 관찰과 가설을 구분하는지 확인한다. 세션 내 기억과 새 Play의 기억 초기화도 구분한다.

개발 재현 문장 외에 표현·대상·상태·순서를 바꾼 미사용 사례를 실행 전에 정한다. 결과를 보고 수정에 쓴 사례는 별도 검증으로 재사용하지 않는다. 실패는 전사 → 대화/의도 → 행동 계획 → 계약/실행 → 물리/관측 중 어느 구간인지 원시 기록으로 나눈다.

## 7. 음성·TV·종료

- 인사 → 짧은 요청 → 긴 요청 → AI 발화 도중 끼어들기 → 정정/취소 → 재요청. 실제 전사·자막·들린 음성·행동 결과가 대응하는지 확인한다.
- AI가 실행 전에 도착/완료했다고 말하지 않는지, 같은 확인 질문이 반복되거나 긴 침묵 후 오래된 요청이 실행되지 않는지 확인한다. 요청→최초 응답, 요청→이동 시작, 조작→완료 안내 시간을 따로 기록한다.
- 음소거 때 입력만 중단되고 출력은 들리는지 확인한다. 음성 종료 시 마이크/재생이 멈추고, 재연결·PIE Stop/Play 후 이전 요청이 되살아나지 않아야 한다.
- TV 표정/입 움직임은 음성 재생과 대응하고 발화 종료 후 입이 멈춰야 한다. 이미 수정된 PNG를 임의로 덮어쓰지 않는다.
- `stat unit`로 첫 방/다음 방/리프트 동승의 Frame/Game/Draw/GPU를 같은 조건에서 기록한다. `[PuzzleObservationPerf]`와 함께 비교하고 수치 목표는 실행 전에 정한다.

## 8. 별도 7스테이지 자동 실험

```powershell
Set-Location 'D:\Unreal Projects\CapstoneDesign'
.\Run-SevenStageTest.ps1 -ApiKeyFile 'C:\실제경로\GPTliveKey.txt' -Preflight
.\Run-SevenStageTest.ps1 -ApiKeyFile 'C:\실제경로\GPTliveKey.txt'
```

실제 엔진·모델을 쓰는 별도 실험이다. Preflight도 엔진/모델 설정을 초기화하므로 오프라인 무결성 검사와 다르다. 기본 경로는 UE_5.8이며 wrapper에는 EngineRoot 옵션이 없다. 다른 엔진 경로라면 하위 MJS의 `--editor=...` 옵션을 확인한다.

시험기는 전사 이후 텍스트를 주입하고 사람 위치·장치 조작·스테이지 조건을 fixture로 보조한다. `report.ok`는 스테이지 실행 완료 기준이므로 자연어 답변 정확도·자율 전체 클리어·마이크/청취 성공으로 보고하지 않는다. 질문별 responses/execution/outcome과 fixture_inputs를 읽고 기대 결과와 따로 대조한다. `-DisableAMem` 비교는 동일 맵/모델/입력 조건에서 별도 출력 폴더로 기록한다.

## 9. 결과 보관과 우선순위

- 우선순위: 에셋 로드/BP Compile → 기본 기믹 → 낙하/클리어 → 관찰 경계 → AI/취소 → 음성 장시간 협동.
- 엔진 원본: `Saved/Logs/CapstoneDesign.log`; 통합 진단: `Saved/GameplayDiagnostics`; 7스테이지: `Saved/AutomatedSevenStages/<회차>/report.json`, `unreal.log`, diagnostics.
- 회차마다 커밋·미커밋 여부·맵/중요 BP 해시·모델 설정·입력·기대값·실제값·실패 지점을 기록한다. UI의 성공 문구만으로 성공 판정하지 않는다.
- Saved는 덮어쓸 수 있으므로 보고에 쓸 선별 로그/해시/이미지는 장기 문서 근거로 복사한다. 키/.env/불필요한 녹음·대화는 제외한다. 현재 형제 문서 폴더 부재로 이번 안내는 이 위치에 보관했다.

## 이번에 직접 실행한 결과

- `npm run test:interface`: **31/31 통과**.
- `npm run test:cooperative:inputs`: **18개 고정 입력 묶음 무결성 통과**(35 JSON 사례 + 합성 WAV 14개 및 전사).
- 최초 제한 환경의 `npm test`: 로컬 소켓 `EACCES`와 상태 수신 timeout을 포함한 실패가 나왔으며 종료 대기가 남아 이번에 시작한 원래 시험 프로세스만 종료했다. 전체 최종 집계가 없는 이 실행에 통과 수를 부여하지 않는다.
- 실패 파일 3개 제한 환경 재검사: **28/33 통과, 5 실패**. `NodeFailureDiagnosis.log`에 원문 보관. 이 중 3개는 직접 `connect EACCES 127.0.0.1`, 2개는 상태 수신 timeout이다.
- 로컬 접속 제한 밖에서 `node --test --test-force-exit test/*.test.mjs`: **809/809 통과**, 실패/취소/생략 0, 약 66.1초. `NodeTests.log` 보관. 이 재실행에서 기존 5개 실패도 모두 통과했다. `--test-force-exit`를 사용했으므로 열린 핸들이 전혀 없는 자연 종료까지 검증한 결과로 해석하지 않는다.
- `git diff --check`: 통과. 이 명령은 untracked 신규 문서의 내용 검증을 대신하지 않는다.
- Unreal 자동화·실제 API/엔진 협동·Blueprint 핀·마이크/청취·패키징 실행은 **이번 미실행**. 위 절차의 후속 시험 대상이다.
