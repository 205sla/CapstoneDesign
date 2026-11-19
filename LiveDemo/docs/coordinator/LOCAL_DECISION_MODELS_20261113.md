# 로컬 결정 특화 모델 조사 — 2026-11-13

## 범위와 현재 결론

사용자 요청: Live 전사·대화 문맥·공개 관찰을 받아 코드가 제공한 available action 중 하나를 선택하고, 일반 코드가 구조체 변환·최신 권한/상태 검증·실행하는 구조에 쓸 로컬 결정 모델을 조사한다. OpenAI Decisions API와 유사한 용도의 공개 모델을 찾는 것이며 API 가중치의 로컬 배포를 뜻하지 않는다.

우선 비교 후보는 **Jev-Style-2B-Decision-v4**와 **Laya Multilingual**이다. 더 작은 비교 모델은 Jev-Style 0.8B v3, 게임별 추가 학습 연구 후보는 NanoJev다. 이는 공개 자료에 따른 선정 제안이며 사용자 확정 모델이나 성능 검증 결과가 아니다.

직접 확인: `nvidia-smi --query-gpu=name,memory.total --format=csv,noheader` 결과 RTX 4080 SUPER, 16,376 MiB. 모델 다운로드·설치·추론·학습·실제 Unreal 시험은 하지 않았다. Windows 네이티브/WSL 및 CUDA 커널 호환성도 미검증이다. 형제 학기 문서 폴더의 지정된 현재현황 경로는 존재하지 않아 이 저장소에 기록한다.

## 공개 후보

