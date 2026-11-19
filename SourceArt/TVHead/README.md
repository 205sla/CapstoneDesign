# TV 오브젝트 헤드 원본 (SourceArt/TVHead)

2026-11-12 작성. 레트로 CRT TV 형태의 AI 동료 머리 **원본 에셋**과 표정 텍스처다. 이 문서는 Blender 원본을 설명한다. 같은 날 후속으로 Unreal 임포트·`BP_AICharacter` 부착·런타임 머티리얼·독립 표정 서비스를 구현했다. [실행과 검증](../../LiveDemo/docs/coordinator/TV_HEAD_EXPRESSIONS.md)을 함께 확인한다.

## 출처와 라이선스

- 이 프로젝트를 위해 새로 만든 **원본 절차적 에셋**이다. 형상·머티리얼·표정 마스크는 모두 코드로 생성했다. Blender 5.2.3 LTS RC와 Claude Opus 5.5를 사용했다(2026-11-12).
- 외부 모델·텍스처·HDRI, 유료 3D 생성기, 이미지 생성 모델은 사용하지 않았다. 미리보기 `expressions.png`의 라벨 글자만 Blender 내장 기본 폰트로 렌더링했다(내보낸 에셋에는 없음).
- 배포 라이선스는 팀 저장소 정책을 따른다.

## 파일

| 경로 | 내용 |
|---|---|
| `TVHead.blend` | `TVHead` 장면 하나만 있는 편집용 원본. 모디파이어가 살아 있고 텍스처는 상대 경로(`//Expressions/...`)다 |
| `Exports/TVHead.fbx` | 게임용 메시 2개(`TVHead_Shell`, `TVHead_Screen`). 카메라·조명·스튜디오 없음 |
| `Exports/TVHead.glb` | 같은 두 메시의 glTF 바이너리. 화면 머티리얼은 근사치다(아래 한계 참조) |
| `Exports/TVHead_export_report.json` | 실제 메시 수치·경계·슬롯, FBX 재임포트 검사, 파일 SHA-256 |
| `Expressions/` | 표정 8종 마스크, 채널 마스크, `catalog.json`, 2D 시트 `expression_sheet.png` |
| `Previews/hero.png` | 1600×1200 3/4 아트 미리보기(EEVEE 64샘플, 컴포지터 bloom) |
| `Previews/front.png` | 1200×1000 정면 직교 미리보기 |
| `Previews/expressions.png` | 2000×1100 TV 8대 표정 라인업(라벨 포함) |
| `../../Tools/TVHead/build_tv_head.py` | 장면·형상·머티리얼·내보내기·렌더 생성기 |
| `../../Tools/TVHead/tv_expressions.py` | 표정 마스크 생성기(numpy SDF, Blender 없이도 실행 가능) |

미리보기 PNG는 **아트 확인용**이며 Unreal 실행 증거가 아니다.

## 재생성

```text
# 전체(표정 PNG → 장면 → FBX+재임포트 검사 → 미리보기 3장 → TVHead.blend 저장), 약 5초
blender --background --factory-startup --python Tools/TVHead/build_tv_head.py -- --all
# GLB는 별도 프로세스로 실행한다(아래 한계 참조), 약 1초
blender --background --factory-startup --python Tools/TVHead/build_tv_head.py -- --glb
# 표정만 다시 만들기
python Tools/TVHead/tv_expressions.py --out SourceArt/TVHead/Expressions
```

- 일괄 실행은 빈 factory 세션에서 장면을 새로 만든다. 열려 있는 사용자 파일은 건드리지 않는다.
- 실행 중인 Blender 안에서는 모듈을 불러 `build()`, `export_all()`, `render_preview("hero"|"front"|"lineup")`을 호출한다. 생성기는 `tvhead_generated` 태그가 붙은 자기 데이터만 지우고 다시 만든다. 다른 장면·객체는 건드리지 않는다.
- 이번 동일 환경에서 표정 PNG·GLB·형상의 반복 생성을 확인했다. Blender·라이브러리 버전이 바뀌면 해시를 다시 비교한다. FBX는 생성 시각이 파일에 들어가 해시가 매번 바뀐다.

