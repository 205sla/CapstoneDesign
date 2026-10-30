# GPT-Live → Unreal 한국어 음성 출력 데모

**2026-10-30 통합 기준:** 최신 GitHub·Azure 팀원 작업과 두 개인 작업 트리를 통합하고 하네스 F1–F6를 수정했다. 제품의 로컬 Whisper 실행을 온라인 `gpt-live-transcribe` 확정 전사로 교체했다. [현재 구조·적용·검증·남은 범위](docs/coordinator/MAIN_INTEGRATION_AND_TRANSCRIPTION_20261030.md). 아래 기록은 작성 시점의 이력이다.

**2026-09-30:** [게임 조정기와 대화 연결](docs/coordinator/README.md)을 추가했다. 기본 `COORDINATOR_MODE=off`는 기존 출력 데모, `mock`은 조정기 모의 시연, `unreal`은 팀원 게임·모델 어댑터 연결 모드다. [팀원 안내](docs/coordinator/INTEGRATION.md)와 [이번 검증 범위](docs/coordinator/TEST_RESULTS.md)를 구분해서 참고한다. 설치 엔진은 현재 5.8.3이며 아래 5.8.2 표는 이전 검증 기록이다.

**2026-09-21: 브라우저 없이 게임 안에서 쓰는 네이티브 UI·마이크·음성 재생을 추가했다. [엔진 안 실행 안내](NATIVE.md)와 [네이티브 검증 결과](NATIVE_TEST_RESULTS.md)를 먼저 참고한다.** 아래 WebRTC 안내는 남겨 둔 기존 브라우저 경로다. 두 경로를 동시에 음성 연결하지 않는다.

**2026-09-22: 게임 내부에 화면/콘솔 독립 잠금 버튼을 추가했다. 사용자의 실제 마이크와 API로 정상 출력·잠금 실패·해제 후 새 요청을 확인했다. 채널별 성공/실패를 AI가 설명하며, 최신 검증 범위는 [네이티브 검증 결과](NATIVE_TEST_RESULTS.md)를 따른다.**

네이티브 키 입력은 에디터 실행 중 메모리에만 유지한다. 음성 종료/재연결·PIE 재생에는 재입력하지 않아도 되며 **키 지우기** 또는 에디터 종료 시 제거한다. 디스크 저장은 하지 않는다. 아래 브라우저 경로의 연결별 재입력 정책과 구분한다.

기존 CapstoneDesign UE 5.8.2 프로젝트에 추가한 로컬 데모다. 음성 연결은 GPT-Live의 공식 WebRTC 예제를 사용하고, 예제의 웹 검색 도구를 `print_to_screen` 하나로 교체했다. 화면의 ‘콘솔’은 문자 출력이며 Unreal 콘솔 명령이나 운영체제 명령을 실행하지 않는다.

기존 WebRTC 경로의 검증 범위는 [TEST_RESULTS.md](TEST_RESULTS.md)에 보존했다. 해당 문서의 마이크 미검증 표기는 당시 브라우저 시험 기준이며 최신 네이티브 시험과 구분한다. [1분 시연 순서](DEMO.md)는 네이티브 잠금 실패 시연을 포함한다.

## 환경과 고정 버전

2026-09-17 KST 확인 기준이다.

| 항목 | 확인/사용 버전 |
| --- | --- |
| 기존 프로젝트 | `CapstoneDesign.uproject`, C++, EngineAssociation `5.8` |
| Unreal Engine | 5.8.2, changelist 56702186 |
| 설치된 엔진 계열 | 5.4, 5.5, 5.6, 5.7, 5.8; 이 데모는 5.8.2로 빌드 |
| Visual Studio | 2022 Community 17.14.29, 2026 Community 18.9.2 설치 |
| 실제 선택된 C++ 도구 | VS 2022 MSVC 14.44.35225, Windows SDK 10.0.22621.0 |
| Node.js / npm | 22.17.0 / 10.9.2 |
| OpenAI SDK | `openai@7.15.0` |
| 로컬 서버 | `express@5.2.1`, `ws@8.21.3` |
| 브라우저 시험 | `@playwright/test@1.63.0`, 설치된 Chrome 153.0.8010.48 |
| Live / Responses 모델 설정 | `gpt-live-1` / `gpt-5.6-terra` |

