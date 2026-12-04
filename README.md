# 프리랜서 고객 관리 서비스

프리랜서가 고객별 연락처, 상담 이력, 할 일, 관련 문서와 일정을 한곳에서 관리할 수 있는 서비스입니다. 웹과 Android/iOS 사용을 목표로 합니다. 첫 검증은 휴대폰과 데스크톱에서 사용할 수 있는 반응형 웹으로 진행하는 안을 제안합니다.

현재 백엔드에서 계정 인증, 고객 등록·검색, 상담 메모, 할 일, 고객별·전체 일정을 사용할 수 있습니다. 로컬 실행 명령과 API 사용법은 [백엔드 안내](backend/README.md)에 있습니다.

## 웹 화면 실행

프론트엔드는 React·TypeScript로 구현했다. [백엔드 안내](backend/README.md)에 따라 DB와 API를 시작한 뒤, 별도 터미널에서 다음 명령을 실행한다.

```sh
cd frontend
npm ci
npm run dev
```

개발 서버는 5173번 포트에서 열리며 API와 인증 요청을 같은 컴퓨터의 3000번 포트로 전달한다. 회원가입 후 로그인하면 고객, 상담 메모, 할 일, 일정을 관리할 수 있다. 로그인 세션은 브라우저 탭의 세션 저장소에 보관하고, 고객 정보는 API로 조회한다. 빌드와 타입 검사는 `npm run build`, 빌드 결과의 로컬 확인은 `npm run preview`를 사용한다.

## Oracle Ubuntu VM에서 실행하기

Ubuntu 24.04 ARM64 VM 한 대에서 앱과 PostgreSQL 17을 실행한다. VM에는 [Ubuntu용 Docker Engine과 Compose 플러그인](https://docs.docker.com/engine/install/ubuntu/)이 필요하다. 아래 명령은 VM에 SSH로 접속한 뒤 Docker를 실행할 권한이 있는 계정으로 사용한다.

```sh
git clone https://github.com/JanooGwan/client-management-service.git
cd client-management-service
# 최초 설치 때 DB 암호를 생성한다. 기존 .env가 있으면 보존한다.
(umask 077; set -C; printf 'POSTGRES_PASSWORD=%s\n' "$(openssl rand -hex 32)" > .env)
docker compose up -d --build --wait
curl -fsS http://127.0.0.1:3000/health
```

`{"status":"ok"}`는 앱에서 DB 쿼리까지 성공했다는 뜻이다. Termius에서 **Local Port Forwarding**을 만들고 SSH 호스트는 같은 VM, 로컬 포트는 `13000`, 원격 목적지는 `127.0.0.1:3000`으로 설정한다. 터널을 연결한 뒤 내 PC에서 `http://127.0.0.1:13000`을 열어 가상 계정으로 가입과 로그인을 확인한다.

앱 포트는 VM의 루프백에만 연결하고 DB는 Compose 내부에서 접근한다. VM 재부팅 시 Docker가 시작되면 서비스도 재시작한다. 같은 디렉터리에서 `docker compose down` 후 다시 올려도 DB는 볼륨에 보존된다. `down -v`는 DB 볼륨까지 삭제한다. 업데이트는 검증된 커밋을 받은 뒤 같은 디렉터리에서 `docker compose up -d --build --wait`를 실행한다.

공개 전환 시에는 HTTPS 리버스 프록시를 앱 앞에 두고, 보존할 기존 데이터의 백업·복원과 최종 쓰기 중단 시점을 확인한 뒤 도메인을 전환한다. VM 테스트는 별도 DB에서 시작한다.

## Render에 무료 데모 배포하기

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
| [MVP 범위](docs/mvp.md) | 첫 버전 제안, 검증에 필요한 완료 조건, 보류 기능 |
| [아키텍처](docs/architecture.md) | 기술 대안, 플랫폼 권한, 데이터 보호, 개발·배포 환경 |
| [화면 설계](docs/design.md) | 핵심 화면 구상과 디자인 레퍼런스 공유 방법 |
| [결정 기록](docs/decisions.md) | 확정된 방향, 제안과 미정 사항, 결정에 따른 영향 |

Codex는 [AGENTS.md](AGENTS.md), Claude Code는 [CLAUDE.md](CLAUDE.md)부터 읽습니다. 공통 작업 지침은 AGENTS.md에 두고, 제품의 확정 상태는 결정 기록에서 확인합니다.
