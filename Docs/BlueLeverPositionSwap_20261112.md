# 기존 파란 레버로 플레이어와 AI 위치 교환

2026-11-12 사용자 확정: 버튼을 누르면 플레이어와 AI의 위치만 교환한다. 별도 교환 장치·패드·두 사람 준비 절차를 제거한다.

## 연결

재빌드 전에 에디터에서 기존 `BP_BlueSwap` 배치 액터가 있으면 제거하고 레벨을 저장한 뒤, Content Browser의 `BP_BlueSwap` 자산도 삭제한다. 정리 도중 사용자가 이 BP와 LV_Test1016을 새로 저장한 것이 확인되어, 맵 참조를 끊지 않은 채 .uasset 파일만 강제 삭제하지 않았다. 기존 다른 레버 자산은 유지한다.

사용자 재빌드 후 기존 **BP_Lever_Blue**에 아래 연결만 추가한다. 별도 BP를 만들지 않는다.

1. BP_Lever_Blue에 `SwapAI` 변수 추가. 타입은 **Character Object Reference**, Instance Editable 체크.
2. 레벨에 배치한 해당 레버의 Details에서 Swap AI에 기존 AI 캐릭터를 지정한다.
3. 기존 PuzzleDevice 컴포넌트를 사용한다. Mode는 Toggle. 기존 E/CanUse/TryInteract는 유지한다.
4. Event BeginPlay에서 기존 부모 초기화도 유지하고, Device를 Target으로 `Bind Event to On State Changed`를 연결한다. 이미 이 이벤트를 처리하는 그래프가 있으면 그 이벤트에 실행을 이어 붙이고 중복 바인딩하지 않는다.
5. Event 핀의 Custom Event에서 Device의 `Get Last Interactor` → `Is Valid` 실행형을 거쳐 **Swap Player And AI**를 호출한다. AI Character 핀에 SwapAI를 연결한다. Is Valid 검사는 ResetDevice에서 발생하는 OFF를 사용자 조작과 구분한다.
6. 이벤트의 Active 값으로 Branch를 나누지 않는다. ON으로 바꾸든 OFF로 바꾸든, 성공한 레버 조작 한 번마다 한 번 교환한다.

```text
Device.OnStateChanged
    → Is Valid(Device.GetLastInteractor)
        Valid → Swap Player And AI(AI Character = SwapAI)
```

호출은 기존 Device가 상호작용을 수락한 후 이 경로 한 곳에만 연결한다. E 키 처리와 이벤트 양쪽에 중복 연결하면 두 번 교환돼 원위치로 돌아간다. Level BP의 같은 Device 이벤트에서 호출해도 되지만 BP와 Level BP 중 한 곳만 사용한다.

파란 레버의 기존 Color.Blue와 사용 권한을 유지한다. 누가 조작할 수 있는지는 기존 CanUse/조정기 권한 판정에 맡긴다. 둘 다 사용할 수 있게 하려는 경우에만 Use.Both로 설정한다. 이전 회전 장치·레벨 BP 회전 연결은 해제한다.

## 동작과 확인

- 플레이어는 로컬 Player Index 0의 Character, AI는 레벨에서 지정한 AIController 소유 Character다.
- 두 캐릭터의 현재 좌표만 맞바꾸고 각자의 방향은 유지한다. 기존 이동과 속도를 정리하고 관찰을 다시 수집한다.
- 패드·전원·준비·고정 바닥 조건은 없다. 위치는 스윕 없이 순간 이동한다. 별도 장애물/안전 착지 판정은 추가하지 않는다.
- Return Value는 실제 위치 교환 성공 여부다. 참조가 없거나 같은 캐릭터이거나 AI가 정상 소유되지 않았다면 false다.
- 시험: 레버 1회 조작 → 교환, 재조작 → 다시 교환, 다른 색 레버는 원래 기능 유지, ResetDevice로 리셋할 때는 교환하지 않음.

## 변경 기록

원인: 요청보다 넓은 패드/준비 협동 설계를 넣어 에디터 연결과 사용 절차가 불필요하게 복잡해졌다. 사용자 지시에 따라 BlueSwapMechanism.h/.cpp, BlueSwapTests.cpp, 기존 연결 안내를 삭제하고 PuzzleDeviceComponent에 추가했던 검사/초기화 코드를 원래 상태로 복구했다. 대체 기능은 PuzzleCharacterLibrary의 BP 호출 노드 하나다.

기존 사용자 BP 에셋 수정은 보존했다. 이번에 BP·맵 파일을 직접 수정하지 않았으며 실제 노드 연결은 위 순서로 사용자가 진행한다. 빌드·PIE는 실행하지 않는다. 통신 JSON/trace 포맷과 행동 모델 프롬프트는 변경하지 않는다.

검증: `npm run test:interface` 31/31 및 `git diff --check` 통과. 공통 PuzzleDeviceComponent는 Git 기준 원본과 차이가 없다. 새 C++ 빌드·실제 교환은 미검증이다.
