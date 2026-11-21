# 사용자 수정본의 구현 근거 보강

최종 파일: `output/Capstone_Weekly_20261121_Revised_Visuals.pptx`.

원본은 사용자가 제공한 `C:/Users/kevin/OneDrive/문서/카카오톡 받은 파일/Capstone_Weekly_20261121_Revised/Capstone_Weekly_20261121_Revised.pptx`이며 변경하지 않았다. 12장 구성과 원본 디자인·나머지 표·본문을 유지했다. 빠져 있던 표시 페이지 번호를 순서대로 정리했다.

- 3장: 실제 저장된 `experience:54`의 주체·구역·주황 레버·다리 활성화 변화·연결 ID·버전을 보여주는 이미지와 짧은 설명을 추가했다. `effect.*`는 원본 `fact.effects[0]`의 필드를 읽기 편하게 평탄화한 표시다.
- 4장: 추상적인 단계 표 대신 `agentic-puzzle-memory.mjs`의 실제 노트 생성 및 선택 ID 검사 코드를 삽입했다. 원본 L62–66, L131–132를 그대로 발췌했다.
- 7장: 기존 설명을 실제 Stage_02 next 질문·응답·검색/사용 근거 ID 이미지로 교체했다. 보존된 `summary.json`의 원문을 사용했다.

## 촬영·변환 범위

Computer Use 스킬과 가이드를 읽었으나 이번 채팅의 활성 도구에 필수 `node_repl`이 없어 Windows 앱 입력·화면 촬영은 수행하지 못했다. 사용자에게 이 제한을 알렸다. 포함 이미지는 실제 소스와 보존 데이터 발췌를 로컬 HTML에 표시한 뒤 기존 Edge의 headless 브라우저로 렌더링한 것이다. OS/IDE 화면이나 새 Unreal 게임 실행 장면으로 표현하지 않았다. 이미지 원본과 각 이미지의 표시 출처는 `evidence-images/provenance.json`에 있다. 새 게임 실행·모델 호출·프로젝트 코드 변경은 없다.

원본 PPTX의 Spaces 변환과 Artifact Tool 읽기가 실패해 패키지를 점검했다. 원본 슬라이드 마스터에 존재하지 않는 `slideLayout3.xml`, `slideLayout4.xml`을 가리키는 참조가 있었다. 실제 슬라이드가 사용하는 레이아웃은 유지하고 이 두 dangling 참조만 결과 파일에서 제거했다. 그 뒤 결과 파일의 Artifact Tool 읽기가 성공했다.

본문·표·테마를 재생성한 파일을 전달하지 않았다. 원본 OOXML 패키지에 필요한 변경만 적용했다. Artifact Tool로 최종 파일의 12장 전체를 직접 렌더링해 확인했고, 패키지 무결성·레이아웃·남은 네이티브 표 8개·최종 파일 재가져오기 검사를 통과했다. Microsoft PowerPoint COM은 이 환경에 설치 등록되어 있지 않아 실제 PowerPoint 앱에서 열어보는 검사는 하지 못했다.

빌드 코드·렌더·검증 기록은 `.build/patch-revised.py`, `.build/make-evidence-images.mjs`, `.build/verify-revised.mjs`, `.build/revised-final-validation.json`, `.build/revised-native-final/`에 있다.
