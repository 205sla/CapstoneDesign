# 2026-10-15 Puzzle Lab 경로·발판·음성 누락 수정

> **동일 날짜 후속:** 전송 승인 후 실제 Live 재시험과 추가 C++/모델 입력 수정을 완료했다. [최신 결과](PUZZLE_LAB_VOICE_RETEST_20261015.md)를 따른다. 아래 승인 대기·C++ 미수정·219개 표기는 1차 기록 시점이며 그대로 보존한다.

버튼 이동 경로, 발판 관측/대상 선택/점유 해제, 음성 위임 누락 표현을 수정했다. **실제 Qwen·Unreal 로컬 시험 7/7, 외부 API 없는 전사 복구 시험 3/3, Node 219/219 및 최종 모델 경계 21/21, Unreal 자동 시험 5/5**를 확인했다. 실제 Live 재호출은 외부 게임 관측 전송의 자동 승인 검토에서 거절되어 사용자 승인 대기다. 따라서 수정 후 실제 음성 API 전체 경로가 통과했다고 표시하지 않는다.

기준 HEAD는 `cdc1b1521d555a9a9e23f49c98114d4017618539`, 기존 미커밋 작업 위 수정이다. UE 5.8.3 CL 58210709, 실제 `qwen/qwen3-4b-2507`(컨텍스트 8192), 실제 `/Game/Maps/LV_PuzzleLab`을 사용했다. 커밋·푸시 없음. AI는 대화 AI와 행동 AI 두 개이며 아래 대상 검사와 복구는 일반 코드다.

## 원인과 변경

| 문제 | 확인한 원인 | 수정 |
|---|---|---|
| 열린 문 너머 버튼으로 이동 불가 | 맵의 Recast RuntimeGeneration이 Static(0). 문 메시 이동 후에도 경로가 partial | 맵 인스턴스를 Dynamic(2)으로 변경. 문 충돌을 유지하고 이동망을 갱신. 부분 경로 허용으로 우회하지 않음 |
| 발판 둘과 마지막 문이 관측에 없음 | 자동 관측 Volume 2개 밖의 구역, 구역 사이 관측 공백 | 기존 구역 X/Y/Z 반경을 550/650/400 및 600/650/400cm로 확장하고 x=-2240에 650/650/400cm 발판 구역 추가. 관측 객체 6→9, occupy_plate 후보 2개 |
| 발판에서 내려와도 활성 상태가 남음 | BP_LabPlate EndOverlap의 OtherComp→캡슐 비교와 OtherActor→SetOccupant 입력 두 연결 누락 | 두 연결을 복구하고 Blueprint 컴파일·저장. 실제 Character 캡슐의 진입/이탈만 사용 |
| 발판 요청을 다른 대상/단순 이동으로 선택 | 긴 대상 ID와 label 대응, move_to/occupy_plate 의미가 모델 입력에서 불명확 | 후보마다 관측에서 가져온 target_label을 병기. 발판 진입+점유가 occupy_plate 한 행동임을 명시. 하나의 명시적 BP_ 이름과 다른 대상을 고르면 확인 질문으로 전환 |
| “작동시켜줘·기다려줘” 전사 뒤 위임 누락 | 복구 힌트에서 해당 어미·장치 동사가 빠짐. Live 도구 설명도 레버/버튼 누락 | 눌러/작동시켜/기다려와 줘/주세요 표현, 장치 동작 약속을 인식. 기존 제한 시간·전사 정정·동일 행동 AI의 admission→selection·중복 방지는 유지. Live 지침에 장치 상호작용과 행동별 완료 의미 추가 |

`PuzzleLabSetupCommandlet`은 기본 읽기 전용 감사이며 `-Configure`에서 위 맵과 BP_LabPlate만 저장한다. 알려진 기존 연결이 달라졌으면 덮어쓰지 않고 실패한다. 맵·발판·문 및 관련 코드의 수정 전 사본과 90파일 해시를 `Saved/PuzzleLabFix20261015/before/`, `before.json`에 보관했다. BP_LabDoor와 실행 브리지 C++는 이번 수정에서 변경하지 않았다.

## 직접 실행한 검증

`local-fix-04`: 실제 맵, 실제 로컬 Qwen, 실제 NPCCommandComponent 입력. NPC 순간 이동·장치 강제 상태 설정 없음.

1. 두 발판 관측과 occupy_plate 후보 존재.
2. 정확한 1초 대기 완료.
3. 레버 접근·한 번 상호작용·첫 문 조건 활성.
4. 문 열린 뒤 버튼까지 완전한 경로 생성.
5. 버튼 접근·누름·두 번째 문 활성 및 5초 타이머 이후 버튼 해제.
6. 버튼을 다시 누른 뒤 문을 지나 첫 발판으로 걸어가 실제 점유 확인.
7. 플레이어를 다른 발판에 시험 배치하면 마지막 문 조건 활성, 플레이어 이탈 시 해제. AI를 두 번째 발판으로 실제 이동시키면 첫 발판 해제·두 번째 발판 점유·문 조건 비활성.

