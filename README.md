<div align="center">
  <img src="icons/icon.svg" alt="DocMorph 아이콘" width="64" height="64" />
  <h1>DocMorph</h1>
  <p>
    스캔한 JPG 이미지를 폴더 단위로 정리·편집하고, 검색 가능한 PDF로 변환하는 Windows 데스크톱 앱
  </p>
  <p>
    <strong>폴더 열기 → OCR 및 페이지 정렬 → 비파괴 편집·미리보기 → PDF 내보내기</strong>
  </p>
  <p>
    <code>Tauri v2</code> · <code>Rust</code> · <code>React 19</code> · <code>TypeScript</code> · <code>Tailwind CSS v4</code> · <code>PaddleOCR v5 / Windows OCR</code>
  </p>
</div>

---

## 주요 기능

- **듀얼 OCR 및 증분 분석**
  - 고정밀 **PaddleOCR v5 한국어 ONNX 모델**(기본)과 **Windows OCR** 엔진을 선택할 수 있습니다.
  - 이미 OCR이 끝난 페이지는 건너뛰고 새로 추가되었거나 편집된 페이지만 빠르게 처리하는 **증분 OCR**(`미분석 N장 OCR & 정렬`)을 지원합니다.
- **페이지 번호 인식·정렬 및 검색**
  - 본문과 하단 페이지 번호 영역을 추출해 5가지 정렬 방식(**페이지 번호순(미인식 위치 유지 / 맨 앞 / 맨 뒤)**, **파일명순**, **직접 정렬**)을 제공합니다.
  - `전체 / 인식됨 / 중복 / 미인식` 필터와 파일명·OCR 본문 검색으로 문제를 바로 찾을 수 있습니다.
  - 페이지 번호 수동 지정·복원과 썸네일 **드래그 앤 드롭 직접 순서 변경**(`직접 정렬` 모드 자동 전환)을 지원합니다.
- **비파괴 이미지 편집 (원본 JPG 보존)**
  - 원본 이미지 파일을 덮어쓰거나 재압축하지 않고, `EXIF 방향 보정 → 90° 회전 → 미세 각도 보정 → 영역 자르기` 변환 값으로 저장해 썸네일·미리보기·OCR·PDF에 동일하게 반영합니다.
  - 크게 보기 화면에서 수평·수직 기준선 격자와 실시간 미리보기를 보며 **`0.1°` 단위(`-15.0° ~ +15.0°`) 기울기 보정**과 8방향 핸들 크롭 편집을 할 수 있습니다.
  - 썸네일 그리드 다중 선택(`체크박스`, `Ctrl`/`Shift+클릭`) 및 크게 보기 우측 **적용 대상 선택 패널**(현재 이후·전체·홀수·짝수·반전·직접 범위 입력·개별 클릭)으로 원하는 페이지만 골라 일괄 자르기를 적용하거나 해제할 수 있습니다.
- **검색 가능한 PDF 내보내기**
  - 현재 페이지 순서와 편집 상태를 기준으로 긴 변 최대 해상도(`1200 / 1600 / 2000 / 2400px` 또는 원본)와 JPEG 품질(`40 ~ 95`)을 조절해 PDF로 저장합니다.
  - **OCR 텍스트 레이어 포함**을 켜면 PDF 본문 검색·복사가 가능하며, 기존 OCR 결과를 재사용하고 미분석 페이지는 내보내기 중 자동으로 인식합니다. 옵션을 끄면 이미지 중심의 PDF를 생성합니다.
- **폴더별 작업 자동 저장·복원 및 파일 관리**
  - 작업 상태가 이미지 폴더의 `.docmorph.json`에 백그라운드 자동 저장되며(`docmorph.json`, `docmorph-backup.json` 복원 호환), 폴더를 다시 열거나 새로고침하면 기존 작업을 복원하고 새로 스캔된 JPG만 대기 상태로 병합합니다.
  - 폴더 탐색기(빠른 실행 포커싱·새로고침)와 우클릭 메뉴·`Delete` 키를 통한 휴지통 파일 삭제를 지원합니다.

---

## 시작하기

### 사전 요구 사항 (Windows)

