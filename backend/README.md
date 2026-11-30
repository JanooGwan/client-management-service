# 고객 관리 API

Node.js 24, TypeScript, Fastify 5, PostgreSQL 17을 사용한다. 로컬 개발용 DB만 Docker Compose로 실행한다.

## 처음 실행하기

저장소 루트에서 아래 순서로 실행한다. 기존 환경 설정이 있다면 해당 값을 사용한다.

```sh
cd backend
cp -n .env.example .env
npm ci
docker compose up -d --wait
npm run migrate
npm start
```

기본 주소는 `http://127.0.0.1:3000`이다. 다른 터미널에서 `curl http://127.0.0.1:3000/health`로 DB 연결을 확인한다. 변경 중에는 `npm run dev`를 사용한다. DB 데이터는 이름 있는 볼륨에 유지된다. 종료할 때는 서버를 중단한 후 `docker compose stop`을 실행한다.

외부 PostgreSQL을 쓰는 개발 환경에서는 빈 개발 DB와 소유 계정을 준비하고 `.env`의 `DATABASE_URL`을 바꾼 뒤 마이그레이션을 실행한다. 테스트는 `TEST_DATABASE_URL`에 지정한 DB에 독립적인 임시 스키마를 만들어 사용한다. 두 URL과 예시 비밀번호는 개발용이다.

```sh
npm run check
npm test
```

## 인증

JSON 본문에는 `Content-Type: application/json`을 사용한다. 가입 후 로그인해 받은 토큰을 보호된 요청의 `Authorization: Bearer <token>` 헤더에 넣는다. 토큰은 24시간 동안 유효하며, 로그아웃하면 즉시 폐기된다. 보호된 경로는 인증된 계정에서만 데이터를 찾는다.

| 메서드와 경로 | 요청과 결과 |
| --- | --- |
| POST /auth/register | 이메일과 12~128자 비밀번호로 계정을 생성한다. 성공 시 201과 id, email을 반환한다. |
| POST /auth/login | 같은 email, password를 보내면 token과 expires_at을 반환한다. |
| POST /auth/logout | 현재 토큰을 폐기하고 204를 반환한다. |
| GET /health | DB에 연결되면 200과 status 값을 반환한다. |

## 고객과 상담 업무

모든 경로는 `/api`로 시작한다. 목록은 JSON 배열로 응답한다. 공통 쿼리 `limit`은 기본 50, 최대 200이며 `offset`은 기본 0이다. 생성은 201, 조회·수정은 200, 삭제는 204다. PUT은 항목 전체를 교체한다. 입력 오류는 400, 인증 실패는 401, 대상이 없거나 다른 계정에 속하면 404다.

| 경로 | 메서드 | 필드와 동작 |
| --- | --- | --- |
| /customers | GET, POST | GET은 q로 이름과 전화번호 일부를 검색한다. 전화번호 검색은 공백·하이픈을 무시한다. POST는 name 필수, phone·email 선택이다. |
| /customers/:customerId | GET, PUT, DELETE | 고객 상세, 연락처 교체, 고객과 연결된 기록 일괄 삭제 |
| /customers/:customerId/deletion-preview | GET | 삭제 시점 전에 표시할 notes, tasks, events 건수 |
| /customers/:customerId/notes | GET, POST | 상담 일시 최신순. body와 consulted_at 필수 |
| /customers/:customerId/tasks | GET, POST | 미완료 우선. title 필수, completed 기본값 false |
| /customers/:customerId/events | GET, POST | 시작 시각순. title, starts_at, ends_at 필수 |
| /events | GET | 모든 고객의 일정을 시작 시각순으로 조회한다. 선택 쿼리 from, to로 범위를 지정한다. 종료가 from 이상이고 시작이 to 미만인 일정을 반환한다. |

메모·할 일·일정 목록 경로 뒤에 `/:recordId`를 붙이면 GET, PUT, DELETE를 사용할 수 있다. 할 일 완료 예시는 다음과 같다.

```http
PUT /api/customers/{customerId}/tasks/{recordId}
Authorization: Bearer {token}
Content-Type: application/json

{"title":"견적서 초안 전달","completed":true}
```

일시는 `2026-11-23T09:00:00+09:00`처럼 시간대가 있는 ISO 8601 문자열로 입력한다. 응답은 UTC로 직렬화되며 클라이언트가 사용자 시간대로 표시한다.

## 실데이터 파일럿 준비

현재 구현은 로컬 개발용이다. 파일럿 전에 가입을 허용할 대상, 계정 복구, HTTPS 구성과 클라이언트의 세션 보관 방식을 정한다. 백업에는 고객 정보와 인증 데이터가 들어가므로 접근을 제한하고 암호화·만료 정책을 적용한다.

- 고객 삭제는 DB 외래 키로 상담·할 일·일정을 함께 정리한다. 계정 삭제 요청은 운영자가 본인 확인 뒤 계정 UUID를 검증하고 accounts의 해당 행을 트랜잭션 안에서 삭제한다. 연결된 세션과 고객 데이터는 함께 삭제된다.
- 백업 복구 리허설은 개발 DB에서 `pg_dump -Fc`로 백업한 뒤 별도의 빈 DB에 `pg_restore --exit-on-error`로 복원한다. 테이블별 행과 계정 경계, 일정 시각을 대조한다. 운영 복구 절차에는 복구 시점 이후의 삭제 요청 재반영과 기존 세션 폐기를 포함한다.
