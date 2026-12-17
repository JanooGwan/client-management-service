# 프리랜서 고객 관리 서비스

프리랜서가 고객별 연락처, 상담 이력, 할 일, 관련 문서와 일정을 한곳에서 관리할 수 있는 서비스입니다. 웹과 Android/iOS 사용을 목표로 합니다. 첫 검증은 휴대폰과 데스크톱에서 사용할 수 있는 반응형 웹으로 진행하는 안을 제안합니다.

로그인하면 홈에서 오늘 일정, 남은 할 일과 이번 달 문자 일정을 확인합니다. 체험 수첩을 열면 별도의 가상 고객 30명으로 연습할 수 있습니다. 고객 수첩에서 연락처를 등록하거나 가져오고, 고객 상세에서 상담 메모·할 일·일정·상품 계약·광고 수신 동의를 관리할 수 있습니다. 문자 메뉴에서는 계약 대상자를 확인하고 직접 발송하거나 매달 발송할 문구를 승인합니다. 실제 발송에는 상담사의 발신번호 등록과 문자 제공자 연결이 필요합니다. 로컬 실행 명령과 API 사용법은 [백엔드 안내](backend/README.md)에 있습니다.

[상담사 체험 가이드](docs/advisor-trial.md)에서 가상 발송, 명단 대조, 타임라인과 후속 일정 추천을 확인할 수 있습니다.

[로그인 유지, 이메일 인증과 문자 템플릿](docs/account-templates.md)에서 사용 방법과 메일 서버 설정을 확인할 수 있습니다.

[고객 명단 저장과 월간 문자 알림](docs/export-push.md)에서 엑셀 저장 범위, Firebase 설정과 실기기 점검 순서를 확인할 수 있습니다.


## 웹 화면 실행

