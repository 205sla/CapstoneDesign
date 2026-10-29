# 조정기 · 엔진 · 판단 AI — PPT용 간단한 구조도

[투명 배경 SVG](diagrams/architecture-simple-20261008.svg) · [흰 바탕 미리보기](diagrams/architecture-simple-20261008-preview.png)

![플레이어, 대화 AI, 조정기, 행동 AI, 게임 엔진의 연결](diagrams/architecture-simple-20261008-preview.png)

2026-10-08 코드 `cdb482e`와 사용자 제공 예시를 기준으로 핵심 구성 다섯 개만 표시했다. SVG는 **배경과 상자 채우기 모두 투명**하며 글자·선·화살표는 벡터다. 1480×700 비율, 맑은 고딕 기준으로 제작했다. PNG는 열람을 위한 흰 바탕 미리보기다.

AI는 **대화 AI와 행동 AI 두 개**다. 조정기·기억·Unreal 실행기는 일반 코드다. 조정기는 지시와 상태를 결합하고 행동 AI의 응답을 검사한 뒤 엔진 실행을 연결한다.

그림은 I 키 또는 실행 옵션으로 조정기를 활성화한 통합 경로다. 음성 후보의 화면 확정, 실행 직전 재관측, 취소·중복 제어는 단순화를 위해 생략했다. 상황 기반 자동 재판단·범용 다단계 계획·LoRA 학습·비교를 구현 완료로 표시하지 않는다.

구현 근거: [조정기](../../src/coordinator/coordinator.mjs), [행동 모델 어댑터](../../src/coordinator/chat-action-model.mjs), [준영 통합 경계](SJY_INTEGRATION.md), [패널 활성화](PANEL_SHORTCUT_20261008.md), [관측·실행 계약](INTEGRATION.md).

검수: 실제 Chrome 렌더로 한글과 배치 확인, 캔버스 밖 텍스트 0개, 모든 상자의 fill=none, 내장 래스터 이미지 0개. 새 모델 호출·엔진 빌드·게임 시험은 수행하지 않았다.

## 사용자 지시 → 행동 제안 순서도

[PPT용 투명 배경 SVG](diagrams/sequence-request-action-20261008.svg) · [흰 바탕 미리보기](diagrams/sequence-request-action-20261008-preview.png)

![사용자 지시 전달, 게임 상태 요청, 행동 판단과 실행기 전달 순서](diagrams/sequence-request-action-20261008-preview.png)

같은 날 사용자가 추가로 제공한 순서도의 문구·화살표·담당 표시를 그대로 벡터화했다. 1600×874 비율이며 캔버스는 투명하고 참여자 상자의 연한 파란색은 원본처럼 유지했다. 요청은 실선, 응답은 점선이다. “파란 발판”은 제공된 그림의 예시 문구다. 실제 모델 호출·게임 상태·통과 결과를 새로 검증한 기록이 아니다.
