# 담당자 적용과 오류 검출

사용자 지시: 인터페이스를 제공하고 **실제 적용은 각 작업자가 수행**한다. 에이전트도 [계약](ACTION_CONTRACT.md)·[검사 방법](PROTOCOL.md)·생성 예제를 읽고 자신의 출력부터 검사한다.

| 담당(기존 역할 기준) | 적용 | 제출 근거 |
|---|---|---|
| 경민: 관측·맵 | capabilities, 권한, 근거리 후보, 접촉·장치 결과, Volume/기억 보존 | observation 및 범위 밖/플레이어 전용/remembered 거부 사례 |
| 준영: 모델·NPC | 후보 응답, move/interact 분리, hold 유지·해제, 실제 이벤트 | 모델 응답, 이동·레버·발판 trace와 실동작 로그 |
| 영호: 조정기·대화 | 협상/검증, 소유권, 취소/unknown/중복, 실제 결과 안내 | 왕복 audit와 늦은 응답/단절/중복 회귀 |

1. 제공된 테스트와 세 합성 trace를 검사한다.
2. 본인 출력 JSON을 validate한다. C++/Python도 생성 스키마를 사용할 수 있으며 교차 메시지는 공통 CLI audit로 확인한다.
3. v1과 분리된 개발 연결에서 양쪽을 v2로 맞추고 실제 입력·재관측·명령·결과를 trace에 저장한다. 키·녹음·불필요한 대화는 제외한다.
4. 자기 모듈 실패 사례를 의도적으로 재현하고 실제 게임 증거와 JSON 검사 결과를 구분한다.
5. 담당자·커밋·맵·실제 모델 ID·명령·결과·남은 문제를 기록한다. 상대 담당자가 같은 파일로 재검사한 뒤 통합한다.

| 오류 | 확인할 것 |
|---|---|
| unsupported_schema_version | v1/v2 혼용. 숫자만 바꾸지 않음 |
| required / unknown_field / enum | path 필드와 허용 행동. 검사 완화로 우회하지 않음 |
| undisclosed_target / capability_denied | 공개 범위·AI 사용 권한 |
| action_not_available / precondition_changed | 후보·guard·현재 상태. 재관측/재판단 |
| identity_mismatch / stale_observation | 이전 요청·epoch·revision 혼선 |
| operation_conflict / executor_busy | ID 재사용·미종결 동작·시험 실행기 충돌 |
| missing_evidence / cancel_unconfirmed / stop_unconfirmed | 실제 도착·조작·정지·해제 확인 누락 |
| event_order / event_transition | 중복·역순·종결 후 결과·accepted 누락 |
| incomplete_trace | 로그 누락/미종결. 성공 이벤트를 수작업으로 채우지 않음 |

v1 interact는 이동+조작을 분리한다. occupy_plate는 최초 접촉 완료이므로 hold로 단순 치환하지 않는다. hold_plate 통과 조건은 상위 목표로 옮기고 wait는 v1에만 남긴다.

게임에서 따로 확인: 거리·가림·높이, 실제 overlap, 안전한 이탈과 해제 실패, NavMesh 실패, 대상 제거/권한 변경, Volume 전환, 고정 시험 실행기와 제어권 충돌, Tab 전송 후 조작 복귀, 출구 클리어 분리. 해제를 확인하지 못하면 다음 실행을 막는다.

이번에는 실제 적용·엔진 빌드·종단 시연을 하지 않았다. 담당자 결과가 모이기 전 기본 런타임을 v2로 바꾸지 않는다.
