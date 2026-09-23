# 동반자 AI 구조도

사용자가 제공한 논문 도식의 스타일을 참고해 내장 Imagegen으로 생성했습니다. 기존 게임 코드와 API 연동 코드는 변경하지 않았습니다.

- `01-remote-llm.png`: 원격 LLM + 게임별 사전 공략 없음. 기본 규칙, 행동 정의, 관측과 기억은 제공.
- `02-local-gemma.png`: 로컬 Gemma + 발견 조건에 따라 공개되는 사전 지식.
- `03-jev.png`: 원격 TypeSafe Jev + 사전 지식과 행동 후보. 작은 질문의 확률적 판단을 코드에서 조합.

공통: GPT-Live 음성 계층, 관측 제한, 기억, 행동 검증, Unreal 실행 및 실제 결과 피드백. GPT-Live는 별도 Slow Mind 계획자로 표현하지 않았습니다.

PNG 3장 모두 1536×1024이며, 실제 속도나 비용을 측정한 그림이 아닌 제안 구조도입니다. 이미지와 화살표, 모델명, 사전정보 조건은 육안 검토했습니다. 정확한 생성 프롬프트는 `PROMPTS.md`에 있습니다.

참고: [GPT-Live client delegation](https://developers.openai.com/api/docs/guides/live-delegation#configure-client-delegation), [Jev primitives](https://docs.typesafe.ai/primitives).