마지막 항목의 플레이어 위치 이동은 시험 준비 입력이다. NPC는 실제 NavMesh를 따라 이동하고 발판은 실제 캡슐 오버랩 이벤트로 활성/해제된다. `occupy_plate` 완료는 브리지 내부의 실제 Occupants 집합과 물리 겹침을 모두 확인한다. 문 통과 전체 성공을 뜻하지 않는다.

`local-recovery-02`: **실제 Live/ASR가 아닌 합성 전사 재생**이다. 실제 DialogueAdapter에 위임 없는 전사 세 개를 입력하고 기본 복구 대기 후 같은 Qwen admission→selection 및 실제 Unreal 대기/레버/버튼 실행을 검증했다. 각 요청 이후 늦은 위임 이벤트를 넣어 중복 accepted가 없음을 확인했다. 외부 API·키는 사용하지 않았다.

`model-replay.json`: 실패 당시 실제 관측으로 첫 발판/두 번째 발판 요청을 각각 재판단해 정확한 occupy_plate 대상으로 선택함을 확인했다. 존재하지 않는 BP 이름은 모델이 다른 후보를 골라도 확인 질문으로 막힌다. 단일 명시적 BP 이름 검사이며 모든 자연어 지칭의 의미 정확성을 보장하는 검사는 아니다.

Node 전체 219개에는 누락된 네 표현이 행동 AI admission을 거치는지, 정보 질문·늦은 부정·중복 위임·대상 대체 방지 검사가 포함된다. 마지막 후보 설명 조정 후 영향받는 모델 경계 21개를 다시 통과했다. 네이티브 `Capstone.CausalDiscovery`는 성공 3+경고 포함 성공 2, 실패 0이다. 예상된 모호한 관측 구역 경고를 실패로 숨기지 않았다. Editor 빌드도 성공했다.

## 중간 실패와 범위

- `local-fix-01/02`: 시험 수집기가 Unreal Python에 노출되지 않은 메서드를 불러 중단. 공개 GameplayStatics/물리 겹침 조회로 수정했다. 제품 시험 성공으로 세지 않는다.
- `local-fix-03`: 경로·버튼은 통과했지만 Qwen이 다른 대상을 골라 새 검사에서 확인 질문으로 차단됐다. 후보 이름 병기와 발판 행동 설명 보완 후 `local-fix-04` 재통과. 후속 두 발판 항목의 timeout은 앞선 발판 미진입에 따른 실패다.
- `local-recovery-01`: 세 복구·중복 방지 검사는 통과했지만 시험 종료 시 잘못된 close 호출로 전체 실패. dispose로 수정하고 `local-recovery-02` 전체 재실행.
- `node-tests-01`: 샌드박스가 localhost 연결을 EACCES로 막은 회차. 권한 있는 `node-tests-02`에서 219개 전체 통과.
- 수정 후 실제 Live API 시험은 자동 승인 검토가 게임 관측의 외부 전송을 거절해 실행하지 않았다. 승인 후 새 회차로 재실행해야 한다. 기존 수정 전 Live 기록을 수정 후 검증으로 재사용하지 않는다.
- NullRHI, `-nosound -GPTLiveNoVoice` 시험이다. 사람 마이크·Unreal 스피커 재생·그래픽 외형·자유 발화 품질은 미검증이다. 기존 머티리얼 경고는 이번 기능 수정 범위가 아니다.

## 적용과 재현

맵과 Blueprint를 다시 열고 Play를 새로 시작한다. Node 서버도 재시작하고 음성을 새로 연결해야 프롬프트·복구 변경이 적용된다. 맵을 연 에디터의 오래된 메모리 상태로 저장해 수정본을 덮어쓰지 않도록 주의한다.

```powershell
node LiveDemo/scripts/test-puzzle-lab.mjs --run=<새-로컬회차>
node LiveDemo/scripts/test-puzzle-lab.mjs --run=<새-복구회차> --transcript-recovery
# 외부 전송 승인 후에만 실제 Live를 선택. 키 값 자체는 명령에 넣지 않는다.
node LiveDemo/scripts/test-puzzle-lab.mjs --run=<새-음성회차> --voice-only --key-file=<로컬키파일> --voice-cases=wait:wait,lever:interact,button:interact
# 위 명령에 --drop-delegations를 추가하면 실제 client 위임만 어댑터 앞에서 누락시킨다.
```

합성 WAV는 `Saved/PuzzleLabFix20261015/speech/`, 생성 원본은 같은 폴더의 `make-speech.ps1`이다. 시험 결과는 회차별 폴더에 저장한다. 실제 API 시험은 외부 전송과 이용 요금이 포함된다. 장치 5초 타이머를 임의로 늘리지 않았으므로 음성 발화·응답을 기다리다 문이 다시 닫힐 수 있다. 퍼즐의 플레이어 협력과 타이밍은 별도로 고려해야 한다.

[학기 기록·선별 근거·SHA-256](../../../../게임캡스톤디자인/진행기록/20261015_PuzzleLab오류수정/README.md). 수정 전 결과는 [이전 실제 시험](PUZZLE_LAB_TEST_20261015.md)에 그대로 보존한다.