| 모델 / 원문 | 구조·배포 | 이 프로젝트에서의 판단 |
|---|---|---|
| [Jev-Style 2B v4](https://huggingface.co/chaoliangUNSW/Jev-Style-2B-Decision-v4) | Qwen3.5 기반 총 약 2.21B(시각 타워 포함). 선택지별 확률을 반환. Apache-2.0 가중치, CUDA/PyTorch 및 별도 GGUF 실행 경로 | 일반 선택·의도 분류를 위한 우선 후보. 공개 다국어 평가가 있으나 한국어 게임 대화 성능은 미확인 |
| [Laya Multilingual](https://huggingface.co/convaiinnovations/laya-multilingual) | mmBERT 기반 322M, 비자기회귀 결정 헤드. Apache-2.0, Python `laya` 실행 | 작은 메모리와 한국어 평가 근거가 있는 비교 후보. 카드의 한국어 MASSIVE 20선택 정확도 49%는 즉시 제품 적용을 보장할 수준의 근거가 아님 |
| [Jev-Style 0.8B v3](https://huggingface.co/chaoliangUNSW/Jev-Style-0.8B-Decision-v3) | 0.8B, 동적 선택지·조건·점수, Apache-2.0. Q4_K_M 파일 약 0.53GB | Unreal과 함께 돌릴 때 자원 경합을 줄일 소형 비교군. 파일 크기는 실제 VRAM 사용량과 다름 |
| [NanoJev](https://huggingface.co/C-Tianyu/NanoJev) / [코드](https://github.com/TianyuCodings/NanoJev) | Qwen3-0.6B + 결정 헤드. 완전한 체크포인트와 학습·추론 코드 공개. 코드 MIT, 기반 모델 라이선스 별도 | 현재 가중치는 Maze/Snake/ViZDoom 네 과제에 학습됨. 한국어 자유 지시용 범용 모델로 판단하지 않음. 자체 행동 데이터 학습 연구에 적합 |
| [Kev-4B](https://huggingface.co/jaredpalmer/kev-4b) | Qwen3.5-4B-Base + LoRA + pointer head. Apache-2.0, 전용 실행 코드 | 카드의 언어는 영어. 상주 GPU 메모리 14.3GB 및 24GB GPU 권장으로 16GB GPU에서 Unreal 동시 구동의 첫 후보로는 후순위 |

라이선스는 카드 표시와 공개 소스 기준이다. 특히 Jev-Style은 버전별 학습 데이터·교사 출력의 출처와 별도 조건을 공개하므로 가중치 라이선스를 데이터 전체에 대한 동일 허가로 해석하지 않는다.

## 속도 근거의 범위

- Jev-Style 2B v4: 제작자 측정 A100 80GB, BF16, CUDA graphs, 요청 750개의 프로세스 내부 시간 중앙값 16.4ms/p95 211ms. 모델 로드·graph recording 제외, GPU에 다른 작업 없음. 4080 SUPER/Unreal 동시 실행 성능이 아니다.
- Jev-Style 0.8B v3: 제작자 RTX 5090, FP32/CUDA graphs, warm 요청 1,000개 중앙값 11.3ms/p95 160.9ms. 비교 설정에서 입력 길이에 따라 지연이 커짐.
- Laya Multilingual: 카드에 단일 질문 32.8ms와 T4의 배치 처리량 보고가 있다. 입력이 길어지면 비용이 증가하며 Apple GPU 약 4,000토큰 사례는 약 1.7초다. 서로 다른 장비·길이의 숫자를 직접 순위화하지 않는다.
- Kev-4B: 카드의 L40S/BF16, 새 짧은 상태·6질문 중앙 모델 시간 41.5ms. 현재 PC 실측이 아니다.

출력 토큰을 순차 생성하지 않는 방식은 기존 후보별 JSON 생성 호출의 비용을 줄일 가능성이 있다. 그러나 긴 상태 입력을 읽는 비용, 후보 수, 호스트 왕복, CUDA 커널 및 Unreal GPU 경합은 남는다. 현재 프로젝트의 4.6–5.2초 후보 평가 관측과 위 공개 숫자의 비율을 제품 개선 배수로 주장하지 않는다.

## 최신 버전과 실행기 주의

[Jev-Style 2B v4.2](https://huggingface.co/chaoliangUNSW/Jev-Style-2B-Decision-v4.2)는 공개됐지만 제작자가 diagnostic continuation으로 명시한다. 사전 상대 calibration guard를 통과하지 못했고 원래 결정은 keep_v4였다. 공개 점수 향상만으로 기본 추천을 최신 버전으로 바꾸지 않는다.

[v4.2 GGUF 카드](https://huggingface.co/chaoliangUNSW/Jev-Style-2B-Decision-v4.2-GGUF)는 Q4_K_M 1.27GB/Q8_0 2.01GB를 제공하지만 custom block-attention/verdict scorer가 필요하다고 명시한다. Hugging Face 자동 생성의 일반 앱 실행 예시보다 모델 작성자의 실제 프로토콜을 우선한다. 일반 LM Studio/Ollama 채팅 완료 API에 파일만 바꾸면 같은 결정 확률을 얻는다고 보장할 수 없다.

Laya Multilingual은 기본 1,024토큰에서 긴 입력이 잘릴 수 있으며 `max_len=8192`를 명시할 수 있다. 장문 성능과 기본 과신을 카드가 별도 경고한다. 100개 이상의 언어 지원 주장을 한국어의 지칭·정정·조건부 협동 성능으로 확대하지 않는다.

## 대안과 제외 이유

[Simple Jev](https://github.com/featherless-ai/simple-jev)는 별도 학습된 모델이 아니라 기존 공개 LLM의 다음 토큰 logits로 선택지 점수를 읽는 로컬 실행 프레임워크다. Transformers/PyTorch, 공통 입력 prefix 재사용, 서버가 JSON 조립. 현재 일반 LLM에 대해 JSON 생성과 logits 선택을 비교하면 모델 교체 효과와 출력 방식 효과를 구별하는 기준선이 된다. 기존 GGUF 서버와의 즉시 호환은 확인하지 않았다. 출력 확률은 정답 확률로 보정됐다고 가정하지 않는다.

[Perplexity pplx-decider-v1.1-27b](https://huggingface.co/perplexity-ai/pplx-decider-v1.1-27b)는 전용 결정 모델이지만 원문 실행 조건이 가중치 약 49GiB + 작업 메모리이며 접근 인증 안내도 있다. 현재 장비의 우선 후보에서 제외한다. 양자화 파생본이 원본 attention/readout·보정을 재현하는지는 확인하지 않았다.

## 후속 비교 제안 — 미실행

1. Jev-Style 2B v4와 Laya Multilingual을 동일 한국어 입력·공개 상태·후보로 비교하고, 자원 경합이 크면 0.8B v3를 추가한다.
2. 후보 평가만 대체하는 과제와 전사에서 행동을 직접 고르는 과제를 따로 측정한다. 전자는 이미 올바른 목표·대상을 받은 조건, 후자는 지칭·정정·대화 문맥 해석까지 요구한다.
3. 물리 행동 후보 외 keep/cancel/clarify 등 유효한 비실행 결정을 제공한다. 최신 요청 revision, 관찰 범위, 권한, 실행 중 상태는 코드로 검증한다. 모델이 숨은 맵 정보나 실행 권한을 만들지 않는다.
4. 명확한 지시, 대상 2개 이상의 모호성, 부정, 정정, 취소, 질문, 이미 완료한 행동, 유지 중 후속 지시를 포함한다. 표현·배치·객체 ID가 다른 별도 평가의 기대값을 실행 전에 고정한다.
5. 정확도·잘못된 실행·필요한 질문 누락과 p50/p95 지연, 입력 길이, 후보 수, GPU 메모리 및 Unreal 동시 실행 영향을 측정한다. 시작/로드 시간과 warm 판단 시간을 분리한다. 확률 임계값 조정에는 별도 calibration 사례를 사용한다.

이번 작업은 조사와 문서 갱신이다. 런타임·설정·v1/v2 계약은 변경하지 않았고 인터페이스 시험을 새로 실행하지 않았다. 새 실험 원본이 생기면 기존 evidence 규칙, 임시 검사 코드는 local-checks 규칙을 따른다.
