# 이삿짐 시뮬레이터 · 작업 규칙

- 공개 저장소: christian289-playground/dotnetwasm-moving. GitHub CLI와 원격 git 작업 전에 환경 변수 GH_TOKEN/GITHUB_TOKEN을 해제하고 gh api user --jq .login으로 christian289 확인, 다르면 gh auth switch -u christian289. 한국어로 결과를 보고한다.
- 커밋은 관례형 접두사와 한글 요약으로 쓴다. 요청한 배포 범위에서 검증 후 master로 한 번만 푸시한다. 강제 푸시, 검사 우회, 브랜치 보호 완화 금지.

## 사용 기술과 역할

- .NET 11(net11.0) WebAssembly로 C# 계산을 실행한다. Blazor 없이 Microsoft.NET.Sdk.WebAssembly와 JSExport로 연결한다. Sculta WASM이 통로 형상을 만들고 NVIDIA SimReady GLB가 가구 모형을 제공한다.
- 이사 장면은 기본 Three.js와 선택형 Silk.NET으로 그린다. GLB 읽기, 시점 조작, 가구 집기, 시작 시 가구 미리보기와 셰이더 본문은 항상 Three.js가 맡는다. `silk/switch.js`는 사용자가 Silk.NET을 선택할 때만 `./silk/_framework`를 불러오고 실패하면 안내 후 Three.js로 돌아간다.
- `silk/bridge.js`가 장면과 완성된 GLSL을 전달하면 C#이 보이는 물체 선별·정렬, 버퍼·텍스처, 그림자 맵, 유니폼과 Silk.NET.OpenGLES 그리기 호출을 맡는다. 렌더러 선택은 충돌·경로·하중 계산과 독립적이다.
- 독립 앱이며 목록은 https://christian289-playground.github.io/dotnetwasm-toy/ 이다. 이 저장소만 빌드·배포한다.

## 구현 방식

- `src/`는 시뮬레이터, `silk/`는 별도 .NET 렌더러와 연결 모듈, `web/`는 esbuild 브라우저 모듈, `src/wwwroot/`는 정적 화면·모형이다. 네이티브 빌드에 `dotnet workload install wasm-tools --skip-manifest-update`가 필요하다. Actions도 이 명령을 먼저 실행한다.
- `npm ci --ignore-scripts` → `npm run build` → `npm test` 후 필요시 `npm start`로 `/dotnetwasm-moving/`를 확인한다. GitHub Actions는 검사된 `artifacts/site/`를 Jekyll 없이 Pages에 직접 게시한다. `_framework/`, `silk/_framework/`와 `licenses.txt`의 Silk.NET 고지를 모두 포함한다.
- Three.js 앱 8개(moving, physics, goldberg, logistics, gripper, ct, vision, maker)는 `silk/`와 `scripts/renderers.mjs`를 동일하게 유지한다. `web/stage.js`에서 `WebGLRenderer`를 만든 직후 `createSwitch(renderer)`를 호출한다. 장면은 `output.render`, 가구 미리보기는 `renderer.render`를 쓴다.
- `bridge.js`의 `VIEW`·`ITEM`·`LIGHT`·`MATERIAL` 크기와 필드 순서는 `Frame.cs`의 구조체와 맞춘다. 좌표는 배정밀도로 계산하고 GPU에 넘길 때만 반올림한다. 새 GL 함수 포인터의 인자 형태는 `Signatures.cs`에도 선언해야 브라우저에서 런타임이 중단되지 않는다.
- `npm test`는 처음 정지한 `.stage`에서 두 렌더러의 픽셀을 비교한 뒤 Three.js로 복귀한다. `#narrow` 뒤에는 붉은 영역이 늦게 나타날 수 있어 그 시점에 비교하지 않는다.
- 자산과 WASM은 상대 경로, 대량 자료는 픽셀별 호출 대신 버퍼로 일괄 전달한다. SimReady 원저작자 NVIDIA, codepawl 변환 출처, CC BY 4.0 링크 및 변경 내역을 유지한다.

## 이삿짐 시뮬레이터 구조

- src/Passage.cs가 치수로 Sculta 코드를 쓰고, 브라우저에서 만든 입체의 삼각형을 되받아 충돌 상자로 나눈다. 화면의 통로와 판정용 통로를 따로 정의하지 않는다. 벽·천장·계단은 축에 나란한 면만 쓴다.
- src/Furniture.cs는 GLB의 collisionHulls(볼록 껍질)를 쓴다. 이 값은 이미 미터이므로 노드의 위치·회전만 적용하고 양자화용 scale은 곱하지 않는다.
- src/Scene.cs의 Clear가 유일한 연속 충돌 판정이다. 구간 전체를 덮도록 장애물을 키워 검사하고 닿으면 반으로 나눈다. 손 조작, 탐색, 다듬기, 재생 검증이 모두 이것을 거친다. 표본만 찍는 검사로 바꾸지 않는다.
- src/Planner.cs는 양방향 격자 탐색이며 Step(ms)로 나눠 실행해 화면을 멈추지 않는다. web/stage.js는 그리기와 포인터, web/app.js는 조작 흐름만 맡는다.

## 기술적 한계

- 탐색은 위치 5 cm, 회전 15°, 기울기 30°(한 축) 간격이다. 더 빠듯한 길은 놓칠 수 있으므로 "길을 찾지 못함"과 "약 N cm"로 표현한다. 문짝, 손잡이, 사람이 설 자리는 계산하지 않는다.
- 계단에서는 가구를 계단코를 이은 경사면 위에 얹힌 것으로 보고 높이를 정한다.

- GitHub Pages는 정적 호스팅이다. 서버, 교차 출처 격리 헤더, 공유 메모리에 의존하지 않는다. .NET은 단일 스레드로 실행하고 별도 Worker는 메시지로 통신한다. 사용자 자료는 브라우저 안에서만 처리한다.
- Silk.NET 렌더러는 점, 스키닝, 모프, 와이어프레임, 배경 텍스처, 점광원 그림자를 지원하지 않는다. Three.js의 `renderer.properties`와 `shadow` 내부 구조에 의존하므로 Three.js 갱신 시 픽셀 비교를 확인한다.
- WebGL 2 지원 브라우저가 필요하다. 변환된 모형과 단순화된 시뮬레이션은 실제 물체의 정밀 측정·판정을 대신하지 않는다.