React·TypeScript 웹에서 Rust 코드를 WebAssembly로 실행한다. Docker 빌드에는 도구 설치와 Rust·웹 테스트가 포함된다. 로컬에서 직접 개발할 때는 Node.js 24, [rustup](https://rustup.rs/)과 sh(Git Bash 등)를 준비하고 처음 한 번 아래 명령을 실행한다.

```sh
cd frontend/core
rustup show
cargo install wasm-bindgen-cli --version 0.2.105 --locked
cd ../..
```

`frontend/core/rust-toolchain.toml`에서 Rust 1.89.0과 wasm32 타깃을 지정한다. 개발 서버 시작, 테스트, 빌드 때마다 `frontend/generated/`를 다시 만든다. 개발 서버가 떠 있는 동안 Rust 코드를 수정하면 `frontend`에서 `npm run build:core`를 실행하고 새로고침한다. Rust 단위 테스트는 `frontend/core`에서 `cargo test --locked`로 실행한다.

[백엔드 안내](backend/README.md)에 따라 DB와 API를 시작한 뒤, 별도 터미널에서 다음 명령을 실행한다.

```sh
cd frontend
npm ci
npm run dev
```

개발 서버는 5173번 포트에서 열리며 API와 인증 요청을 같은 컴퓨터의 3000번 포트로 전달한다. 새로 가입하려면 [메일 발송 설정](docs/account-templates.md)을 마치고 이메일로 받은 인증번호를 입력한다. 로그인하면 고객, 상담 메모, 할 일, 일정을 관리할 수 있다. 로그인 세션은 브라우저 탭의 세션 저장소에 보관하고, 고객 정보는 API로 조회한다. 명단과 상담 요약 테스트는 `npm test`, 빌드와 타입 검사는 `npm run build`, 빌드 결과의 로컬 확인은 `npm run preview`를 사용한다.

화면 흐름은 빌드한 웹과 실제 API를 함께 띄워 브라우저에서 검증한다. `backend`와 `frontend`에서 `npm ci`를 마치고 웹을 빌드한 뒤, `frontend`에서 `TEST_DATABASE_URL`에 빈 개발용 PostgreSQL 주소를 지정해 `npm run test:e2e`를 실행한다. Windows는 설치된 Edge를, 그 밖에는 Chrome을 사용하며 `E2E_BROWSER`로 바꿀 수 있다. 문자는 보내지 않고 임시 스키마는 끝나면 지운다.

## Meetly 기획 시작하기

새 기능을 기획할 때는 [grill-me](.agents/skills/grill-me/SKILL.md)를 기본으로 사용한다. 두 스킬 파일이 저장소에 포함되어 있어 별도 설치가 필요 없다. “월간 문자 발송 전에 해지 고객을 한 번 더 확인하는 기능을 기획해 줘”처럼 요청하거나 `$grill-me`를 직접 호출할 수 있다.

[Matt Pocock의 원본](https://github.com/mattpocock/skills/tree/7dd7987c1ed67ba8703b93955830fc755546ec21/skills/productivity)은 사용자가 직접 호출하면 `grilling`으로 인터뷰를 시작한다. Meetly에서는 기획 요청에 자동으로 적용하도록 진입점을 수정했다. [인터뷰 절차](.agents/skills/grilling/SKILL.md)는 원본을 유지한다. 저장소에서 확인할 수 있는 사실을 먼저 조사하고, 결정할 질문마다 추천안을 제시한다. 앞선 답변에 따라 달라지는 질문은 다음 차례에 묻는다.

## 선택 사항 · Codex에서 gstack 사용하기

새 개발 환경에서는 저장소 루트에서 아래 명령을 실행한다. 프로젝트의 `.agents/skills`에 gstack Core를 설치하며, 설치 파일과 로컬 경로에 연결된 링크는 Git에서 제외한다.

```sh
git clone https://github.com/garrytan/gstack.git .agents/skills/gstack &&
  git -C .agents/skills/gstack checkout --detach 70deca5ff5929ec98c04794db74eb90eb9566621 &&
  .agents/skills/gstack/setup --host codex --pack core --no-browser --no-harness-auto --yes
.agents/skills/gstack/setup --status
```

기획 이후 검토와 QA에 필요한 gstack 스킬을 선택해 사용한다. 이 설치에서는 Chromium을 생략하므로 브라우저를 구동하는 QA에는 별도 설치가 필요하다. [gstack 공식 설치 안내](https://github.com/garrytan/gstack/blob/main/docs/hosts.md)

## Codex에서 한국어 문구 다듬기

[im-not-ai](https://github.com/epoko77-ai/im-not-ai)의 Codex 스킬을 이 프로젝트에만 설치한다. 저장소 루트에서 아래 명령을 실행한다.

```sh
(
  set -e
  src=$(mktemp -d)
  git clone --filter=blob:none https://github.com/epoko77-ai/im-not-ai.git "$src"
  git -C "$src" checkout --detach 06e8c3d63007343b04bc2640420b551dce3d27c0
  CODEX_HOME="$PWD/.agents" bash "$src/install.sh" --codex-only --copy
)
```

새 Codex 세션에서 `$humanize-korean 월간 문자 승인 안내를 다듬어 줘`처럼 요청한다. 화면에 표시할 문구만 사용하고 실제 고객 정보와 상담 내용은 넣지 않는다. 설치한 스킬과 `_workspace/`의 작업 결과는 Git에서 제외한다.

## Azure VM에 자동 배포하기

운영 주소는 `https://meetly.r-e.kr`이다. `main`에 병합하면 검사와 이미지 게시를 거쳐 운영에 자동 반영된다.

운영 VM에 배포 타이머를 한 번 설치하면 GitHub Actions가 검사하고 게시한 이미지를 받아 앱을 교체한다. [최초 설치와 복구 방법](deploy/azure/README.md)

[환경 파일 암호화와 백업·모니터링 설치](deploy/azure/README.md)는 VM에서 별도로 진행한다. 실고객 데이터를 입력하기 전에 [API 권한과 개인정보 보관 검토](docs/privacy-review.md)를 확인한다.

## Render에 무료 데모 배포하기 (예전 방식)

지금 운영에는 쓰지 않는다. 가상 데이터로 별도 데모를 띄울 때만 참고한다.

Render는 저장소 루트의 [Dockerfile](Dockerfile)로 웹을 빌드하고 Ubuntu 24.04 LTS에서 Node.js 24로 API와 웹을 실행한다. 로컬에서도 저장소 루트에서 `docker build -t meetly-crm .`로 같은 이미지를 만들 수 있다.

1. Render에 로그인하고 [배포 화면 열기](https://render.com/deploy?repo=https://github.com/JanooGwan/client-management-service)를 선택한다. 저장소가 보이지 않으면 Render GitHub 앱에 이 저장소 접근을 허용한다.
2. `main`의 [render.yaml](render.yaml)을 사용한다. 웹과 PostgreSQL 모두 **Free**로 표시되는지 확인하고 배포한다. 기본 리전은 싱가포르다. DB 내부 주소는 자동 연결되며, 서버가 시작할 때 미적용 마이그레이션을 실행한다.
3. 웹 서비스 상태가 **Live**가 되면 Render가 발급한 주소에서 로그인 화면을 열고 `/health`가 `{"status":"ok"}`를 반환하는지 확인한다.
4. `meetly.kro.kr`의 DNS 관리 화면에서 해당 이름의 CNAME 대상을 웹 서비스의 실제 `….onrender.com` 호스트명으로 설정한다. 같은 이름에 이미 레코드가 있으면 현재 용도를 확인한다. Render의 **Settings → Custom Domains**에서 도메인을 검증하고 인증서 발급 후 `https://meetly.kro.kr`로 접속한다. [DNS 연결 안내](https://render.com/docs/configure-other-dns)

무료 DB는 생성 30일 뒤 만료되고 관리형 백업을 제공하지 않는다. 무료 데모에는 가상 고객만 등록한다. 실데이터 도입 전에 보관 리전, 백업과 복구, 가입 대상을 결정한다. [Render 무료 플랜](https://render.com/docs/free)

## GitHub Actions와 Render 자동 배포

`main`을 대상으로 하는 PR과 `main`에 올라온 커밋마다 GitHub Actions가 백엔드 타입 검사, 임시 PostgreSQL 17에서의 계정별 API 통합 테스트, 프론트엔드 타입 검사와 빌드를 실행한다. 결과와 실패한 단계는 [GitHub Actions](https://github.com/JanooGwan/client-management-service/actions/workflows/ci.yml)에서 확인한다.

Render Blueprint를 저장소에 연결하면 웹 서비스는 `main`의 CI 검사가 통과한 커밋을 자동 배포한다. 기존 Blueprint를 수동으로 동기화하는 경우 **Manual Sync**로 변경을 적용한다. 웹 서비스를 직접 만들었다면 **Settings → Auto-Deploy → After CI Checks Pass**를 선택한다. 배포한 커밋과 결과는 Render 웹 서비스의 **Events**에서 확인할 수 있다. [Render 자동 배포 안내](https://render.com/docs/deploys#integrating-with-ci)

## 문서 안내

| 문서 | 확인할 내용 |
| --- | --- |
| [제품 기획](docs/product.md) | 제품 목적, 직업군 후보, 사용 흐름 |
| [모바일 설치 테스트](docs/mobile-preview.md) | Android APK 설치와 iPhone 테스트 |
| [MVP 범위](docs/mvp.md) | 첫 버전 제안, 검증에 필요한 완료 조건, 보류 기능 |
| [아키텍처](docs/architecture.md) | 기술 대안, 플랫폼 권한, 데이터 보호, 개발·배포 환경 |
| [화면 설계](docs/design.md) | 핵심 화면 구상과 디자인 레퍼런스 공유 방법 |
| [결정 기록](docs/decisions.md) | 확정된 방향, 제안과 미정 사항, 결정에 따른 영향 |

Codex는 [AGENTS.md](AGENTS.md), Claude Code는 [CLAUDE.md](CLAUDE.md)부터 읽습니다. 공통 작업 지침은 AGENTS.md에 두고, 제품의 확정 상태는 결정 기록에서 확인합니다.
