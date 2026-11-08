# Qwen3 규칙 발견 학습 파일럿 — 2026-11-05

사용자가 승인한 Qwen3-1.7B 소규모 학습과 학습 전후 비교 기록이다. 검수한 R1 학습8개, R2 검증12개, R3 평가8개를 사용했다. 단일 seed의 형식·행동 진단이며 실제 모델의 Unreal 클리어율 측정은 포함하지 않는다.

## 고정한 조건

- 로컬 Qwen/Qwen3-1.7B revision `70d244cc86ccca08cf5af4e1e306ecf908b1ad5e`.
- BF16 LoRA, rank16/alpha32/dropout0.05, 3에폭, 학습률0.0001, seed42.
- microbatch1/gradient accumulation8, 총3 optimizer step. 첫 step 학습률은 warmup에 따라0이다.
- 기존 Training/train.py와 completion-only loss를 사용했다. max-length4096, 입력 잘림 없음.
- 추론은 동일 입력28개, greedy/non-thinking/BF16, 최대700 새 토큰으로 고정했다.
- 요청의 JSON schema는 Transformers 강제 디코딩에 적용하지 않았다. 원래 runtime 메시지는 그대로 사용하므로 API 서버가 schema를 강제하는 조건과 구별한다. 출력 형식 실패만으로 규칙 추론 능력의 유무를 판정할 수 없다.
- 실행 전에 experiment-plan.json에 설정과 판정 기준을 기록했다. 평가 결과에 맞춘 학습 반복이나 하이퍼파라미터 선택은 하지 않는다.

## 실행과 원본

저장소 루트에서 실행한다. 각 출력은 새 디렉터리를 지정한다.

```powershell
& Training/.venv/Scripts/python.exe LiveDemo/training-prep/evaluate-rule-model.py --requests Training/rule-reviewed-20261105-v2/adapter-replays.jsonl --output Training/runs/rule-qwen-baseline-new
& Training/.venv/Scripts/python.exe Training/train.py --data-dir Training/rule-sft-20261105 --output Training/runs/rule-qwen-lora-new --precision bf16 --epochs 3 --max-length 4096 --learning-rate 0.0001 --completion-logits-only
& Training/.venv/Scripts/python.exe LiveDemo/training-prep/evaluate-rule-model.py --requests Training/rule-reviewed-20261105-v2/adapter-replays.jsonl --adapter Training/runs/rule-qwen-lora-new/adapter --output Training/runs/rule-qwen-after-new
node LiveDemo/training-prep/score-rule-model.mjs Training/rule-reviewed-20261105-v2/adapter-replays.jsonl Training/runs/rule-qwen-after-new/outputs.json Training/runs/rule-qwen-after-new/scores.json
```

실제 실행 디렉터리 이름은 위 new 대신20261105다. 어댑터는 `Training/runs/rule-qwen-lora-20261105/adapter`에 보존한다. 약69.8MB adapter_model.safetensors와 tokenizer/config를 저장하고 다시 로드했다. 학습 로그는 `Training/rule-sft-20261105/training-console.log`, 설정·환경·해시는 해당 run.json에 있다.

학습과 validation loss 계산에32.50초, PyTorch 최대 할당6,434,892,800바이트(약5.99GiB)를 사용했다. 평균 학습 loss3.7241, 학습 후 validation loss3.4058이다. 학습 loss 기록은3.8521→3.8521→3.4682이며 행동 정확도와 별도로 해석한다.

## 비교 판정

JSON 파싱, finish_reason=stop, 실제 validatePlan 계약을 모두 통과한 응답을 형식 통과로 센다. 행동 정확도는 형식 통과 응답의 candidate_id가 사전에 승인된 정답과 일치할 때만 센다. 이번 승인28개는 각각 유효 행동이 하나다. 원시 출력의 다른 키를 사후 보정해 성공에 넣지 않는다.

가설은 원시 응답에 명시된 가설을 공개 이력과 대조한다. 모순되거나 근거 이상으로 단정하면 unsupported, 가설 필드가 없거나 파싱 불가하면 unassessable로 기록한다. 에이전트 검토이며 사람 평가와 구별한다.

학습 전후28개씩 모두 생성하고 저장 어댑터 재로딩까지 확인했다.

| 지표 | 학습 전 | 학습 후 |
|---|---:|---:|
| 학습 입력 계약/행동 통과 | 0/8 | 0/8 |
| 검증 입력 계약/행동 통과 | 0/12 | 0/12 |
| 평가 입력 계약/행동 통과 | 0/8 | 0/8 |
| 전체 길이 초과 | 5/28 | 24/28 |
| 전체 생성 시간 합계 | 229.11초 | 1115.25초 |

각 행의 통과 수는 계약을 만족하며 올바른 행동을 고른 응답 수다. 형식 통과 자체도 모두0이었다. 일부 원시 응답은 candidate 등의 다른 키로 행동을 표현했지만 runtime 계약이 거부하므로 성공으로 세지 않았다. 응답 schema 강제생성 없이 메시지만 제공한 조건이라 형식 실패와 내재적 추론 능력을 동일시할 수 없다.

R3 가설·예측의 Codex 의미 검토는 학습 전 supported0/unsupported1/unassessable7, 학습 후0/2/6이다. 학습 전 한 응답은 비활성인 레버를 활성→비활성으로 예측했다. 학습 후 두 응답은 두 레버가 필요한 조건에서 한 레버를 해제해도 문이 열리거나 열린 상태가 유지된다고 예측했다. 나머지는 길이 초과 또는 hypothesis 필드 누락으로 판정 불가다. 사람 평가가 아니며 결과 전체에서 가설 정확도를 추정하기에는 출력 실패가 많다.

이번 파일럿에서 실행 가능한 응답의 개선은 확인되지 않았고 입력 복사·길이 초과가 증가했다. 학습8개·단일 seed·실제 가중치 갱신이 있는 step2회·학습에 없는 AND 계열·비강제 JSON 추론 조건이 함께 작용할 수 있다. 이 실행만으로 어느 요인이 원인인지 확정하지 않는다. 실제 게임 일반화나 학습 방법 전체의 실패로 확대 해석하지 않는다.

`Training/rule-sft-20261105/comparison.json`에 점수·원문 해시·어댑터 해시를 보존했다. `semantic-review.json`에 사례별 의미 검토를 기록했다. 원문은 두 평가 디렉터리 outputs.json, 계약 오류는 scores.json에 남겼다. 학습 전후 각각 생성이 정상 종료됐다. 인터페이스31/31도 통과했다.
