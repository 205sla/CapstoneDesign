# 브라우저 없이 Unreal 안에서 실행

**2026-10-30 통합 기준:** 최신 GitHub·Azure 팀원 작업과 두 개인 작업 트리를 통합하고 하네스 F1–F6를 수정했다. 제품의 로컬 Whisper 실행을 온라인 `gpt-live-transcribe` 확정 전사로 교체했다. [현재 구조·적용·검증·남은 범위](docs/coordinator/MAIN_INTEGRATION_AND_TRANSCRIPTION_20261030.md). 아래 기록은 작성 시점의 이력이다.

**2026-10-15 재생 속도 보정:** 연속 PCM 공급량이 실시간보다 적을 때 0.90~1.04배 범위에서 서서히 재생 속도를 조절한다. 이 방식은 음높이도 함께 변한다. 단어 중간 PCM을 삭제하지 않으며 실제 고갈 뒤에는 한 번 재충전한다. 새 DLL을 사용하려면 에디터를 다시 연다. [시각 분석·실제 믹서 시험](docs/coordinator/VOICE_CLOCK_FIX_20261015.md).

**2026-10-15 사람 음성 실패 후속 수정:** 위임 없는 자유 발화 복구, 잘린 말 재질문, 목표 상태 대조, 근거 없는 실행 발언 정정, 대화용 관측 축소·재생 대기 개선을 적용했다. Node **228/228**, Unreal native **4/4**, 실제 Qwen 전사 **6/6**·기존 맵 **7/7**, 실제 Live 합성 음성 **6/6** 통과. 사람 마이크 청취·외부 인식 누락은 후속이다. [적용·진단 옵션·검증 범위](docs/coordinator/PUZZLE_LAB_HUMAN_VOICE_FIX_20261015.md). `-GPTLiveAudioTrace`는 명시 실행 시에만 로컬 PCM을 기록하며 기본은 꺼짐이다.

**2026-10-12 음성 연속성 수정:** 맵 시간 문자열의 전사 혼입과 반복 전송, 강한 복구 지시, 재생 버퍼 고갈, 인사·위임 시각 경계를 수정했다. Node **199/199**, Chrome **21/21**, Unreal native **4/4**, Qwen 의도 **10/10**·실제 Unreal 경계 **6/6**, Editor/Game 빌드 통과. 최종 긴 Live 기록의 엔진 FIFO 빈 큐 **108→0회**. 실제 위임 누락 3건의 복구·문 통과와 기능 12개를 통과했지만 맵 설명의 추정 표현 1건은 미통과로 남긴다. 두 AI·버튼 없는 음성·기존 변경 유지, 커밋·푸시 없음. [원인·실패 포함 검증·학기 근거](docs/coordinator/VOICE_CONTINUITY_FIX_20261012.md). 이 PC 빌드 완료, Unreal·Node 재시작과 새 음성 연결로 적용한다. 아래 기록은 각 작성 시점 기준이다.


**2026-10-11 음성 자동 행동:** 요청 확정 버튼을 제거했다. 음성 지시가 행동 AI와 엔진에 자동 전달되고 “멈춰”로 취소한다. Node 140개·실제 Live/Qwen/Unreal 8개·맵 질문 회귀 8개·Chrome 7개·PIE 패널 1개·Editor/Game 빌드 통과. Node 재시작·새 음성 연결이 필요하며 다른 PC는 우리 플러그인도 재빌드한다. [변경·사용법·검증 범위](docs/coordinator/AUTO_VOICE_ACTIONS_20261011.md).

**2026-10-11 맵 정보 갱신:** 대화 AI가 공개 발판·문·위치와 최신 상태를 받도록 수정했다. **Node 서버 재시작 → 음성 재연결**로 적용한다. 이번 변경만으로는 추가 C++ 재빌드가 필요 없다. [질문 예시·검증·관측 범위](docs/coordinator/MAP_CONTEXT_FIX_20261011.md).

