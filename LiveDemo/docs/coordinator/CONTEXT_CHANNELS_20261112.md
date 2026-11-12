# LYH 장치 상태·공간 정보 분리와 다른 맵 적용

2026-11-12. 작업 브랜치 `LYH-CoopAgent`, 폴더 `.worktrees/procedural-coop-20261103`, 기준 HEAD `8ff984063a0e8d4f7e07d18da80adec5e31c8431`. 이번 변경은 대화 AI에 보내는 읽기 전용 관측 전달이다. 행동 AI·실행 권한·TV 표정·C++ 음성 재생은 변경하지 않았다. SJY에 트랙 전체를 병합하지 않는다.

**게시 후속:** 사용자 요청으로 현재 LYH 구현을 커밋·게시하는 범위와 별도 로컬 변경은 [게시 안내](LYH_PUBLICATION_20261112.md)를 따른다. 아래 실험 수치와 한계는 유지한다.

## 관측한 실패와 수정 범위

20:57 사람 시험에서 카메라 방향만 바뀌어도 전체 맵의 동일성 판정이 달라졌다. 첫 두 전체 상태의 차이는 카메라·방위 15개 필드였고, 첫 공간 변경분만 2,913바이트/10조각이었다. 전체 전송과 complete의 수신 확인(ACK)이 5초 유효기간과 경합해 상태 만료 9회, game_context 전달 417개가 발생했다. 앞선 읽기/ACK 분리 수정만으로는 해결되지 않은 조건이다.

이제 문·레버 상태와 위치·방향을 **서로 다른 내용, 전송 묶음, ACK, 유효기간, 무효화 상태**로 관리한다. 위치가 변하거나 공간 전달이 실패해도 동일한 새 엔진 관측으로 장치 상태를 계속 검증할 수 있다. 상태를 더 오래 믿도록 유효기간을 늘린 수정이 아니다. 음성 생성의 모든 누락 원인을 해결했다고 판단하지 않는다.

## 코드와 역할

| 파일 | 책임 |
|---|---|
| [dialogue-game-context.mjs](../../src/coordinator/dialogue-game-context.mjs) | 검증된 엔진 관측 읽기, 상태 full/delta 전송, 범위 번호 발급, 전역 무효화 |
| [dialogue-context-layers.mjs](../../src/coordinator/dialogue-context-layers.mjs) | 기존 대화용 사실을 상태/공간으로 분리, 명시적인 ref 연결, 수치 토큰을 끊지 않는 공간 조각화 |
| [dialogue-spatial-context.mjs](../../src/coordinator/dialogue-spatial-context.mjs) | 최신 공간 관측 하나만 유지, 독립 ACK·만료·재시도·늦은 ACK 차단 |
| [game-live.ko.txt](../../prompts/game-live.ko.txt) | 두 채널 결합·대체·무효화·방위 해석 지침 |
| [context-stream-decoder.mjs](../../scripts/context-stream-decoder.mjs) | 시험·로그 분석용 수신 본문 재구성. 모델의 이해나 실제 ACK를 대신 판정하지 않음 |

`dialogueGameFacts()`의 기존 결합 형태와 행동 AI의 `spatialFacts()`는 유지한다. 분리는 대화용 전송 직전에 수행한다. 지도명·발화·특정 레버 이름에 맞춘 새 예외는 없다.

## 전달 계약

| 채널 | 내용 | 변경·실패 시 동작 |
|---|---|---|
| `game_context` | 객체 id/ref/label/kind/visibility/state, 공개 역할·관계, 허용 후보, 실행 유휴 여부, 좌표계, 공간 단위·주체 id/role | 바뀐 필드만 delta. 구조·범위 변경 또는 무효화 후에는 full |
| `game_spatial` | 좌표, 사람 기준 거리/좌우/전후, 주체의 측정 여부·이동 여부·방향 출처, 거리/높이차/방위 | 매번 공간 전체를 교체. 공간 delta 사슬 없음 |

두 채널은 각각 `[채널 번호 i/n]` 조각 뒤 `[채널 번호 complete]`를 보낸다. 한 조각짜리 공간 관측과 작은 상태 delta는 complete 다음 줄에 JSON이 바로 붙는다. 조각은 모두 ACK된 뒤 complete를 보낸다. 채널별 번호는 독립이다. `game_context`의 기존 `{base,changes}`에서 `state`는 객체의 state 전체를 대체하므로 삭제한 키가 남지 않고 `false`도 보존된다.