프로젝트 및 상위 경로에서 적용할 `AGENTS.md`는 발견되지 않았다. 시작 시 기존 Node 패키지와 OpenAI SDK가 없었다. 의존성은 `package.json`과 `package-lock.json`에 고정했다. 모델 접근 권한은 실제 프로젝트 API 키로 별도 확인해야 한다.

## 실행: 서버부터 화면 출력까지

### 1. 언리얼 빌드와 테스트 레벨

Unreal Editor와 이 프로젝트의 실행 중인 게임을 닫고, 프로젝트 루트에서 실행한다. 엔진 설치 경로가 다르면 `-EngineRoot`를 지정한다.

```powershell
powershell -ExecutionPolicy Bypass -File .\LiveDemo\scripts\build-unreal.ps1
```

플러그인을 빌드하고 `Content/LiveDemo/L_GPTLiveDemo.umap`을 준비한다. 레벨은 결과물에 포함되어 있으며, 생성 commandlet은 이미 있는 맵을 덮어쓰지 않는다. 기존 `L_Main`과 기본 시작 맵 설정은 보존한다.

1. `CapstoneDesign.uproject`를 연다.
2. Content Browser에서 `Content/LiveDemo/L_GPTLiveDemo`를 연다. 검은 배경의 빈 레벨이 정상이다.
3. World Outliner의 `GPTLivePrintBridge` Actor가 **하나** 있는지 확인한다. `PlayerStart`와 `DemoCamera`도 있다.
4. Details의 **GPT Live → Server Port** 기본값은 `3000`이다.
5. Window → Developer Tools → Output Log를 열고 `LogGPTLiveBridge`로 필터한다.
6. **Play → Selected Viewport** 또는 **New Editor Window (PIE)**를 선택해 실행한다. Simulate가 아닌 Play를 사용한다.

다른 빈 레벨을 사용할 경우 Place Actors에서 `GPTLivePrintBridge`를 찾아 하나만 배치하고 저장하면 된다. 검색되지 않으면 플러그인 빌드와 활성화를 확인한다. 다중 PIE 클라이언트와 서버 전용 실행은 데모 범위 밖이다. 화면이 없는 `-NullRHI`, Shipping/Test 빌드 또는 화면 디버그 메시지를 끈 상태에는 성공을 반환하지 않는다. 이 데모는 Editor/Development 실행용이다.

### 2. 로컬 Node 서버

별도 PowerShell을 열어 다음을 실행한다.

```powershell
cd C:\Users\young\prg\School\CapstoneDesign\LiveDemo
npm ci
npm start
```