2026-09-21 추가. 웹페이지를 숨겨 넣은 WebView가 아니라 **Unreal C++/Slate UI + 네이티브 마이크 + 엔진 오디오 재생**이다. 기존 웹페이지는 비교/개발용으로 남겨 두었지만 사용할 필요는 없다.

## 바로 실행

**경민 맵에서 조정기·음성 AI 패널을 사용할 때 (2026-10-08 갱신):** `.uproject`를 평소처럼 열고 `LV_Kyungmin`에서 **Play → 게임 화면 클릭 → I**를 누른다. 첫 I 입력으로 조정기와 패널이 켜진다. 이후 **I 또는 숨기기 버튼**으로 패널을 숨기고 I로 다시 연다. 숨겨도 음성·마이크·게임 행동은 유지되며, 음성을 멈추려면 **종료**를 누른다. 입력칸에서는 I를 문자로 취급하므로 입력을 마치고 게임 화면을 클릭한 뒤 사용한다. Tab 명령창은 Tab/Esc로 먼저 닫는다. 맵 편집 화면이나 Simulate가 아닌 Play에서 사용하는 단축키다.

새 C++ 코드를 **Editor/Game 대상에 재빌드**해야 한다. 자동 시작되는 서버는 `.env`의 모드가 off여도 조정기 모드로 실행된다. 기존에 수동으로 켜 둔 off 모드 서버는 임의 변경하지 않으며 패널에 재시작 안내를 표시한다. [변경·시험·최신 사람 로그](docs/coordinator/PANEL_SHORTCUT_20261008.md).

[Start-CoordinatorEditor.cmd](../Start-CoordinatorEditor.cmd)를 실행하면 **Puzzle Lab**이 열린다. 기존 `C:\tmp\gpt-live-api-key.txt`가 있으면 시작할 때 한 번 읽어 **Play의 가려진 API 키 입력칸**을 채운다. **음성 연결**은 직접 눌러 시작한다. 키 파일이 없으면 에디터를 열고 수동 입력한다. 키 내용은 CMD·프로세스 인수·로그·프로젝트 설정에 기록하지 않으며, 전달되는 것은 파일 경로뿐이다. `키 지우기`는 현재 에디터 메모리만 비우고 원본 파일은 유지하므로 다음 CMD 실행 때 다시 채워진다.

실행 중인 에디터는 임의 종료하지 않는다. 저장 후 닫고 CMD를 실행한다. 다른 파일/맵/엔진은 `Start-CoordinatorEditor.cmd -ApiKeyFile "<키 파일 경로>" -Map /Game/Maps/LV_Kyungmin -EngineRoot "<엔진 설치 경로>"`로 지정한다. `-Preview`는 키를 읽거나 에디터를 시작하지 않고 실행 구성을 확인한다. 이 기능은 C++ 재빌드 후 적용된다. 키 파일은 Git에 추가하지 않는다.

### 팀원 PC에서 처음 실행할 때

GitHub main을 받고 Git LFS 에셋도 내려받은 뒤, 팀과 같은 UE 5.8 환경에서 Editor 대상을 재빌드한다. Node.js 22.17 이상을 설치하고 `LiveDemo` 폴더에서 `npm ci`를 실행한다. 자동 서버는 기본 Windows 설치 경로 `%ProgramFiles%/nodejs/node.exe`를 사용한다.

LM Studio에서 `qwen/qwen3-4b-2507`을 로드하고 API 서버를 `127.0.0.1:1234`로 켠다. 이 PC에서 검증한 구성은 Q4_K_M·컨텍스트 8192다. 현재 연결 코드는 LM Studio 인증 토큰을 보내지 않으므로 localhost 서버에 인증을 요구하도록 설정하면 연결되지 않는다. 외부 PC의 모델 서버를 공유하는 구성이 아니라 각 PC에서 자기 로컬 모델을 사용한다.

`LiveDemo/.env.example`을 참고해 각 PC의 `LiveDemo/.env`에 아래 항목을 설정한다. 기존 파일이 있으면 필요한 항목만 갱신한다. `.env`와 `node_modules`는 Git에서 제외되므로 pull로 전달되지 않는다.