## 단위·축·원점

| 항목 | 값 |
|---|---|
| Blender 단위 | Metric, 1 unit = 1 m, scale 1.0 |
| 원본 축 | +Z 위. **화면은 −Y를 향한다**(Blender Front 뷰). 시청자 기준 오른쪽이 +X |
| 원점 | **부착점 = 목 마운트 밑면 중심 (0,0,0)**. 모든 메시가 단위 변환(identity)이다 |
| 전체 경계 | X −0.22…+0.22, Y −0.1545(노브 앞)…+0.16, Z 0…0.39 m → **44 × 31.45 × 39 cm**(캐비닛 36 cm + 목 마운트 3 cm) |
| FBX 헤더(실측) | UnitScaleFactor 1.0(cm), UpAxis Y, FrontAxis +Z, CoordAxis X. 정점이 cm로 기록된다 |

Unreal 변환은 기본 FBX Static Mesh 임포트와 Blender→UE 표준 관례를 따른 **예상값**이다. 에디터에서 확인하지 않았다.

- 크기 44 × 31.45 × 39 uu, 위쪽 +Z, 피벗은 부착점.
- 화면은 Unreal 메시 공간에서 **+Y**를 향할 것으로 예상한다(Blender −Y → UE +Y). 액터 전방 +X를 보게 하려면 부착 시 상대 Yaw −90°를 시작값으로 확인한다.
- 실제 소켓 축은 `BP_AICharacter`를 확인한 뒤 회전·스케일을 조정한다.

## Blender 계층 (`TVHead` 장면)

```text
TVHead (collection)
├─ TVHead_Export
│  └─ TVHead_Root (Empty, 원점)
│     ├─ TVHead_Shell      캐비닛 로프트 + 모디파이어 [Vents: Boolean Exact(재질 Transfer) → SmoothByAngle: GN 35°]
│     ├─ TVHead_Controls   노브 2개(널링·지시선), 앰버 전원등과 테두리
│     ├─ TVHead_NeckMount  목 마운트(회전체)
│     └─ TVHead_Screen     곡면 4:3 디스플레이(평면 투영 UV)
├─ TVHead_Cutters   TVHead_Cutter_Vents (숨김·렌더 제외, 통풍구/스피커 슬롯 절단용)
├─ TVHead_Studio    바닥 사이클로라마, Area 조명 4개, TVHead_Cam_Hero, TVHead_Cam_Front
└─ TVHead_Lineup    (기본 exclude) 표정 라인업용 고정 사본 8쌍 + 라벨, 전용 조명, TVHead_Cam_Lineup
```

내보내기는 **안전 복제본**에서만 모디파이어를 적용한다. 평가된 Shell + Controls + NeckMount를 합쳐 새 메시 하나를 만들고 Smart UV Project로 UV0를 다시 만든 뒤 `TVHead_Shell`로 내보낸다. 원본 오브젝트와 모디파이어는 그대로다. Bevel 모디파이어는 쓰지 않았다. 둥근 모서리는 로프트 단면으로 모델링했다.

## 게임 메시 실측 (내보낸 FBX/GLB)

| 메시 | 정점 | 면 | 삼각형 | 머티리얼 슬롯(순서) |
|---|---:|---:|---:|---|
| `TVHead_Shell` | 3,125 | 2,732 | **6,128** | 0 `M_TVHead_Plastic` 2,108 · 1 `M_TVHead_Bezel` 1,940 · 2 `M_TVHead_Trim` 1,728 · 3 `M_TVHead_PowerLED` 352 |
| `TVHead_Screen` | 825 | 768 (quad) | **1,536** | 0 `M_TVHead_Display` |
| 합계 | | | **7,664** (목표 < 20k) | |