공간은 상태의 **명시적인 ref 값**으로 연결한다. 배열에서 몇 번째인지 모델에게 세게 하지 않는다. 예시에서 문은 객체 ref=0, 사람은 객체 ref=1이면서 공간 주체 ref=0이다. 객체 번호와 주체 번호는 다른 사전이다.

```json
{
  "scope": 7,
  "objects": [
    {"ref": 0, "id": "gate_a", "label": "회색 문", "kind": "door", "visibility": "visible", "state": {"open": false}},
    {"ref": 1, "id": "player_1", "label": "사람", "kind": "character", "visibility": "visible", "state": {"role": "player"}}
  ],
  "spatial_schema": {"subjects": [{"ref": 0, "id": "player_1", "role": "player"}]}
}
```

위 예시는 연결 부분만 발췌했다. 실제 full에는 map·coordinate_frame·available_actions와 거리/방위 의미가 포함된다. 대응하는 공간 예시는 다음과 같다.

```json
{
  "scope": 7, "format": "refs_v1",
  "positions": [[0, 300, 0, 0], [1, 0, 0, 0]],
  "views": [[0, 3, 0, 3]],
  "subjects": [[0, true, false, "player_camera", "camera_eye"]],
  "relations": [[0, [[0, 3, 0, 0]]]]
}
```

| 행 | 순서·의미 |
|---|---|
| `positions` | `[객체 ref, x, y, z]`. 원래 coordinate_frame의 단위 유지. cm를 m로 오인하지 않음 |
| `views` | `[객체 ref, player_distance_m, player_right_m, player_forward_m]`. 기존 사람 시점 관측 그대로 |
| `subjects` | `[주체 ref, heading_known, moving, heading_source, bearing_origin]` |
| `relations` | `[대상 객체 ref, [[주체 ref, distance_m, vertical_offset_m, bearing_deg], …]]` |

거리=폰 기준 높이 포함 3차원 직선거리, 높이차=대상이 폰보다 위면 양수, 방위=0도 앞/양수 오른쪽/음수 왼쪽이다. AI는 몸 방향, 사람은 카메라 방향이며 `null`은 미측정이다. 경로 길이·가시성·도달/조작 성공으로 바꾸지 않는다. 기존 좌표/방위 정밀도를 추가로 낮추지 않았고 공개값의 왕복 복원을 검사한다.

## 수명·범위·용량

- 기본 관측 유효기간은 두 채널 모두 **5초**, 읽기는 최대 **2초 간격**이다. 유효기간은 `observed_at`에서 계산한다. ACK 시각으로 늘리지 않는다. 같은 채널 내용과 같은 새 엔진 관측이 확인된 경우에만 로컬 갱신한다. heartbeat를 모델에게 보내지 않는다.
- 상태 full마다 단조 증가하는 작은 `scope` 번호를 발급한다. 같은 객체가 다시 나타나거나 무효화 후 같은 맵으로 복구해도 이전 공간과 결합되지 않는다. 로컬 catalog 해시는 맵 인스턴스·관측자·관측 세션·공개 구역·좌표계·객체 사전/가시성·주체 id/role을 포함한다. 해시는 모델 본문으로 보내지 않는다.
- 객체/범위 변경, 관측 읽기 실패, 연결 해제는 늦은 전송 완료가 이전 범위를 복구하지 못하도록 막는다. `game_context unavailable`은 두 채널 모두 무효화한다. `game_spatial unavailable`은 공간만 무효화하므로 문 상태 질문에는 유효한 상태로 답할 수 있다.
- 방향 측정 여부·출처가 사라지는 것도 공간 변화다. 이것만으로 장치 상태를 다시 전송하거나 전역 무효화하지 않는다.
- 상태를 먼저 보내고, 공간은 유효한 상태와 같은 scope일 때만 시작한다. 전송 중에도 관측은 계속 읽고 각 채널은 최신 대기값 하나만 유지한다. 공간 전송이 진행 중이어도 상태 전송을 시작할 수 있다.
- 조각 본문은 320바이트, 전체 메시지는 기존 400바이트 제한을 지킨다. 상태는 최대 24조각, 공간은 최대 **5조각(1,600바이트 이하이되 토큰 경계 때문에 더 작을 수 있음)**이다. 공간은 수치·문자열 토큰을 조각 사이에서 나누지 않는다.
- 공간 전송은 최대 크기 상태 전달 25개를 수용할 여유가 있을 때 시작한다. 일반 append 31개와 전역 무효화용 예약 슬롯 1개를 유지한다. 공간 무효화는 일반 슬롯을 사용하고, 전역 무효화 예약 슬롯을 선점하지 않는다. 거절/시간 초과/예외는 수신 성공으로 세지 않고 재시도한다.
- 공간 크기 초과는 `dialogue_spatial_context_too_large`로 드러내며 상태는 유지한다. 임의 객체 절삭이나 범위 확대를 하지 않는다. 큰 맵은 관측 공개 구역을 적절히 구성하거나 별도의 전달 계약 확장을 설계해야 한다.