```dotenv
COORDINATOR_MODE=unreal
ACTION_MODEL_PROTOCOL=auto
ACTION_MODEL_ID=qwen/qwen3-4b-2507
```

`COORDINATOR_MODE`는 수동 `npm start`에도 적용된다. I 키로 게임이 자동 시작하는 서버는 별도로 unreal 모드를 지정한다. `auto`는 준영 NPC 컴포넌트의 URL/프로토콜을 읽고 `ACTION_MODEL_ID`만 실제 LM Studio 식별자로 덮어쓴다. 음성 대화는 패널에서 유효한 GPT Live 키를 입력하고 연결한다. 키는 `.env`나 Git에 넣지 않는다.

| 항목 | 준영 코드 기본값 | 조정기에서 사용하는 설정 |
|---|---|---|
| 모델 서버 | `http://127.0.0.1:1234/v1/chat/completions` | 같은 주소를 NPC 컴포넌트에서 읽음 |
| 모델 식별자 | `qwen3-4b-instruct-2507` | 이 PC의 실제 ID `qwen/qwen3-4b-2507`을 `.env`에서 지정 |
| 판단 입력 | 준영 직접 호출의 프롬프트/장면 정보 | 같은 서버에 조정기의 대화·관측·허용 후보와 JSON 출력 규격을 보냄 |
| 게임 실행 | 준영 NPC 이동 실행기 | 같은 실행기를 조정기 검사 뒤 호출 |

모델 식별자와 조정기 실행 설정을 맞춘 것이며 준영 모델 소스의 기본값은 변경하지 않았다. 다른 PC에서의 실제 성능/동작 검증은 별도로 필요하다.

### 기존 문자 출력 데모

아래는 별도의 기존 문자 출력 데모 실행 방법이다.

최초 한 번 의존성과 플러그인을 준비한다. 키를 `.env`에 넣지 않는다.

```powershell
cd C:\Users\young\prg\School\CapstoneDesign\LiveDemo
npm ci
cd ..
powershell -ExecutionPolicy Bypass -File .\LiveDemo\scripts\build-unreal.ps1
```

1. `CapstoneDesign.uproject`를 열고 `Content/LiveDemo/L_GPTLiveDemo` 레벨을 연다.
2. **Play → New Editor Window (PIE)** 또는 **Selected Viewport**로 실행한다. Simulate는 사용하지 않는다.
3. 오른쪽에 **GPT-Live | Unreal 음성 동반자** 패널이 나타난다. 서버가 없으면 Node를 숨김 프로세스로 자동 실행한다. 이미 실행 중이면 재사용한다.
4. 서버와 Unreal이 `connected`가 되면, 먼저 `API 없이 문자 출력 테스트`의 **출력**을 누른다. 화면 왼쪽과 Output Log에 `안녕하세요`, 최근 결과에 `성공`이 보여야 한다.
5. API 키를 패널의 가려진 입력칸에 넣고 **음성 연결**을 누른다. 키는 계속 가려진 채 유지되며 음성 종료·재연결 때 다시 입력할 필요 없다. Windows 기본 마이크를 사용한다.
6. `Live: connected`, `마이크: ON`, 입력 바이트 증가를 확인하고 “콘솔에 안녕하세요라고 적어 줘”라고 말한다.
7. **음소거**는 녹음 장치를 닫고, **마이크 켜기**는 다시 연다. AI 음성은 계속 들을 수 있다. **AI 음량**은 0~200%, 기본 125%다. 100%를 넘으면 게임 내부에서 증폭하며 Windows 음량은 바꾸지 않는다. 소리가 찢어지거나 너무 크면 낮춘다.
8. **종료**는 즉시 마이크와 재생을 멈춘 뒤 Live 최종 종료를 기다린다. `Live: closed`, `마이크: OFF`를 확인한다.

에디터 밖의 같은 Development 테스트 게임을 여는 간단한 방법:

```powershell
powershell -ExecutionPolicy Bypass -File .\LiveDemo\scripts\run-native.ps1
```

이 스크립트는 별도 브라우저나 터미널 서버 창을 열지 않는다. Node.js 설치와 `npm ci`는 필요하다. **Node 중계 프로세스까지 C++로 대체한 것은 아니다.** 이번 범위는 사용자가 조작하는 화면·마이크·재생을 게임 안으로 옮기는 것이다.

## 배치와 설정

### 출력 잠금 버튼 (2026-09-22)

패널의 **화면: 허용 → 잠금**, **콘솔: 허용 → 잠금** 버튼으로 두 출력을 독립적으로 잠근다. 잠긴 버튼은 **잠김 → 해제**로 표시된다. 키나 음성 연결 없이도 수동 출력으로 시험할 수 있다.

기존 계약을 유지해 `print_to_screen({"text":"문구"})` 한 번은 **화면과 콘솔(Output Log) 양쪽**에 출력을 시도한다. "콘솔에" 또는 "화면에"라고 말해도 양쪽을 시도하며, 별도의 콘솔 명령을 실행하지 않는다.

| 화면 잠금 | 콘솔 잠금 | 실제 출력 | 도구 결과 |
| --- | --- | --- | --- |
| 해제 | 해제 | 화면 + 로그 | `ok=true` |
| 잠금 | 해제 | 로그만 | `ok=false`, `screen=false`, `logged=true` |
| 해제 | 잠금 | 화면만 | `ok=false`, `screen=true`, `logged=false` |
| 잠금 | 잠금 | 없음 | `ok=false`, `screen=false`, `logged=false` |

- **부분 실패를 전체 성공으로 보고하지 않는다.** 실제 채널별 ACK를 모델에 전달해 성공한 곳과 잠긴 곳을 구분해 설명하도록 한다.
- 잠금은 새 출력 작업에만 적용한다. 이미 출력한 10초 문구/과거 로그, 자막·요청 내역, 엔진 진단 로그는 지우거나 숨기지 않는다.
- 잠금 해제 자체로 재실행하지 않는다. 실패한 작업 ID도 캐시하며, 사용자가 **새로 요청**해야 새 작업이 된다.
- 모델·웹소켓 메시지에는 잠금 해제 권한이 없다. 게임 UI나 Actor의 `Output Locks` 속성에서만 사용자가 제어한다.
- `screen_error` / `console_error`로 실패 이유를, `execution_confirmed`로 실행 결과 확인 여부를 전달한다. 시간 초과처럼 결과가 불명확하면 출력 여부를 단정하지 않는다.
- 최근 결과의 **실행 왕복 ms**는 Node가 작업을 받은 시점부터 Unreal ACK까지의 시간이다. 음성 인식·모델 추론 시간은 포함하지 않으며, 대화 전체 반응속도와 혼동하지 않는다.

재현: 출력 → 화면 잠금 → 출력 → 콘솔도 잠금 → 출력 → 화면만 해제 → 출력 → 콘솔 해제 → **새 출력 요청**. 각 단계의 최근 결과와 실제 화면/로그를 비교한다.

### Actor / 음성 설정

- 기존 `GPTLivePrintBridge` Actor에 `GPTLiveVoice` 기본 Component가 추가되었다. 기존 테스트 맵을 다시 만들 필요 없다. 다른 레벨에는 Actor 하나만 배치한다.
- Actor의 `Server Port` 기본값은 3000이다. Voice Component는 같은 포트를 사용한다.
- Voice Component의 `Show Voice Panel`을 끄면 기존 출력 전용 브리지만 실행한다.
- `Auto Start Local Server`를 끄면 `LiveDemo`에서 `npm start`로 직접 실행한다.
- `Node Executable`이 비어 있으면 `%ProgramFiles%/nodejs/node.exe`를 사용한다. 다른 위치에 설치했다면 **node.exe 경로만** 지정한다. 셸 명령은 받지 않는다.
- `Microphone Device Index = -1`은 Windows 기본 녹음 장치다. 다른 장치를 쓰려면 Windows의 기본 입력 장치를 사용자가 변경하거나 이 인덱스를 지정한다.
- 명령행 `-GPTLivePort=3002`로 시험 포트를, `-GPTLiveNoVoice`로 기존 출력 전용 모드를 선택할 수 있다.
- 엔진이 시작한 서버는 마지막 네이티브 연결이 사라진 뒤 약 5초 후 정상 종료를 시작한다. 실행 중인 도구/Live 정리에는 추가 시간이 걸릴 수 있다. 수동으로 실행한 서버는 게임이 종료시키지 않는다.