- 캐비닛 본체는 불리언 후에도 닫힌 manifold다(비manifold 0).
- Shell의 경계 엣지 96개는 캐비닛 안쪽에 숨은 전원등 부품 뒷면 끝이다. Screen의 112개는 의도한 화면 외곽선이다(단면 곡면).
- 스무딩: 35° 기준 sharp edge 노멀, FBX smoothing groups(Face).
- UV0: Shell은 Smart UV로 펼쳤으며 페인트 텍스처는 없다. Unreal 라이트맵 UV 설정·검증은 후속이다. Screen은 표정 전용 평면 UV다.
- 화면 가시 영역: 0.300 × 0.225 m(4:3), 중심 Z 0.2245 m, 모서리 반경 0.023 m, 돔 높이 10 mm.
  - 가장자리는 Y −0.1235, 중앙은 −0.1335로 프레임 면(−0.14) 안쪽에 들어가 있다.
  - 화면 앞을 가리는 숨은 박스는 없다. 화면 뒤쪽은 어두운 Bezel 판으로 닫혀 있다.

## 머티리얼 슬롯

| 슬롯 | 용도 | Blender 미리보기 값 |
|---|---|---|
| `M_TVHead_Plastic` | 따뜻한 오프화이트 케이스, 노브 지시선 | Base (0.50, 0.445, 0.355) linear, Roughness 0.44, 미세 노이즈 bump(미리보기 전용) |
| `M_TVHead_Bezel` | 짙은 차콜 내부 베젤, 통풍구 안쪽, 이음새 홈, 화면 뒤판 | (0.017, 0.018, 0.020), R 0.55 |
| `M_TVHead_Trim` | 그래파이트 노브·전원등 테두리·목 마운트 | (0.055, 0.052, 0.049), R 0.36 |
| `M_TVHead_PowerLED` | 앰버 전원등 | Emission (1.0, 0.45, 0.06) × 14 |
| `M_TVHead_Display` | **교체 가능한 화면 머티리얼** | 어두운 유리 + `ExpressionMask` 이미지 → 청록 발광 |

`M_TVHead_Display`의 노드는 Unreal Dynamic Material Instance의 미리보기 근사다. 노드 이름: `ExpressionMask`(교체할 텍스처), `FaceGain` 1.0, `BaseGlow` 0.012, `ScanlineAmount` 0.16(150줄), `EmissionStrength` 3.2, `PhosphorColor` (0.05, 1.0, 0.70) linear, 4:3 비네트.

Unreal 머티리얼의 제안 파라미터는 아래와 같다. 아직 구현하지 않았다.

- 텍스처: `ExpressionA`/`ExpressionB` + `Blend`
- 입·눈: `MouthOpen`(닫힘→열림 또는 채널 G→B), `Blink`
- 표시: `Intensity`, `PhosphorColor`, `BaseGlow`, `ScanlineAmount`

## 표정 텍스처 (`Expressions/`)

- 8종 ID: `neutral`, `happy`, `encouraging`, `curious`, `confused`, `surprised`, `concerned`, `apologetic`(기본 `neutral`).
- 프레임 파일:
  - `<id>.png`: 눈 뜸 + 입 닫힘(기본)
  - `<id>_open.png`: 입 열림(음량 애니메이션)
  - `<id>_blink.png`: 눈 감음
- 채널 파일 `Channels/<id>_channels.png`: R = 눈·눈썹·표식, G = 입 닫힘, B = 입 열림. 합성은 `max(R, lerp(G, B, MouthOpen))`.
- 규격: 512×512, 검정 배경(0) / 흰 발광(255), 안티앨리어스. 데이터 마스크이므로 sRGB 끔(Unreal) / Non-Color(Blender), Clamp.
  - 프레임은 8-bit grayscale PNG, 채널은 RGB다.
- UV 규약: u 0→1 = 정면에서 본 화면 왼쪽→오른쪽, v 0→1 = 아래→위. PNG 첫 행이 화면 위쪽이다. Unreal 임포트 후 표정 상하 방향을 먼저 확인하고 머티리얼 V 반전이 필요한지 판단한다.
  - Blender 렌더에서 얼굴이 바로 서 있고 눈 하이라이트가 시청자 오른쪽에 있는 것을 확인했다.
