# 2026-11-10 음성 끼어들기와 재생 버퍼 연결 종료 수정

기준 HEAD: ecbe1530d9ba9181c133421da40ad2c6d9922b99. 시작 작업 트리 깨끗함. 사용자 보고: 음성 버퍼 5초 제한으로 연결이 반복 종료됨. 이번에는 해당 사람 세션의 원본 PCM/패킷 기록을 확보하지 않았으므로 누적 속도의 원인을 확정하지 않았다.

## 원인과 변경 계층

- Unreal: 큐+수신 청크가 PCM 240,000바이트를 넘으면 StopVoice가 마이크·재생·세션을 모두 종료했다. 빠른 생성으로 미리 도착한 음성도 같은 조건에 해당한다. 5초 종료를 제거하고 60초(2.88MB)에서 재생만 초기화하며 경고를 남긴다. 정상 5초 초과 버스트는 보존한다. 60초 회복은 미재생 음성을 폐기하므로 무손실 복구가 아니다.
- 공통 native 통신: audio.clear는 StopPlayback만 호출한다. 음성 연결·마이크·게임 행동은 유지한다. 프록시부터 엔진까지 동일 WebSocket 순서를 이용한다.
- Live: 기존 PCM 발화 분할기를 재사용해 160ms 유음에서 재생 큐를 비우고 공식 session.instructions.append로 기존 발화 중단/새 입력 청취를 지시한다. 사용자 원문을 지시에 삽입하지 않는다. 사용자 발화 중과 출력 경계 전 음성은 재생하지 않지만 전사/판단 기록은 유지한다. 입력 종료 뒤 200ms 출력 무음 또는 수신 공백 500ms를 경계로 재개한다. **이는 휴리스틱이며 Live에는 response.cancel/출력 완료/응답 ID 경계가 없다. 중단 지시 ACK를 재개 신호로 사용하지 않는다.** 연속 음성이 이어지면 재개 지연, 중간 휴지에서는 이전 문장 일부 재개 가능성이 있어 실제 Live 검증이 필요하다.
- Realtime: 기존 speechStarted의 response.cancel을 유지하고 엔진 큐도 비운다. 취소된 response_id의 후속 오디오는 전달하지 않는다. 다음 새 응답에서만 출력 차단을 해제한다. response.created가 사용자 발화/commit보다 늦는 경합은 요청 revision으로 취소한다. 자동 interrupt_response는 기존 수동 취소 소유권 때문에 false를 유지한다.
- Realtime의 서버 대화 이력을 실제 청취 길이로 truncate하는 기능은 이번 범위에 없다. 전사와 실제 청취 구간을 같다고 간주하지 않는다.

## 검증

개발 사례: Live 유음 시작→audio.clear→기존 PCM 차단→무음 경계→새 PCM, Realtime 기존 응답 차단→새 응답 허용. 대조: 단일 20ms 잡음은 중단하지 않음, 마이크 mute/세션 종료/기존 역할·정보 질문·유지·취소 회귀 유지.

별도 순서 사례의 사전 기대: response.created 전에 발화 시작, 그리고 발화 commit까지 끝난 뒤 생성 ACK가 오는 경우 모두 이전 응답 취소/게임 실행 0/새 입력 보존. 두 사례 통과. 문장별 예외 없음.

- 관련 Node 최초 84/84 통과(인터페이스31 포함), 경합 사례 2개 추가 후 역할 테스트19/19 통과. 최종 합계는 동봉 node-tests.txt 참조.
- Unreal Editor Development 빌드 성공. UE_5.8 설치 엔진, MSVC14.44, Windows SDK10.0.22621.
- 실제 Unreal NullRHI GPTLive.Native 7/7 성공. 6초 버퍼 보존·audio.clear 후 큐 제거/연결 유지·61초 버퍼 복구/연결 유지 포함. 1개 경고는 의도한 과도 버퍼 복구 경고다. [원본 보고서](evidence/20261110-voice-barge-in/unreal-report.json).
- 첫 sandbox 회차 localhost EACCES 3건, 빌드 캐시 접근 거부. 실행 권한 적용 후 테스트/빌드 통과. 처음 Build.bat 호출은 공백 경로 오류로 실패해 UnrealBuildTool 직접 호출로 빌드했다.
- 실제 원격 모델/API 호출, 사람 마이크/스피커, 게임 화면 청취 시험은 미실행. 모의 프로토콜 성공을 실제 Live 중단 보장으로 표현하지 않는다.

## 적용 및 후속

Editor DLL은 빌드했다. 실행 중인 Node 중계 서버를 재시작하고 Unreal을 새로 열어 음성을 연결한다. 패키지 게임은 별도 패키징이 필요하다. AI가 긴 답변을 하는 도중 질문·정정·맞장구를 각각 넣어 이전 말이 남지 않고 새 답변이 들리는지 확인한다. 단순 말 시작은 게임 행동 취소가 아니며 행동 취소는 기존 두 AI 계약을 따른다.

학기 문서의 지정 형제 경로 ../게임캡스톤디자인이 이 PC에 없어 해당 현재현황/진행기록 연결은 수행하지 못했다. 저장소 문서에 근거를 보존하며 문서 폴더를 중복 생성하지 않았다. 커밋·푸시 없음.

공식 프로토콜 근거:
- https://developers.openai.com/api/docs/guides/voice-server-controls (Live 지시를 통한 중단과 별도 재생 제어)
- https://developers.openai.com/api/docs/guides/realtime-conversations (Realtime 수동 취소와 클라이언트 재생 제어)
