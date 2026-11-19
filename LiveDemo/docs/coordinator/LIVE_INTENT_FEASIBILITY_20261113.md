# Live 유지와 의도/후보 평가 분리 조사 — 2026-11-13

후속: 사용자 승인으로 [실제 Live 출력 전사 실험](LIVE_TRANSCRIPT_INTENT_EXPERIMENT_20261113.md)을 수행했다. 연결 가능성은 확인, 개발1/2·별도8/10으로 제품 신뢰성은 미충족. 아래는 실험 전 조사 기록이다.

사용자 요청: GPT-Live를 유지하며 대화 AI가 의도를 해석하고 행동 AI는 후보만 평가할 방법 조사. 문서·설치 SDK 확인이며 실제 API 호출, 엔진 시험, 제품 변경은 하지 않았다. 기존 미커밋 변경은 보존했다. 지정된 형제 학기 문서 폴더는 현재 경로에 없어 이 저장소에 조사 기록을 남긴다.

## 결론과 조건

Live 자체 + 후보 평가 모델, 두 추론 모델만으로 Live의 의도 해석을 비공개 구조화 출력으로 받는 공식 경로는 확인하지 못했다. 이는 Live의 언어 이해 능력 부재가 아니라 출력 인터페이스의 제약이다. “어떤 우회도 불가능”이라는 결론은 아니다.

| 경로 | 확인 결과 | 요청 조건과의 관계 |
|---|---|---|
| Client delegation | 이벤트는 ID·시각·대상 등 메타데이터. 작업 본문/도구 인수가 없다. | 전사문을 행동 AI가 해석하면 후보 평가 전담 조건을 위반한다. |
| Responses delegation + 함수/구조화 출력 | 도구 설정·출력은 별도 Responses 백엔드 모델에 적용된다. | Live + 의도 해석 모델 + 후보 평가 모델이면 세 모델이다. 둘을 논리적 대화 모듈로 묶어도 추가 모델 호출 사실은 바뀌지 않는다. |
| Decisions native delegation / transcript triggers | 최신 공식 문서에서 확인. 선택·참거짓·점수 질문을 백엔드 모델에 보낸다. 음성 대화 전사가 자동 전달된다. | Live 자체의 구조화 의도가 아니다. Decisions를 행동 AI로 쓰면 그 모델이 자연어 의도도 해석한다. 별도 해석기로 쓰면 모델이 추가된다. |
| Sideband / session.thinking.append | 같은 Live 연결을 관찰하거나 모델에 문맥을 주입하는 수단이다. | Live 내부 의도를 읽는 출력 채널이라는 근거 없음. |
| Fork | 저장된 대화에서 새 Live 세션을 만든다. | 구조화 의도 출력 기능을 새로 제공하지 않는다. 추가 세션도 필요하다. |

## 실험 가능한 우회 — 미검증 설계 가설

Live가 이해한 역할을 정해진 형식으로 발화하고 session.output_transcript.delta를 모아 일반 코드가 문법적으로 파싱하는 방식은 검토할 수 있다. 자연어 의도 해석은 Live, 코드는 문법/공개 ID/현재 턴/권한 검증, 행동 AI는 후보 평가만 맡는다.

그러나 출력 전사는 음성과 연결되어 있어 조용한 JSON 도구 채널이 아니다. 형식 준수, 중간 발화 종료, 정정·취소, 인용·가정과 실제 명령의 구분, 대상과 해제 조건 누락, 오래된 결과를 해결해야 한다. 전사를 정규식으로 자유롭게 추정하거나 오류 자막/음성을 숨겨 성공으로 판정하면 안 된다. 별도 모델이 자유 발화를 구조화하면 두 모델 제약을 다시 벗어난다. 따라서 현재 제품 대체안으로 검증됐다고 보지 않는다.

실험한다면 먼저 실제 동작 없는 수집으로 정확한 의도 필드·턴 결합·누락/오작동을 평가한다. 개발 사례와 별도 사례의 기대 역할을 실행 전에 고정하고, 표현/대상/구역 변경, 부정·취소·정정·맞장구·정보 질문·이미 완료된 행동·중간 끼어들기를 포함한다. 파싱 불가/불완전 결과는 실행하지 않는다. 성공률 외에 음성 자연스러움과 추가 지연도 측정해야 한다. 이번에는 실험을 수행하지 않았다.

## 근거

2026-11-13 공식 문서 조회:

- [Live delegation](https://developers.openai.com/api/docs/guides/live-delegation): client 이벤트 본문 부재, Responses 백엔드 도구, 출력 전사, append 이벤트 방향.
- [Live migration](https://developers.openai.com/api/docs/guides/live-migration): Live와 백엔드 역할 구분.
- [Live prompting](https://developers.openai.com/api/docs/guides/live-prompting): 발화 지침과 실제 동작 검증 필요.
- [Connect voice to Decisions](https://developers.openai.com/api/docs/guides/decisions-voice): 별도 모델 설정, 전사 자동 전달, 입출력 전사 트리거.
- [Create session](https://developers.openai.com/api/reference/resources/live/methods/create): decisions.model/questions, responses.model 설정.
- [Fork WebSocket](https://developers.openai.com/api/reference/resources/live/fork-websocket): 저장 대화로부터 새 세션 생성.

로컬 확인: `src/native-live-session.mjs`, `src/native-realtime-session.mjs`, `docs/coordinator/ROLE_SEPARATION_20261106.md`, 설치 SDK `node_modules/openai/src/resources/live/live.ts`. 설치 SDK의 delegation 타입에는 client/responses만 보였으며 최신 공식 문서의 Decisions와 차이가 있다. 실제 계정 접근 가능성·호환성은 미검증이며 SDK를 업데이트하지 않았다.