게임의 Output Log는 `LogGPTLiveBridge` / `LogGPTLiveVoice`로 필터한다. 출력 문구는 원래 요구사항대로 Output Log에 남는다. **2026-10-08부터 조정기 모드의 자막·위임·요청·모델/실행 이벤트는 서버의 진단 파일에도 기본 저장**한다. 위치는 `Saved/GameplayDiagnostics/<서버 실행별 폴더>/events-*.jsonl`이며 API 키·녹음은 저장하지 않는다. 적용은 서버 다음 실행부터이며 이번 JavaScript 변경만으로는 엔진 재빌드가 필요 없다. [기록 범위·해제 방법·분석 절차](docs/coordinator/DIAGNOSTICS.md).

## 내부 경로

```text
Unreal Slate 패널 + 마이크 (장치 고유 sample rate)
  → mono / 저역통과 / streaming resample / PCM16-LE 24 kHz
  → ws://127.0.0.1:3000/native
  → Node: wss://api.openai.com/v1/live/sessions
  → GPT-Live ⇄ Responses delegation
  → print_to_screen → PrintBroker → /unreal → 게임 스레드 화면/로그
  ← 실제 job_id ACK ← function_call_output ← response.create
  ← GPT-Live PCM 음성/자막 ← /native ← Unreal 오디오 큐/패널
```