- 4:3 보정: 정사각 텍스처가 4:3 화면에 늘어나므로 도형을 물리 단위로 그렸다. 원은 화면에서 원으로 보인다. 머티리얼에서 U를 다시 스케일하지 않는다.
- 공통 배치: 눈 중심 UV (0.277, 0.576)/(0.723, 0.576), 입 중심 (0.5, 0.246), 선 굵기 동일.
  - 안전 영역은 u 0.06–0.94, v 0.08–0.92다.
  - 표정별 실제 내용 경계는 `catalog.json`의 `content_bounds_uv`에 있으며 모두 안전 영역 안이다(최대 v 0.918).
- 구분 설계:
  - `curious`는 같은 크기의 눈, 한쪽 눈썹만 높게 아치, 작은 반미소다. `confused`는 o_O 크기 차이, 한쪽 올림/한쪽 찌푸림, 기울어진 물결 입이다.
  - `concerned`는 뜬 눈에 바깥쪽이 처진 걱정 눈꺼풀, 안쪽이 올라간 눈썹, 작은 찡그림이다. `apologetic`은 반쯤 내리깐 시선, 낮은 처진 눈썹, 땀방울, 작고 낮은 입이다.
  - `happy`는 감은 ^^ 눈과 큰 웃음이다. `encouraging`은 아래 눈꺼풀이 올라간 밝은 뜬 눈, 부드럽게 올린 눈썹, 부드러운 미소다.
  - 색은 모두 같으며 형태만으로 구분한다.
- `catalog.json`에 파일·SHA-256·의도·설계 설명·채널·UV 규약·Unreal 권장 설정이 정의돼 있다. 표정 강도는 별도 텍스처가 아니라 머티리얼 `Intensity`로 다루는 것을 전제로 한다.

## 이번에 확인한 것

- 생성기 단독 실행에서 `--all`과 `--glb` 모두 exit 0이다.
- 저장한 `.blend`를 별도 프로세스로 열어 확인했다.
  - `TVHead` 장면 하나, 계층, 모디파이어, 상대 텍스처 경로가 기대대로다.
  - 평가된 Shell 면 1,560개로 불리언이 동작한다.
- FBX를 다시 임포트한 결과 두 메시 모두 경계·identity 변환·슬롯 순서가 일치했다. GLB도 다시 임포트해 경계·슬롯·삼각형 수가 같았다.
- MCP `look`과 렌더 PNG로 정면·3/4·측면·후면·하부를 시각 확인하고 아래를 고쳤다.
  - 과노출과 밝은 화면 유리
  - 라인업 화면의 큰 반사
  - 화면 면 방향
  - 정면 카메라 프레이밍

## 남은 한계

- **Unreal 미검증**: 임포트 축·스케일, 소켓 부착, 몸 비율, 충돌/NavMesh, 게임 거리 가독성, 런타임 DMI는 확인하지 않았다. `BP_AICharacter`의 머리·소켓도 보지 않았다.
  - 목 마운트(지름 10.8 cm, 높이 3 cm 노출)가 기존 목과 겹칠 수 있다. 크기·위치는 Unreal에서 부착 스케일로 조정하는 것을 전제로 한다.
- **glTF 내보내기 크래시**: Blender 5.2.3 LTS RC에서 glTF 내보내기가 `TVHead` 장면(컨텍스트 override)으로 실행될 때 `EXCEPTION_ACCESS_VIOLATION`(depsgraph `BKE_base_eval_flags`)으로 종료됐다.
  - 개발 중 실행 중인 세션도 한 번 종료됐다.
  - 우회책으로 `export_glb()`가 배치 세션의 빈 호스트 장면에 메시만 연결해 내보낸다. 실행 중인 Blender에서는 `export_all()`(FBX 전용)만 쓴다.
  - GLB의 화면 머티리얼은 노드 구성상 표정 텍스처가 연결되지 않는 근사치다.
- 충돌 메시·LOD는 없다. Shell에는 페인트 텍스처가 없고, 미세 질감 bump는 Blender 미리보기 전용이다.
- 입 애니메이션 프레임은 닫힘/열림 2단계다. 듣는 중·연결 끊김 표시, 강도별 변형은 아직 없다.
- 표정 의미의 적합성은 디자인 의도일 뿐 사람 평가를 하지 않았다.
