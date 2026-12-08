# DocMorph

DocMorph는 스캔한 JPG 이미지를 정리하고 검색 가능한 PDF로 변환하는 Windows 데스크톱 앱입니다. 이미지에서 본문과 하단 페이지 번호를 인식하고, 순서와 편집 상태를 확인한 뒤 여러 장을 하나의 PDF로 저장할 수 있습니다.

## 주요 기능

- **OCR 및 페이지 정렬** — PaddleOCR v5 한국어 모델과 Windows OCR을 지원합니다. 인식한 페이지 번호나 파일명으로 정렬하고, 중복 번호와 미인식 페이지를 따로 확인할 수 있습니다. 번호를 직접 수정하거나 썸네일을 끌어 순서를 바꿀 수 있습니다.
- **이미지 편집** — 미리보기에서 90° 회전, 미세 각도 보정, 영역 자르기를 적용합니다. 같은 자르기 영역을 여러 페이지에 적용할 수 있으며, 편집 내용은 원본 JPG와 별도로 저장됩니다.
- **PDF 내보내기** — 현재 페이지 순서와 편집 상태로 PDF를 만듭니다. 이미지의 최대 해상도와 JPEG 압축 품질을 조정하고, 본문을 검색하거나 복사할 수 있도록 OCR 텍스트 레이어를 넣을 수 있습니다.

## 개발 환경에서 실행

- Windows와 Microsoft Edge WebView2 Runtime
- Microsoft C++ Build Tools의 **C++를 사용한 데스크톱 개발** 워크로드
- Rust 및 Cargo (MSVC 툴체인)
- Node.js 및 npm

설치 방법은 Tauri 공식 문서에서 확인할 수 있습니다. [Windows 개발 환경 설정](https://v2.tauri.app/start/prerequisites/#windows)

저장소 루트에서 실행합니다. 아래 명령은 PowerShell에서 `npm.ps1` 실행이 제한된 환경에서도 사용할 수 있도록 `npm.cmd`를 사용합니다.

```powershell
npm.cmd ci
npm.cmd run tauri:dev
```

## 사용 방법

1. **폴더 열기**에서 스캔 이미지가 있는 폴더를 선택합니다. 선택한 폴더 바로 아래의 `.jpg`, `.jpeg` 파일을 불러옵니다. 하위 폴더는 왼쪽 폴더 트리에서 열 수 있습니다.
2. 하단 상태 표시줄에서 OCR 엔진을 선택하고 **OCR 분석 & 정렬**을 누릅니다. 기본 엔진인 PaddleOCR v5는 첫 사용 시 필요한 모델을 내려받으므로 인터넷 연결이 필요합니다. Windows OCR은 시스템에 설치된 OCR 언어를 사용합니다.
3. 썸네일과 미리보기에서 번호와 순서를 확인하고 필요에 따라 이미지나 페이지 번호를 수정합니다. 회전, 각도 보정 또는 자르기를 적용하면 해당 페이지의 OCR 결과가 초기화됩니다. 편집한 이미지에서 페이지 번호를 다시 인식하려면 OCR 분석을 다시 실행합니다.
4. PDF 설정에서 **OCR 텍스트 레이어 포함**을 켜고 **PDF 만들기**를 눌러 저장 위치를 선택합니다. 텍스트 레이어를 포함하면 내보낼 때 기존 OCR 결과를 재사용하고 결과가 없는 페이지는 새로 인식합니다. 이 옵션을 끄면 이미지로만 구성된 PDF를 만들 수 있습니다.

### 작업 저장 및 복원

OCR 결과, 수동 페이지 번호, 페이지 순서, 회전·각도·자르기 설정은 이미지 폴더의 `.docmorph.json`에 자동 저장됩니다. **작업 저장** 또는 `Ctrl+S`로 즉시 저장할 수 있습니다. 같은 폴더를 다시 열면 저장된 작업이 복원됩니다.

## 빌드 및 테스트

```powershell
npm.cmd run build                       # Windows 릴리스 실행 파일 빌드
npm.cmd run build:frontend              # TypeScript 검사 및 프런트엔드만 빌드
cargo test --locked --lib               # Rust 라이브러리 단위 테스트
cargo test --locked --test e2e_pipeline  # OCR부터 PDF 텍스트 추출까지 검증
```

`npm.cmd run build`는 프런트엔드를 내장한 `target/release/doc-morph.exe`를 생성합니다. 이 실행 파일은 개발 서버 없이 시작할 수 있습니다. `npm.cmd run tauri:build`로도 같은 릴리스 빌드를 실행할 수 있습니다. 현재 Tauri 설정에서 설치 패키지 생성은 비활성화되어 있습니다.

통합 테스트는 Windows PowerShell로 한국어 스캔 이미지를 생성하며, Windows OCR 테스트에는 한국어 OCR 언어가 필요합니다. PaddleOCR 모델을 처음 준비할 때는 인터넷에 연결되어 있어야 합니다.

## 프로젝트 구조

| 경로 | 역할 |
| --- | --- |
| [`frontend/`](frontend/) | React, TypeScript, Vite, Tailwind CSS 기반 화면과 편집 도구 |
| [`src/tauri_app.rs`](src/tauri_app.rs) | Tauri 명령, 폴더 탐색, 썸네일과 미리보기, 작업 진행 상태 |
| [`src/ocr.rs`](src/ocr.rs), [`src/paddle_ocr.rs`](src/paddle_ocr.rs), [`src/page_number.rs`](src/page_number.rs) | OCR 엔진 연동, 페이지 번호 인식 및 정렬 |
| [`src/image_util.rs`](src/image_util.rs), [`src/pdf_export.rs`](src/pdf_export.rs) | 이미지 변환과 OCR 텍스트 레이어를 포함한 PDF 생성 |
| [`src/project.rs`](src/project.rs) | 폴더별 작업 상태 저장과 복원 |
| [`tests/e2e_pipeline.rs`](tests/e2e_pipeline.rs) | OCR, 정렬, PDF 생성 및 한국어 본문 추출 통합 테스트 |