공식 [GPT-Live WebSocket 가이드](https://developers.openai.com/api/docs/guides/voice-websockets?api=live)를 2026-09-21 확인했다. 네이티브 연결은 `session.start` → `session.started` → `session.input_audio.append` / `session.output_audio.delta` → `session.close` → `session.closed` 순서다. WebRTC의 `client.data_channel` 설정을 네이티브 세션에 넣지 않는다. `input_audio_buffer.commit` 같은 Realtime 이벤트도 사용하지 않는다.

함수 처리는 기존 [Responses delegation](https://developers.openai.com/api/docs/guides/live-delegation) 구현을 공유한다. 완료된 `response.output_item.done`과 `response.completed`를 확인한 뒤 실행하며, **실제 Unreal ACK**를 받은 후 `response.item.create`의 `function_call_output`을 제출하고 `response.create`로 백엔드를 재개한다. 부분 인수, 브라우저/게임이 임의로 보낸 API 이벤트, 단순 브리지 수신 확인으로는 실행 성공을 만들지 않는다.

음성 오디오는 녹음 콜백에서 thread-safe 버퍼로 모으고 게임 스레드에서 20 ms 이상 단위로 전송한다. 입력 대기는 최대 약 1초, 출력 큐는 최대 5초로 제한한다. WASAPI 시작 시의 discontinuity는 변환 상태만 초기화한다. 장치 데이터가 5초간 없거나 로컬 큐가 넘치면 연결을 안전하게 종료한다. 헤드폰을 권장하며 소프트웨어 에코 제거는 아직 구현하지 않았다.

## 보안 및 지원 범위

- 키는 엔진의 마스킹 입력 → loopback 서버 → OpenAI 인증에만 사용한다. 설정 속성, `.env`, 프로젝트 에셋, 로그, Git, OS 자격증명 저장소에 저장하지 않는다.
- **키 유지 범위(2026-09-22 변경):** 에디터 프로세스의 플러그인 메모리에만 보관한다. 음성 연결/종료/연결 실패에도 입력을 지우지 않으며, PIE 정지 후 Play를 다시 해도 자동으로 가려진 입력칸을 채운다. 마이크/Live 세션은 별개로 항상 종료하고, 다시 연결 버튼을 눌러야 시작한다.
- **키 지우기** 또는 입력란의 내용을 직접 삭제하면 기억한 키를 제거한다. 에디터 종료/플러그인 언로드, standalone 게임 프로세스 종료 시 유지가 끝난다. 다음 프로세스에서는 다시 입력해야 한다. Live Coding/플러그인 재로드는 키를 잃을 수 있다.
- 서버는 여전히 각 연결 요청으로 키를 받고 재사용 가능한 키를 저장하지 않는다. 로컬 웹페이지는 기존 연결별 재입력 방식을 유지한다. 이 변경은 네이티브 게임 UI에 적용한다.
- 프로세스 메모리에 키의 평문이 존재한다. 전용 버퍼는 명시적 삭제 때 최선의 메모리 소거를 수행하지만 Slate/FText/전송/OS 복사본이나 운영체제의 덤프·페이지 파일까지 완전한 소거/비기록을 보장하지는 않는다. 신뢰하는 개인 PC 데모용이다.
- `C:\tmp\gpt-live-api-key.txt`는 이전에 사용자가 제공한 시험용 파일일 뿐이다. 정상 게임과 서버는 이 파일을 자동으로 읽지 않는다.
- `/native`는 loopback 주소, Host, `X-GPTLive-Native: 1` 헤더를 검사한다. 브라우저 WebSocket의 임의 연결은 차단되지만 악성 로컬 프로그램에 대한 인증 장치는 아니다. 신뢰하는 개인 PC에서 사용한다.
- 기본 마이크가 켜지는 시점은 **음성 연결 버튼을 눌렀을 때**다. 키/마이크를 자동 재연결하지 않는다. 게임 종료/PIE 중지는 서버 세션도 정리한다.
- UE 5.8.2 Windows Editor/Development, 단일 플레이 인스턴스용이다. Shipping 패키징, 다른 운영체제, 다중 PIE, 공간 음성, NPC 립싱크, 배포용 서버 인증/설치는 이번 범위가 아니다.
- 버전은 기존과 동일: Node 22.17.0, `openai 7.15.0`, `ws 8.21.3`, `express 5.2.1`, 모델 `gpt-live-1` / `gpt-5.6-terra`. 네이티브 전송은 `ws`로 공식 Live 이벤트를 직접 전달한다.

## 재현 가능한 시험

```powershell
cd LiveDemo
npm test                 # 서버/모의 Live/브리지 계약
npm run test:browser     # 기존 웹페이지 회귀 시험
npm run test:unreal      # 실제 UE의 출력/중복/시간초과/재연결 시험, API 없음
npm run test:locks       # 실제 UE 픽셀/로그, 4가지 잠금 조합, 실패 ID 중복, 원격 해제 차단
```

실제 API 연결만 확인하려면, 사용자가 준비한 키 파일 경로를 **명시적으로** 전달한다. 비용이 발생할 수 있다. 이 시험은 합성 무음 1초를 전송하며 사람의 한국어 발화 시험이 아니다.

```powershell
node scripts/test-native-api.mjs --key-file=C:\tmp\gpt-live-api-key.txt
```

한국어 음성 → 실제 모델 도구 선택 → 실제 Unreal 실행 → 모델의 결과 설명을 자동 시험하려면 아래를 사용한다. **실제 API 비용이 발생하지만 입력은 Windows 한국어 SAPI 합성 음성**이다. 실제 사람의 마이크/청취 검증을 대신하지 않는다. 24 kHz PCM을 시간에 맞춰 보내며 모델 응답은 모의하지 않는다. 결과 JSON은 `Saved/GPTLiveDemo/live-voice-*.json`에 저장된다.

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/make-test-speech.ps1
node scripts/test-live-voice.mjs --key-file=C:\tmp\gpt-live-api-key.txt --case=normal
node scripts/test-live-voice.mjs --key-file=C:\tmp\gpt-live-api-key.txt --case=screen_locked
node scripts/test-live-voice.mjs --key-file=C:\tmp\gpt-live-api-key.txt --case=console_locked
node scripts/test-live-voice.mjs --key-file=C:\tmp\gpt-live-api-key.txt --case=both_locked
node scripts/test-live-voice.mjs --key-file=C:\tmp\gpt-live-api-key.txt --case=disconnected
```

`normal`은 인사 → 안녕하세요 → 테스트 123 → 준비 완료 순서다. `--rounds=3`으로 반복할 수 있다. 각 시험은 포트 3005를 사용하므로 병렬 실행하지 않는다. 상태/도구 자동 단언과 별개로 결과의 `output_transcript`가 성공/부분 실패/실패를 정확히 설명하는지 사람이 검토한다. 연속 출력 스트림의 무음은 발화 완료 이벤트가 아니므로 종료 판정은 유음·자막 간격과 백엔드 상태를 함께 사용한다.

사용자 마이크 시험 후 `node scripts/capture-native-status.mjs`로 포트 3000의 상태와 작업 결과만 저장할 수 있다. 키·마이크 오디오·대화 자막은 이 스크립트가 저장하지 않는다.

네이티브 UI/마이크/도구/재생을 API 비용 없이 시험하려면:

1. `node scripts/native-mock-server.mjs`를 실행한다. 외부 API를 호출하지 않는다.
2. 프로젝트 루트에서 `powershell -File .\LiveDemo\scripts\run-native.ps1 -Port 3002`를 실행한다.
3. 게임 키 입력칸에 **`synthetic-native-test`**를 넣고 연결한다. 실제 API 키는 넣지 않는다.
4. 기본 마이크에서 데이터가 들어오면 **모의** 함수 호출이 생성된다. 실제 Unreal에 `안녕하세요`가 출력되고 결과가 반환된 뒤 모의 자막과 짧은 440 Hz 시험 신호가 재생 큐에 들어간다.
5. 음소거 → 마이크 켜기 → 종료를 누른다. `Saved/GPTLiveDemo/native-mock-report.json`의 바이트 수, mute/unmute, 실제 tool result, finalized를 확인한다.

시험 신호/모의 자막을 실제 GPT-Live 음성이나 인식 결과로 설명하면 안 된다. [이번 검증 결과](NATIVE_TEST_RESULTS.md)에 실제/모의/미검증을 구분했다.

## 문제 해결

- `서버 disconnected`: `npm ci`, Node 설치 경로, 포트 충돌, 이전 버전 서버 프로세스를 확인한다. 수정된 서버를 재시작한다. 서버는 관리자 권한 없이 실행할 수 있다.
- `openai_network_blocked`: 외부 통신이 차단된 샌드박스에서 서버를 띄운 경우다. 일반 사용자 PowerShell에서 `npm start`를 실행한다. 방화벽을 끄거나 LAN 바인딩으로 변경하지 않는다.
- `openai_http_401` / `403`: 키 또는 프로젝트 모델 접근 권한을 확인한다. 키는 채팅/로그에 붙이지 않는다.
- 마이크 시작 실패: 사용자가 Windows 마이크 권한과 기본 녹음 장치를 확인한다. 자동으로 보안/개인정보 설정을 바꾸지 않는다.
- 입력 바이트는 늘지만 대화가 안 됨: 장치가 실제 음성을 수집하는지, 음량/음소거 상태, 모델 자막을 확인한다. 무음도 정상 PCM 데이터이므로 바이트 증가만으로 발화 인식을 증명하지는 못한다.
- AI 음성이 안 들림: 게임 음량 슬라이더, Windows 출력 장치/앱 믹서, PIE 오디오 설정을 확인한다. `-nosound`로 실행하지 않는다.
- 서버를 강제 종료하면 Live 최종 사용량 확인을 잃을 수 있다. 먼저 게임의 종료 버튼을 사용한다.