- Windows 및 Microsoft Edge WebView2 Runtime
- Microsoft C++ Build Tools (**C++를 사용한 데스크톱 개발** 워크로드)
- Rust 및 Cargo (MSVC 툴체인)
- Node.js 및 npm

설치 세부 안내는 Tauri 공식 가이드([Windows 개발 환경 설정](https://v2.tauri.app/start/prerequisites/#windows))를 참고하세요.

### 개발 모드 및 실행 파일 빌드

저장소 루트에서 다음 명령을 실행합니다.

```powershell
# 1. 프런트엔드 의존성 설치
npm ci

# 2. 개발 모드로 앱 실행 (Vite 개발 서버 + Tauri 데스크톱 창)
npm run tauri dev

# 3. 독립 실행 가능한 Windows 릴리스 exe 생성 (target/release/doc-morph.exe)
npm run build
```

> `npm run build` (`npm run tauri:build`, `npm run tauri:dev` 별칭 포함)는 프런트엔드 산출물을 내장한 단일 실행 파일 `target/release/doc-morph.exe`를 생성합니다. 현재 `tauri.conf.json`에서 설치 패키지(MSI/NSIS) 번들링은 비활성화(`bundle.active = false`)되어 있습니다. PowerShell 실행 정책으로 `npm.ps1` 실행이 제한된 환경에서는 `npm` 대신 `npm.cmd`를 사용하면 됩니다.

### 시작 폴더 지정 실행

빌드된 실행 파일은 명령줄 인수로 초기 작업 폴더를 바로 열 수 있습니다.

```powershell
.\target\release\doc-morph.exe --dir "C:\Users\사용자\Downloads\스캔문서"
# 또는 경로만 전달
.\target\release\doc-morph.exe "C:\Users\사용자\Downloads\스캔문서"
```

---

## 사용 방법

1. **폴더 열기**: 상단 **폴더 열기** 또는 왼쪽 폴더 탐색기에서 스캔한 `.jpg` / `.jpeg` 파일이 있는 폴더를 엽니다.
2. **OCR 분석 & 정렬**: 하단 상태 표시줄에서 OCR 엔진(`PaddleOCR v5` 또는 `Windows OCR`)과 언어를 확인한 뒤 **OCR 분석 & 정렬**을 실행합니다.
   - PaddleOCR v5 모델을 처음 사용할 때는 모델 파일을 내려받기 위해 인터넷 연결이 필요합니다.
   - Windows OCR은 Windows에 설치된 OCR 언어팩을 사용합니다.
3. **검토 및 비파괴 편집**:
   - **미리보기 / 크게 보기**: 페이지 번호 확인·수동 수정, `90°` 회전, **각도**(`0.1°` 기울기 보정), **자르기**(단일·범위·임의 썸네일 일괄 적용)를 수행합니다.
   - 회전·각도 보정·자르기를 적용한 페이지는 기존 OCR 좌표가 무효화되어 `미인식` 상태로 표시됩니다. 편집을 마친 뒤 상단의 **미분석 N장 OCR & 정렬**을 누르면 수정된 페이지만 빠르게 다시 인식합니다.
4. **작업 이어하기 (추가 스캔 병합)**:
   - 작업 중 빠진 페이지를 추가 스캔해 같은 폴더에 넣고 **새로고침**하거나 폴더를 다시 열면, 기존 작업(`.docmorph.json`)은 그대로 복원되고 새로 추가된 파일만 대기 상태로 붙습니다.
   - **작업 저장** 버튼 또는 `Ctrl+S`로 언제든 즉시 저장할 수 있습니다.
5. **PDF 만들기**: 우측 상단 설정 팝오버에서 해상도·JPEG 품질·OCR 텍스트 레이어 포함 여부를 정한 뒤 **PDF 만들기**를 눌러 저장합니다.

---

## 단축키

| 화면 | 단축키 / 조작 | 동작 |
| --- | --- | --- |
| **전역** | `Ctrl + S` | 현재 폴더의 `.docmorph.json`에 작업 즉시 저장 |
| **썸네일 그리드** | `←` / `→` | 이전 / 다음 페이지 선택 |
| | `Enter` / 더블클릭 | 선택한 페이지 **크게 보기** 열기 |
| | `Delete` / 우클릭 메뉴 | 선택한 파일 휴지통으로 삭제 (확인 모달) |
| | `Ctrl + 클릭` | 다중 선택 개별 추가/해제 |
| | `Shift + 클릭` | 마지막 선택 위치부터 연속 범위 다중 선택 |
| | 드래그 앤 드롭 | 페이지 순서 직접 이동 (`Esc`로 드래그 취소) |
| **크게 보기** | `←` / `→` (`PageUp` / `PageDown`) | 이전 / 다음 페이지 이동 |
| | `0` / `F` | 화면에 맞추기 (`맞춤`) |
| | `1` | 원본 `100%` 배율 보기 |
| | `+` / `-` / 마우스 휠 | 확대 / 축소 |
| | `Esc` | 각도 보정 닫기 → 자르기 종료 → 크게 보기 닫기 |

---

## 빌드 및 테스트

```powershell
npm run build                                                         # Windows 릴리스 실행 파일 빌드
npm run build:frontend                                                # TypeScript 검사 및 프런트엔드 빌드
cargo test --locked --lib                                             # Rust 라이브러리 단위 테스트
cargo test --locked --bin doc-morph docimg_handles_korean_folder_and_spaces  # 한글·공백 경로 docimg 프로토콜 검증
cargo test --locked --test e2e_pipeline                               # OCR → 정렬 → 검색 가능한 PDF 및 한국어 추출 검증
git diff --check                                                      # 변경 줄 공백 검사
```

- 통합 테스트(`e2e_pipeline`)는 한국어 스캔 샘플 JPG를 생성해 검증하므로 시스템에 Windows 한국어 OCR 언어가 설치되어 있어야 하며, PaddleOCR 모델을 처음 준비할 때는 인터넷 연결이 필요합니다.
- 개발 및 디자인 규약, 커밋 규칙 등 저장소 전체 규칙은 [`AGENTS.md`](AGENTS.md)를 참고하세요.

---

## 프로젝트 구조

| 경로 | 역할 |
| --- | --- |
| [`frontend/`](frontend/) | React·TypeScript·Vite 화면 구성 (`App.tsx`, `types.ts`, `workspace.css`, `projectBackup.ts`) |
| [`frontend/components/`](frontend/components/) | 툴바, 폴더 트리, 미리보기, 썸네일 그리드, 크게 보기, 자르기 대상 선택 패널, 컨텍스트 메뉴, 상태 표시줄 |
| [`icons/`](icons/) | 앱 아이콘 원본 SVG([`icon.svg`](icons/icon.svg)) 및 Windows 빌드용 `.ico` · `.png` 자산 |
| [`src/tauri_app.rs`](src/tauri_app.rs) | Tauri 명령·진행 이벤트, 폴더 탐색, 비동기 `docimg` 이미지 서빙(썸네일/미리보기 풀 분리) |
| [`src/models.rs`](src/models.rs), [`src/page_number.rs`](src/page_number.rs) | 페이지 상태 모델, 변형 크기 계산, 페이지 번호 추출 및 5가지 정렬 |
| [`src/ocr.rs`](src/ocr.rs), [`src/paddle_ocr.rs`](src/paddle_ocr.rs) | PaddleOCR v5(ONNX) 및 Windows OCR 엔진 연동 |
| [`src/image_util.rs`](src/image_util.rs), [`src/pdf_export.rs`](src/pdf_export.rs) | 비파괴 회전·기울기 보정·자르기 파이프라인 및 OCR 텍스트 레이어 포함 PDF 생성 |
| [`src/project.rs`](src/project.rs) | 폴더별 `.docmorph.json` 작업 상태 저장 및 증분 병합 복원 |
| [`tests/e2e_pipeline.rs`](tests/e2e_pipeline.rs) | OCR, 페이지 정렬, 검색 가능한 PDF 생성 및 한국어 텍스트 추출 E2E 테스트 |
| [`AGENTS.md`](AGENTS.md) | 제품 방향, 유리 질감 테마 지침, 코드·검증·커밋 규칙 |