이 채널은 현재 관측 전달이다. 짧은 true→false가 다음 관측 전에 지나가면 모든 전이를 보존하는 사건 로그가 아니다. 대화 모델은 수 초 전의 유효한 공간을 받을 수도 있으므로 빠른 회전 중의 순간 방향 정확도를 보장하지 않는다. 행동 AI는 별도로 최신 원본 관측과 실행 계약을 사용한다.

## 다른 맵에 적용하는 순서

1. 이 LYH 코드와 프롬프트를 함께 사용한다. 관측 어댑터가 [observation 계약](../../src/coordinator/contracts.mjs)을 만족하는지 검사한다. 채널 이름만 바꾸거나 프롬프트만 복사하면 안 된다.
2. `known_objects`에는 관측자에게 실제 공개된 대상만 넣는다. id는 해당 수명 동안 안정적으로 유지하고 label/kind/visibility를 정확히 채운다. remembered를 현재 visible로 바꾸지 않는다. 다른 구역의 전체 레벨 데이터를 편의상 공개하지 않는다.
3. 위치는 `position`, 사람 시점 값은 `view_context`, 측정한 방향은 `spatial_subjects`에 넣는다. 좌표·카메라 값을 임의의 `state` 키에 중복 넣으면 다시 상태를 자주 바꾸게 된다. 사용자 정의 state 키를 이름 패턴으로 자동 삭제하지 않으므로 어댑터에서 의미를 분리한다.
4. 문·레버·조건 등 공개 상태는 `state`의 명시적인 값으로 전달한다. false·키 삭제·닫힘·잠금 재설정도 전달한다. 게임 고유 속성을 공통 공개 의미로 바꾸는 작업은 맵 어댑터 책임이다. 이번 분리 모듈에 장치 이름 예외를 추가하지 않는다.
5. 공간 주체는 공개된 사람 또는 허용된 AI 자신만 지정한다. 원래 계약의 forward는 정규화된 수평 벡터다. 방향 미측정은 **forward / direction_origin / heading_source 세 필드를 모두 null**로 전달한다. 카메라 정보를 AI 몸 방향으로 대신 쓰지 않는다.
6. per-agent 맵은 `agent_context`의 관측 세션·active_scope_ids를 실제 엔진 값으로 채운다. 구역 이동/재입장과 맵 재시작을 시험한다. `available_actions`·guard·실행 권한은 기존 행동 경계를 유지한다.
7. 아래 시험과 새 맵의 실제 사람 시험을 한다. 정지→회전→이동 중 상태 true/false→대상 제거→구역 재입장→방향 미측정→연결 해제를 포함한다. 공개 객체가 많을 때 공간 크기 한계를 함께 검사한다.
8. 실행 중인 Node 서버는 재시작하고 새 음성 세션을 연결한다. 파일 교체만으로 이미 열린 세션의 프롬프트가 바뀌지 않는다. C++ 변경이 없어 이 기능 자체 때문에 Unreal 재빌드는 필요 없다.

SJY로 옮길 경우 두 트랙 전체를 병합하지 말고 위 3개 문맥 모듈·프롬프트·진단·해당 시험의 의존성을 검토해 이식한다. SJY의 어댑터 ACK/용량 계약과 기존 음성 큐 문제는 별도 검증 대상이다. 이번 작업은 SJY 적용 완료를 뜻하지 않는다.

## 검사와 재현

개발 폴더의 `LiveDemo`에서:

```powershell
npm test
npm run test:interface
node --test test/coordinator-context-channels.test.mjs test/coordinator-context-layers.test.mjs
node scripts/test-game-context.mjs --run=channels-new-map-check
```

마지막 명령은 실제 `LV_Kyungmin` 테스트 인스턴스를 시작·종료하며 Live ACK는 모의다. 다른 맵 검증 완료로 세지 않는다. 로그 분석기는 기존 combined payload 파일에 다음처럼 적용한다.

```powershell
node scripts/replay-context-payloads.mjs --input=../Saved/HumanVoiceReview_20261112_205723/context-payloads.json --output=../Saved/replay-new.json
```

이는 녹화 당시의 **전송 시도 payload** 복원 검사이며 누락된 중간 관측·ACK 지연·음성을 재현하지 않는다. 25개 payload를 복원했을 때 상태의 연속 변경은 6번, 공간은 24번이며 25개 모두 공개값이 원본과 같았다. 첫 공간은 본문 약 630바이트/2조각이고 같은 위치 변화 때문에 상태를 반복 전송할 필요가 없었다. 실제 전송 수와 이 계산값을 혼동하지 않는다.

실제 Live의 합성 음성 시험(유료)은 다음 도구를 사용한다. 키 내용은 출력하지 않는다. 결과 폴더는 매회 새로 지정한다.

```powershell
node scripts/test-live-context-audio.mjs --condition=product-after --motion --dynamic --context-start-ms=1000 --fixture=../Saved/LiveContextFix_20261112/reading-fixture-heldout --key-file=C:/tmp/gpt-live-api-key.txt --output=../Saved/new-motion-trial
node scripts/prepare-context-probe.mjs --output=../Saved/new-probe-fixture
node scripts/test-live-context-audio.mjs --condition=product-after --motion --dynamic --protocol-probe --context-start-ms=1000 --fixture=../Saved/new-probe-fixture --key-file=C:/tmp/gpt-live-api-key.txt --output=../Saved/new-probe-trial
```

고정 낭독 비교는 음성 생성 중의 문맥 부하 시험이고, protocol probe는 제품 프롬프트의 문 상태·사람 기준 방향·미확인 답변 시험이다. 두 시험 모두 Unreal/행동 AI/표정 AI와 사용자 마이크는 제외한다. 실제 사람 종단 시험과 구분한다.

## 진단 확인

`/api/game/status`의 `dialogue.game_context.status`는 장치 상태, 그 아래 `spatial.status`는 공간 상태다. 각각 `observed_at`, `observation_revision`, `error`, `invalidation_accepted`를 확인한다. `game_context.accepted`와 `game_spatial.accepted`는 ACK된 전달이며 모델 답변 품질의 합격 판정이 아니다. 만료/범위 변경/크기 초과는 각 채널의 `.unavailable`에 기록한다. 새 두 모듈도 시작 시 소스 해시에 포함된다.

## 검증 결과와 자문

실행 결과·회차별 제한은 아래 후속 결과 절과 학기 기록에 보관한다. 원본은 `Saved/ContextChannels_20261112/`, 장기 보관은 학기 문서의 `진행기록/20261112_LYH상태전달음성수정/근거/context-channels/`다.

Claude Code의 실제 `claude-opus-5-5`, 요청 `--effort xhigh`로 도구/MCP 없는 자문을 받았다. 사용자 허용 범위의 선택 코드·진단·설계만 제공했고 키·사용자 녹음은 제공하지 않았다. 독립 수명, 명시적 ref, 복구마다 새 scope, 방향 출처의 공간 분리, 예약 슬롯 우선순위, 예외 재시도를 직접 검증해 반영했다. TTL 완화·추가 양자화·정적 좌표를 상태로 되돌리는 제안은 반영하지 않았다. 제시된 수직 forward 문제는 현재 원본 계약의 수평 벡터 검증에서 이미 거부된다. 기존 행동용 spatialPolicy는 같은 원본 관측에 쓰이므로 바꾸지 않았다. 자문을 최종 코드 승인으로 표현하지 않는다.

### 2026-11-12 실행 결과

