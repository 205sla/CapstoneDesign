# 준영 트랙에 TV 헤드 적용하기 — 2026-11-12

전달 대상은 `SJY-RuleBase`다. LYH 조정기 전체를 병합하지 않고, SJY 기준 `ecbe1530d9ba9181c133421da40ad2c6d9922b99` 위에 만든 **SJY 전용 TV 헤드 커밋**을 적용한다. 공통 외형·표정 기능과 SJY Realtime 이벤트 연결이 함께 들어 있다.

## 전달할 파일

`SJY-TVHead-20261112.zip`에는 Git bundle, 해당 커밋이 추가한 Git LFS 객체, 적용 스크립트, 해시 manifest가 들어 있다. Git bundle만으로는 LFS 모델·텍스처가 전달되지 않으므로 zip 전체를 전달한다. API 키, `.env`, 녹음, `Saved`, `Binaries`, `Intermediate`, `node_modules`는 포함하지 않는다. 원격 게시가 아닌 로컬 전달 패키지다.

## 적용

Unreal을 종료한 상태에서 zip을 풀고 PowerShell에서 실행한다. 본인 저장소 경로만 바꾼다.

```powershell
./Apply-SJY-TVHead.ps1 -Repository 'C:\프로젝트\CapstoneDesign' -BaseRef 'origin/SJY-RuleBase'
```

스크립트는 원래 체크아웃을 건드리지 않고 별도 작업 폴더/브랜치를 만든다. 기본 브랜치는 `codex/sjy-tv-head-20261112`다. 파일·LFS 해시를 검사하고 bundle을 가져온 뒤 TV 기능 커밋 하나를 cherry-pick한다. 설치된 Git LFS가 필요하다. 기준 커밋이 없다면 먼저 `git fetch origin`으로 가져온다. 최신 SJY 코드와 충돌하면 새 작업 폴더에서 충돌을 해결한다. 자동 덮어쓰기·reset·push는 하지 않는다. 이미 같은 이름의 폴더/브랜치가 있으면 `-WorktreePath`와 `-Branch`로 새 이름을 지정한다.

적용 후 스크립트가 출력한 새 작업 폴더에서:

```powershell
git lfs checkout
Push-Location LiveDemo
npm ci
npm test
Pop-Location

& 'C:\Program Files\Epic Games\UE_5.8\Engine\Build\BatchFiles\Build.bat' CapstoneDesignEditor Win64 Development "$(Get-Location)\CapstoneDesign.uproject" -WaitMutex

./LiveDemo/scripts/run-coordinator-editor.ps1 -Map /Game/Maps/LV_ProceduralCoop -CooperativePlay -DialogueBackend realtime_roles -ActionBackend openai -ApiActionModel gpt-6.1-terra -ApiActionReasoning high -ProceduralSeed 42 -ApiKeyFile 'C:\본인경로\gpt-live-api-key.txt'
```

검증 환경은 UE 5.8.3, Node 22.17 이상이다. 엔진 설치 경로가 다르면 위 빌드 경로와 실행기의 `-EngineRoot`를 바꾼다. 키는 본인 계정의 로컬 파일을 사용한다. `-TypedVoice`를 추가하면 마이크 대신 기존 합성 음성 입력 UI를 사용한다. 모델/맵 선택은 재현 프로필이며 TV 기능의 필수 고정값은 아니다.

## 확인할 동작

- Play 후 동료 머리가 CRT TV로 표시된다. 게임 행동과 충돌·내비게이션은 기존 SJY 동작을 유지한다.
- AI가 실제 말할 때는 AI 대사 표정이 우선한다. AI가 조용할 때는 사람 말의 중간/최종 전사에 듣는 표정으로 반응한다.
- `TV_HEAD_EXPRESSIONS=1`이 실행기 기본값이다. 원래 머리로 되돌리려면 `PuzzleLabAIBridge.bUseTVHead=false`, 분석만 끄려면 환경 변수 `TV_HEAD_EXPRESSIONS=0`을 쓴다.
- 이미 만든 Unreal `.uasset`이 포함되므로 Blender 재모델링·FBX 재임포트는 필요 없다. 메시가 다른 캐릭터면 `neck_02` 부착과 `head` 본 숨김, 상대 변환을 확인해야 한다.

## 포함 범위와 주의점

`Plugins/TVHeadExpressions`만 복사해서는 음성 연동이 완성되지 않는다. `GPTLiveBridge` 재생 이벤트, `PuzzleLabAIBridge` 부착, 빌드/플러그인/cook 설정, `LiveDemo/src/expressions`, native controller 및 **SJY native-realtime-session의 item ID별 연결**도 필요하다. 패키지 커밋에 이 변경을 함께 담았다.

이 PC의 기능 브랜치에서 Node 636개, UE 빌드, 짧은 실제 Realtime/표정/엔진 전환을 검증했다. 다른 PC와 패키지 빌드는 별도 확인 대상이다. **긴 Realtime 답변이 기존 Unreal 5초 음성 큐 상한에 걸려 끊기는 제한은 남아 있다.** LYH Live의 원음·자막 불일치 분석은 별도이며, SJY 문제가 해결됐다는 뜻이 아니다. 상세 근거는 [검증 기록](TV_HEAD_TEST_RESULTS.md), [구조와 실행](TV_HEAD_EXPRESSIONS.md)에 있다.