[http://localhost:3000](http://localhost:3000)을 Chrome 또는 Edge로 연다. Node는 `127.0.0.1`에만 바인딩한다. 페이지의 Unreal 상태가 `연결됨 · Play 중`인지 확인한다. API 키가 없어도 **테스트 출력**은 사용할 수 있다.

서버 프로세스는 `api.openai.com`에 외부 연결할 수 있어야 한다. 외부 통신이 차단된 자동화 샌드박스에서 실행하면 로컬 페이지는 열려도 음성 연결은 실패한다. 이 경우 기존 서버를 종료하고 외부 통신이 허용된 일반 사용자 PowerShell에서 다시 실행한다. 관리자 권한, 방화벽 해제, `0.0.0.0` 바인딩은 필요하지 않다. 서버 코드 변경 후에는 재시작하고 브라우저도 새로고침한다.

포트를 바꾸면 `PORT`와 Actor의 `Server Port`를 같은 값으로 바꾼다. 언리얼을 서버보다 먼저 실행해도 약 2~3초 간격으로 재접속한다. 언리얼 연결은 `ws://127.0.0.1:3000/unreal`이다.

### 3. API 없는 1단계 확인

페이지의 **API 없이 브리지 확인**에서 `안녕하세요`를 입력하고 **테스트 출력**을 누른다.

- 게임 화면에 문구가 약 10초 표시된다. `GEngine->AddOnScreenDebugMessage`와 엔진 기본 글꼴의 한글 지원을 사용한다.
- Output Log에 `[print job=<작업 ID>] 안녕하세요`가 남는다.
- 브라우저는 먼저 실행 결과 대기를 표시하고, 언리얼의 확인이 도착한 뒤 성공을 표시한다.

PowerShell에서 같은 경로를 직접 시험할 수도 있다. `arguments`는 함수 인수의 **JSON 문자열**이다.

```powershell
$body = @{
  name = 'print_to_screen'
  arguments = (@{ text = '안녕하세요' } | ConvertTo-Json -Compress)
  job_id = 'manual-test-0001'
} | ConvertTo-Json -Compress
Invoke-RestMethod -Uri 'http://localhost:3000/api/test-print' -Method Post `
  -Headers @{ Origin = 'http://localhost:3000' } `
  -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($body))
```

같은 `job_id`와 문구로 반복하면 캐시된 결과만 반환한다. 같은 문구를 새로 출력하려면 `job_id`를 생략하거나 새 ID를 사용한다. 같은 ID에 다른 문구를 넣으면 `job_id_conflict`다. 실제 WebSocket 재전송에 대한 Unreal 측 중복 방지는 아래 `test:unreal`이 별도로 확인한다.

### 4. 저장하지 않고 API 키 입력하기 / 실제 한국어 대화

GPT-Live 접근 권한이 있는 OpenAI 프로젝트 키가 필요하다. **서버를 재시작하거나 키를 파일에 저장할 필요가 없다.** 로컬 페이지의 **OpenAI API 키 · 이번 연결에만 사용** 입력란에 붙여 넣는다. 비밀번호 입력란이므로 화면에서는 `***`처럼 가려진다.

- 키는 **음성 연결**을 누른 뒤 마이크/SDP 준비에 성공했을 때, 로컬 Node 서버의 `POST /api/session` 본문으로 한 번만 전달한다. OpenAI 인증과 세션 생성·sideband 연결은 계속 서버가 담당한다.
- 전송 직후 입력란을 비운다. 연결 실패·종료·페이지 이동 때도 입력값을 지우며, 다음 연결에는 키를 다시 입력한다. 전송 전에는 **입력 지우기**로 비울 수 있다.
- 키를 `.env`, Unreal 설정, Git, 로그, 쿠키, `localStorage`, `sessionStorage`에 저장하지 않는다. 서버도 키를 재사용하는 전역 변수나 SDK 클라이언트를 보관하지 않는다. 인증에 필요한 동안만 메모리에서 사용하고 참조를 해제한다.
- `OPENAI_API_KEY` 환경변수로의 대체 경로는 사용하지 않는다. `.env.example`은 포트·모델 등 **비밀이 아닌 설정**만 담는다. `.env`를 선택적으로 사용하더라도 키는 넣지 않는다.
- 자동 완성/비밀번호 저장을 끄도록 표시했지만 브라우저·확장 프로그램이 무시할 수 있으므로 저장 제안은 거절한다. 마스킹은 화면 가림이지 암호화가 아니다. 개발자 도구의 요청 본문, 디버거, 운영체제 메모리 덤프까지 숨기거나 메모리를 보안 삭제한다고 보장하지 않는다. 신뢰하는 로컬 PC에서만 사용하고 키를 채팅에 보내지 않는다.

1. 브라우저의 가려진 키 입력란을 채운 뒤 **음성 연결**을 누르고 마이크 접근을 허용한다.
2. Live 상태가 **연결됨**이 될 때까지 기다린다.
3. “안녕, 오늘 기분 어때?”라고 말한다. 한국어 음성 응답을 듣고 출력 작업이 생기지 않는지 확인한다.
4. “콘솔에 안녕하세요라고 적어 줘”라고 말한다.
5. 게임 화면과 로그의 정확한 문구, 브라우저의 **실제 API 함수 호출** 행과 작업 ID·`call_id`를 확인한다.
6. 실행 성공 후 “안녕하세요라고 출력했어”와 같은 짧은 음성 확인을 듣는다. 표현은 모델이 정하므로 완전 일치 비교는 하지 않는다.
7. “화면에 테스트 123이라고 출력해 줘”, “이번에는 준비 완료라고 적어 줘”를 이어 말한다.
8. 언리얼에서 Play를 종료한 뒤 다시 출력 요청을 말한다. 브라우저 실패와 AI의 실패 안내를 확인한다.
9. 웹페이지 **종료**를 누른다. 마이크가 비활성화되고, 진행 중인 결과 제출/응답 재개를 마친 뒤 `session.close`를 보낸다. `session.closed`를 받은 뒤 트랙·WebRTC·데이터 채널·오디오를 정리한다. 제한 시간 안에 종료 확인이 없으면 **종료 확인 불완전**으로 표시하고 로컬 자원을 해제한다.

AI 음성이 자동 재생되지 않으면 페이지의 오디오 재생 버튼을 누른다. 하울링을 줄이려면 헤드폰을 사용한다. 테스트에서 `openai_http_401/403`이면 키/모델 권한, `429`이면 사용 한도를 확인한다. 원본 SDK 오류나 요청 헤더는 출력하지 않는다.

연결 오류는 [공식 오류 안내](https://developers.openai.com/api/docs/guides/error-codes)의 구분과 설치된 Node SDK 오류 클래스에 맞춰 표시한다.

| 코드 | 의미 / 확인할 것 |
| --- | --- |
| `openai_network_blocked` | `EACCES`/`EPERM`으로 외부 연결 차단. 서버 실행 환경의 통신 권한 확인 |
| `openai_connection_failed` | 원격 HTTP 응답을 받지 못함. 인터넷·프록시·인증서 확인 |
| `openai_timeout` | 연결 요청 시간 초과. 네트워크 상태 확인 후 재시도 |
| `openai_http_502` | 실제 원격 API가 HTTP 502를 반환한 경우만 해당 |

로컬 서버가 반환하는 HTTP 상태와 원격 API의 HTTP 상태는 다를 수 있다. 원격 응답이 없는 연결 예외에 임의로 `openai_http_502`를 붙이지 않는다.

## 구성과 공식 Live 이벤트

```mermaid
sequenceDiagram
    participant Browser as 로컬 웹페이지
    participant Node as Node 서버
    participant Live as GPT-Live
    participant Backend as Responses 백엔드
    participant UE as Unreal 게임 스레드
    Browser->>Node: SDP offer + 이번 연결의 키 (저장 안 함)
    Node->>Live: client.live.create(session, transport)
    Node->>Live: /live/sessions/{session.id}/attach
    Node-->>Browser: session.id + transport.sdp
    Browser->>Live: WebRTC 마이크 음성
    Live->>Backend: 출력 요청 위임
    Backend-->>Node: response.event / output_item.done
    Backend-->>Node: response.completed
    Node->>UE: print(job_id, text, deadline)
    UE->>UE: 10초 화면 표시 + Output Log
    UE-->>Node: result(job_id, ok, screen, logged)
    Node->>Live: response.item.create(function_call_output)
    Node->>Live: response.create
    Live->>Backend: 실행 결과로 응답 재개
    Backend-->>Live: 실제 성공/실패
    Live-->>Browser: 짧은 한국어 음성 확인
```

브라우저 오디오는 공식 [GPT-Live WebRTC 예제](https://developers.openai.com/api/docs/guides/voice-webrtc?api=live)의 순서를 따른다. 데이터 채널 이름은 `oai-events`다. JSON `session`과 `transport: {type: "webrtc", sdp}`로 생성하며 응답의 `session.id`와 `transport.sdp`를 사용한다. WebRTC에는 `session.start`를 다시 보내지 않는다.

함수 실행은 Node의 [Live sideband](https://developers.openai.com/api/docs/guides/voice-server-controls?api=live) 한 곳에서만 담당한다. 브라우저가 완료 이벤트를 수신하더라도 실행하거나 결과를 제출하지 않는다. 브라우저 데이터 채널의 허용 송신 이벤트도 `session.close`로 제한했다.

[Responses delegation 공식 절차](https://developers.openai.com/api/docs/guides/live-delegation#complete-a-client-actionable-function-call):

1. 바깥 `response.event.delegation_id`와 안쪽 `response.created.response.id`를 연결한다.
2. `response.output_item.done`의 `function_call`에서 `call_id`, `name`, 완성된 `arguments`를 수집한다. 인수 delta나 arguments.done만으로는 실행하지 않는다.
3. 해당 응답의 `response.completed`까지 받은 뒤 수집한 호출들을 실행한다. 실패/불완전 응답은 실행하지 않는다. 공식 Live 완료 스냅샷의 `output: []`를 보고 호출이 없다고 판단하지 않는다.
4. Unreal의 결과를 `response.item.create`의 `function_call_output`으로 보낸다. 결과는 `call_id`에 연결한다.
5. 그 응답의 필요한 결과를 모두 제출한 뒤 `response.create`를 정확히 한 번 보낸다. 여기에 Responses 생성 body, `model`, `delegation_id`를 붙이지 않는다.
6. 결과 제출에는 독립적인 성공 ACK가 없으므로 이후 오류 및 응답 lifecycle을 계속 처리한다.

Realtime의 `/realtime/calls`, `Location` 헤더, `conversation.item.create`, `response.function_call_arguments.done` 실행 루프, 세션 `type: realtime`, PCM/VAD 설정을 사용하지 않는다. 대화 프롬프트와 실행 프롬프트는 [Live prompting](https://developers.openai.com/api/docs/guides/live-prompting)에 따라 분리했다.

## 파일 안내

| 경로 | 역할 |
| --- | --- |
| `prompts/live.ko.txt` | 한국어 대화·위임·성공 전 확인 금지 |
| `prompts/backend.ko.txt` | 문구 추출·함수 호출·실제 결과 보고 |
| `src/live-session.mjs` | SDK 세션 생성·sideband·종료 |
| `src/delegation.mjs` | 완료 호출 수집, `call_id` 연결, 결과 제출·응답 재개 |
| `src/print-broker.mjs` | 입력 검증, 작업 ID, 대기·결과·중복·시간 초과 |
| `src/server.mjs` | 로컬 HTTP, WebSocket, 상태 SSE |
| `public/` | 가려진 일회용 키 입력·마이크·음성 재생·상태·최근 작업 UI |
| `../Plugins/GPTLiveBridge/` | 런타임 Actor와 레벨 생성 Editor 모듈 |
| `../Content/LiveDemo/L_GPTLiveDemo.umap` | Actor가 배치된 빈 레벨 |
| `test/`, `scripts/` | 모의 프로토콜·브라우저·실제 Unreal 검증 |

## 작업 ID와 실패 처리

Node는 `(session.id, call_id)`를 임의의 UUID `job_id`와 연결한다. 두 프로세스 사이의 JSON은 다음과 같다. `deadline_unix_ms`는 서버가 생성하는 만료 시각이다.

```json
{"type":"print","job_id":"8a7b89e1-dab1-4f14-bb75-ae2d0bb57bce","text":"안녕하세요","deadline_unix_ms":1789572100000}
```

```json
{"type":"result","job_id":"8a7b89e1-dab1-4f14-bb75-ae2d0bb57bce","ok":true,"screen":true,"logged":true,"text":"안녕하세요","duplicate":false,"display_seconds":10}
```

- 함수 이름은 `print_to_screen`만 허용한다. 인수는 속성 `text` 하나만 있는 JSON 객체다.
- 공백뿐인 값, 200 Unicode 코드 포인트 초과, NUL/깨진 UTF-16을 거부한다. 문자열을 임의로 다듬거나 접미사를 붙이지 않는다.
- Node 전송만으로 성공하지 않는다. 일치하는 작업 ID·원문과 `ok/screen/logged=true`가 모두 필요하다.
- 기본 시간 제한은 5초다. 미연결·전송 오류·시간 초과는 `ok:false`다. 시간 초과는 실제 미실행과 구분되는 **성공 미확인**일 수 있으며 자동 재시도하지 않는다. 늦은 ACK로 실패를 성공으로 바꾸지 않는다.
- Unreal은 게임 스레드에서 만료·중복을 다시 검사하고 화면/UI와 로그를 처리한 뒤 ACK를 보낸다. 같은 작업 ID는 재출력하지 않고 `duplicate:true`로 원래 결과를 반환한다. 같은 ID에 다른 문구는 실패다.
- 중복 캐시는 프로세스 메모리이며 Node/Unreal 각각 최대 10,000건이다. 가득 차면 실패한다. 프로세스가 재시작된 뒤까지 유지되는 영속 exactly-once 보장은 없다. 서버 재시작 후 옛 작업을 재생하지 않는다.
- 로컬 PC의 한 사용자·브라우저·Unreal 게임 인스턴스용이다. Host/Origin 검사와 브라우저가 설정할 수 없는 네이티브 전용 헤더를 사용하지만 다른 로컬 프로세스에 대한 인증 체계는 아니다. 외부 서비스로 배포하지 않는다.

## 테스트 재실행

`LiveDemo` 폴더에서 실행한다.

```powershell
npm test
npm run test:browser
npm run test:unreal
```

- `npm test`: OpenAI/Unreal 모의 객체와 실제 로컬 WebSocket을 사용한다. 유료 API 호출 없음.
- `test:browser`: 설치된 Chrome의 headless 모드, 가상 마이크, 모의 Live 이벤트·Unreal ACK를 사용한다. 물리 마이크나 AI 음질 검증이 아니다.
- `test:unreal`: 포트 3001에서 서버를 띄우고 실제 Unreal **standalone game**을 별도로 실행한다. 3개 한글 문구·동일 ID 재전송·새 ID·로그·만료·미연결·재연결을 검증한다. GPU 렌더링을 사용한다. 처음에는 셰이더 준비로 최대 3분을 기다린다. 스크립트가 만든 게임 프로세스만 종료한다.
- 엔진 경로가 다르면 `$env:UNREAL_EDITOR='D:\...\Engine\Binaries\Win64\UnrealEditor.exe'`로 지정한다. Editor 플러그인 빌드와 테스트 맵이 먼저 준비되어 있어야 한다.
- 증거는 `../Saved/GPTLiveDemo/`에 생성된다. 화면 PNG·실행 로그·`unreal-report.json`·`browser-report.json`을 함께 확인한다. `Saved/`는 Git에서 제외한다.

실제 음성 완료 기준은 위 실행 순서로 별도 수행하고 [TEST_RESULTS.md](TEST_RESULTS.md)의 미검증 항목을 관찰 결과로 갱신한다. 모의 이벤트 테스트의 통과를 모델의 한국어 이해·위임 정확도나 음성 성공으로 해석하면 안 된다.

## 공식 문서

- [GPT-Live 시작하기](https://developers.openai.com/api/docs/guides/live)
- [GPT-Live WebRTC](https://developers.openai.com/api/docs/guides/voice-webrtc?api=live)
- [Delegation and tools](https://developers.openai.com/api/docs/guides/live-delegation)
- [Live prompting](https://developers.openai.com/api/docs/guides/live-prompting)
- [Server-side controls](https://developers.openai.com/api/docs/guides/voice-server-controls?api=live)
- [Usage and graceful close](https://developers.openai.com/api/docs/guides/live-conversations#usage-and-graceful-close)

문서와 설치된 SDK의 Live 타입 정의를 함께 확인했다. WebRTC 세션 생성과 사용 시간에는 API 요금이 발생하며 Responses 사용량은 별도로 계산된다. 실제 계정 권한·연결·음성은 키를 설정한 후 확인해야 한다.