| 구분 | 결과와 범위 |
|---|---|
| 수정 전 실패 재현 | 새 채널 회귀 5/5 실패. 첫 시험은 실제 원인인 카메라 변화+느린 상태 ACK의 만료를 재현. 나머지는 새 계약 부재를 확인 |
| 최종 결정적 검사 | 관련 53/53, 전체 Node **635/635**, 인터페이스 **31/31**. 서로 겹치는 수치이므로 합산하지 않음 |
| 별도 맵 fixture | 사전 조건을 정한 orbital_workshop의 회전·화물 이동·true/false, garden_gate의 대상 제거·미측정 방향을 첫 실행에서 통과. 합성 맵이며 실제 신규 Unreal 맵 통합 성과가 아님. 이후 방향 출처 분리 검증에 재사용한 사례는 개발 사례로 분류 |
| 실제 Unreal 5.8.3 | 최종 소스로 LV_Kyungmin 초기 관측·조각/complete·시점 변경·발판 접촉·문 열림·종료 **6/6**. Live ACK 모의, 새 사람 마이크 시험 아님 |
| 20:57 payload 복원 | 25/25 값 보존, 연속 상태 변경 6회/공간 24회. 불완전한 시계열의 오프라인 payload 검사 |
| 실제 Live 연속 움직임 | 수정 전 **268개/상태 만료13회** → 최종 **111개/상태 만료0회·공간 만료0회**. 최종 상태 전송7개=full1회+delta2회, 공간104개=수신 완료34회+종료 시 미완료 조각 포함. 문 false→true→false 보존 |

Live 조건은 동일 합성 요청/낭독문, 70초, 연속 회전·사람 이동·화물 이동, 28초 열림/40초 닫힘, 관측 시작1초다. 중간 수정본은112개였고 방향 출처까지 공간으로 옮긴 최종본은111개다. 각 조건 한 번인 탐색 비교이며 서버 부하·생성 난수 등을 통제한 반복 성능 측정은 아니다. 전송량 약59% 감소는 이 조건의 측정치다.

종료 시 아직 처리 중인 append 때문에 `session.close` 뒤 provider의 `context_injection_incomplete`가 수정 전10개·중간본1개·최종1개 발생했다. 회차별 오류는 보관된 `comparison-summary.json`에서 구분한다. **실행 중 오류와 종료 뒤 오류를 합쳐 음성 실패 원인으로 해석하지 않는다.** 입력 프레임 최대 지연은 약15~17ms였다.

### 남은 실패 — 전달 성공과 답변 성공을 구분

- 최종 낭독에서 다시 읽기와 문맥처럼 보이는 자막 조각이 발생했다. 수신 PCM의 두 로컬 Whisper 전사에도 일부 단어 차이가 남았다. 문자열 유사도가 수정 전 .737/.764에서 최종 .955/.959로 높아졌어도, 반복 발화와 과제 불이행 때문에 자연스러운 음성 개선·누락 해결로 판정하지 않는다. 두 ASR은 같은 Whisper 계열이다.
- 실제 제품 프롬프트의 정보 질문 시험에서 문 상태 변경은 전달됐지만 좌우 기준 혼동과 **heading 미측정 뒤 방향 단정**이 남았다. 1초 주입 시험뿐 아니라 첫 질문 뒤18초에 주입한 시험에서도 미측정 방향을 “오른쪽”이라고 했다. 후자는 첫 관측 전에 닫힘을 단정하고 제공되지 않은 레버 연결도 추측했다. **대화 의미 정확도 전체 실패**로 기록한다. 이미 전달된 상태/공간의 정확한 ref·null과 모델의 실제 발언은 다른 검사다.
- 첫 probe의 null forward와 non-null origin/source 조합은 시험 입력 오류였으며 기존 `invalid_spatial_heading` 검증이 올바르게 거부했다. 그 실패도 보관하고 유효한 세 필드 null 입력으로 다시 시험했다. 이 fixture 수정 때문에 검증기를 완화하지 않았다.
- 새로운 사람 마이크+게임 전체 재시험, 긴 세션의 맥락 유지, 많은 공개 대상에서 공간 용량, 빠른 회전 중 안내의 시의성은 후속이다. 방향 답변 문제를 특정 문장 규칙이나 관측/자막 숨김으로 덮지 않았다.

이번 결과는 **위치 변화 때문에 장치 상태 전달이 반복 만료되는 경로의 수정 완료**다. 자연스러운 대화·방향 답변·음성 누락의 완전 해결과 구분한다. 코드·문서만 로컬 수정했고 커밋·푸시·배포는 하지 않았다.
