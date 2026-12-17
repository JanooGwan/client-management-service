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
| POST /auth/register/request | email로 가입용 인증번호를 요청한다. 이미 가입한 주소와 재발급 대기 중인 주소에도 동일하게 202를 반환하며 이 경우 메일은 보내지 않는다. |
| POST /auth/register | email, password, passwordConfirm, code를 보낸다. 두 비밀번호(8~128자)가 일치하고 가입용 8자리 번호가 유효하면 인증된 계정을 만들고 201과 id, email을 반환한다. |
| POST /auth/login | email, password와 선택 항목 remember를 보낸다. token, expires_at, loginId를 반환한다. remember가 true일 때만 갱신 쿠키를 발급한다. |
| POST /auth/refresh | 갱신 쿠키와 X-Meetly-Refresh 헤더에 담은 loginId를 확인한 뒤 쿠키를 교체하고 새 세션을 발급한다. |
| POST /auth/logout | 해당 로그인에서 발급한 세션과 갱신 권한을 폐기하고 204를 반환한다. |
| GET /api/profile | 본인 email과 sessions 목록을 반환한다. 각 행은 id, device, started, current, remembered를 포함한다. |
| POST /api/profile/logout | id에 목록의 로그인 ID 또는 전체 종료를 뜻하는 all을 넣는다. 종료에 성공하면 204를 반환한다. |
| POST /api/profile/password | currentPassword, password, passwordConfirm을 받는다. 변경하면 모든 로그인을 종료하고 204를 반환한다. |
| POST /api/profile/withdraw | currentPassword를 재확인한 후 모든 로그인을 종료하고 월간 예약을 중지한다. 삭제 예정 시각 withdrawalUntil을 반환한다. |
| GET /api/email | 로그인한 계정의 이메일 인증 가능 여부와 인증 상태를 반환한다. |
| POST /api/email/request, /api/email/confirm | 로그인한 계정으로 인증번호를 요청하고 code로 인증한다. |
| POST /auth/reset/request, /auth/reset/confirm | email로 재설정을 요청하고 email, code, password로 비밀번호를 바꾼다. |
| GET /health | DB에 연결되면 200과 status 값을 반환한다. |

## 고객과 상담 업무

모든 경로는 `/api`로 시작한다. 목록은 JSON 배열로 응답한다. 공통 쿼리 `limit`은 기본 50, 최대 200이며 `offset`은 기본 0이다. 생성은 201, 조회·수정은 200, 삭제는 204다. PUT은 항목 전체를 교체한다. 입력 오류는 400, 인증 실패는 401, 대상이 없거나 다른 계정에 속하면 404다.

| 경로 | 메서드 | 필드와 동작 |
| --- | --- | --- |
| /demo | POST, DELETE | 기본 세션에서 POST로 본인 체험 수첩을 생성하거나 다시 열고 id를 받는다. 체험 세션에서 DELETE로 해당 체험 수첩만 삭제한다. |
| /open-tasks | GET | 고객명과 미완료 할 일을 등록 시각순으로 조회한다. |
| /open-tasks/:id/complete | POST | 제목을 유지하고 완료 처리한다. 성공 시 204다. |
| /contract-products | GET | 해당 수첩의 상품명을 중복 없이 조회한다. |
| /customers | GET, POST | GET은 q로 이름과 전화번호 일부를 검색한다. 전화번호 검색은 공백·하이픈을 무시한다. POST는 name 필수, phone·email 선택이다. |
| /customers/:customerId | GET, PUT, DELETE | 고객 상세, 연락처 교체, 고객과 연결된 기록 일괄 삭제 |
| /customers/:customerId/deletion-preview | GET | 삭제 시점 전에 표시할 notes, tasks, events 건수 |
| /customers/:customerId/notes | GET, POST | 상담 일시 최신순. body와 consulted_at 필수 |
| /customers/:customerId/tasks | GET, POST | 미완료 우선. title 필수, completed 기본값 false |
| /customers/:customerId/events | GET, POST | 시작 시각순. title, starts_at, ends_at 필수 |
| /events | GET | 모든 고객의 일정을 시작 시각순으로 조회한다. 선택 쿼리 from, to로 범위를 지정한다. 종료가 from 이상이고 시작이 to 미만인 일정을 반환한다. |

체험 요청은 기본 토큰 뒤에 점과 체험 수첩 ID를 붙여 `Authorization: Bearer <token>.<id>`로 보낸다. 서버는 매 요청에서 세션의 소유자와 체험 수첩을 대조한다. 소유자가 다르거나 초기화된 수첩은 403을 반환한다. 이 값은 기본 토큰을 포함하므로 공유하거나 로그에 남기지 않는다. 로그아웃하면 같은 토큰의 일반·체험 접근이 모두 만료된다.

고객 목록은 `last_consulted_at`을 함께 반환한다. `q`와 함께 `contract`(active, cancelled, none), `product`(상품명 일치), `consent`(consented, opted_out, unknown), `inactiveDays`(30, 60, 90, never), `sort`(name, recent, oldest)를 조합한다. 상품과 상태는 동일 계약에서 일치해야 한다. `none`은 계약이 한 건도 없을 때만 해당한다. 마지막 상담은 메모의 상담 일시 기준이며 일수는 24시간 단위다. 메모가 없으면 일수 조건에서 빠지고 상담일 정렬에서 마지막에 온다.

메모·할 일·일정 목록 경로 뒤에 `/:recordId`를 붙이면 GET, PUT, DELETE를 사용할 수 있다. 할 일 완료 예시는 다음과 같다.

```http
PUT /api/customers/{customerId}/tasks/{recordId}
Authorization: Bearer {token}
Content-Type: application/json

{"title":"견적서 초안 전달","completed":true}
```

일시는 `2026-11-23T09:00:00+09:00`처럼 시간대가 있는 ISO 8601 문자열로 입력한다. 응답은 UTC로 직렬화되며 클라이언트가 사용자 시간대로 표시한다.

## 알림 센터

배포 전에 `npm run migrate`로 `016-contract-expiry.sql`, `017-notification-reads.sql`을 적용한다. 푸시 설정은 필요 없다. [알림 종류별 표시 기간](../docs/decisions.md#알림-센터-2026-12-14)을 참고한다.

- 고객 계약 등록과 수정에서 `expiresOn`에 날짜(`YYYY-MM-DD`)를 선택 입력한다. 수정할 때 빠진 필드는 유지하고 `null`을 보내면 만료일을 지운다.
- `GET /api/notifications`는 현재 수첩의 알림 목록 `items`, 안 읽은 수 `unread`, 기존 문자 메뉴의 확인 필요 건수 `attention`을 반환한다. `?summary=true`로 두 건수만 받는다. 클라이언트는 화면이 보일 때 1분 간격으로 갱신한다.
- `PUT /api/notifications/read`에 알림 키 목록 `keys`(1~200개)와 `read`(true 또는 false)를 전송한다. 성공하면 204를 반환한다. 해당 수첩에서 현재 볼 수 없는 키가 하나라도 있으면 전체 요청을 거부한다. 읽음 기록에 고객 정보와 알림 본문을 복사하지 않는다. 원본이 삭제되면 관련 읽음 기록도 삭제된다.

## 실데이터 파일럿 준비

[계정 복구와 템플릿 운영 안내](../docs/account-templates.md)에 따라 HTTPS와 SMTP를 설정한다. 백업에는 고객 정보와 인증 데이터가 들어가므로 접근을 제한하고 암호화·만료 정책을 적용한다.

- 고객 삭제는 DB 외래 키로 상담·할 일·일정을 함께 정리한다. 계정 삭제 요청은 운영자가 본인 확인 뒤 계정 UUID를 검증하고 accounts의 해당 행을 트랜잭션 안에서 삭제한다. 연결된 세션과 고객 데이터는 함께 삭제된다.
- 백업 복구 리허설은 개발 DB에서 `pg_dump -Fc`로 백업한 뒤 별도의 빈 DB에 `pg_restore --exit-on-error`로 복원한다. 테이블별 행과 계정 경계, 일정 시각을 대조한다. 운영 복구 절차에는 복구 시점 이후의 삭제 요청 재반영과 기존 세션 폐기를 포함한다.

## 고객 계약과 단체 문자

템플릿 경로는 `/api/messaging/templates`다. GET은 purpose 쿼리로 목록을 읽고 POST는 purpose, name, body를 저장한다. `/:id`에 PUT으로 purpose, body를 보내 본문을 변경하거나 DELETE로 삭제한다. 로그인한 수첩 안에서만 접근한다.

서버 시작 전에 `npm run migrate`를 실행한다. 마이그레이션은 기존 고객의 광고 수신 상태를 미확인으로 초기화한다. 지원 환경에서는 고객 목록의 **연락처 가져오기**에서 OS 주소록을 열어 선택한 번호를 확인한다. 웹 연락처 선택은 지원 브라우저(예: Android Chrome)의 최상위 HTTPS 페이지에서 사용자가 직접 눌렀을 때 동작한다. 그 밖의 환경에서는 직접 입력하거나 엑셀을 선택한다. [Chrome Contact Picker 안내](https://developer.chrome.com/docs/capabilities/web-apis/contact-picker)

| 보호된 API 경로 (`/api` 하위) | 동작 |
| --- | --- |
| `POST /customers/reconcile` | `rows`에 이름·번호·상품·상태(`name, phone, product, status`)를 1~200행 전송한다. 상태는 `active` 또는 `cancelled`다. 결과의 `revision`과 선택한 0부터 시작하는 행 번호 배열 `selected`를 같은 rows와 함께 보내면 한 트랜잭션으로 반영한다. 변경 충돌 시 409를 반환한다. |
| `GET /customers/:customerId/timeline` | 상담 시각, 할 일 등록 시각, 일정 시작 시각을 기준으로 내림차순 통합 조회한다. limit, offset을 지원한다. |
| `GET /customers/:customerId/events?from=…` | 지정한 시각 이후에 끝나는 해당 고객의 일정을 조회한다. 경계 시각을 포함한다. |
| `POST /messaging/practice` | `source`는 sample 또는 book, `purpose`는 promotion 또는 notice다. 선택 항목 product로 상품을 제한한다. 수신 번호 수와 고객별 사유만 반환한다. 본문은 받지 않고 발송기를 호출하지 않는다. |
| `POST /customers/import/check` | `phones` 최대 1,000개 중 내 수첩에 이미 저장된 010 번호를 반환한다. |
| `POST /customers/import` | `contacts` 최대 200건. 이름·전화번호는 필수, 이메일과 요청 단위의 `groupId`는 선택이다. 번호를 정규화하고 중복을 건너뛴 뒤 신규 고객만 그룹에 넣는다. |
| `GET /customers/duplicates`, `POST /customers/merge` | 동일 번호 후보를 번호별로 조회한다. 병합 시 `keep`과 `remove`에 각각 조회한 `id`와 `revision`을 보낸다. 번호가 다르거나 고객 정보가 바뀌면 409를 반환한다. |
| `GET, POST /labels`, `PATCH, DELETE /labels/:id` | 그룹과 태그 조회·생성·이름 변경·삭제. 생성 시 `kind`는 group 또는 tag이며 `name`은 1~40자다. 분류를 삭제해도 고객은 유지한다. |
| `GET /customers/:customerId/labels`, `PUT /labels/:id/members` | 분류 ID 목록 조회, 최대 200명의 고객 ID를 담은 `ids`와 `add` 참·거짓 값으로 일괄 지정 또는 해제한다. |
| `GET /customers/:customerId/messaging` | 고객의 상품별 계약 목록과 광고 수신 상태·확인 시각·확인 방법 조회 |
| `POST /customers/:customerId/contracts`, `PATCH /customers/:customerId/contracts/:contractId` | 상품 계약 등록, 해지 또는 재개 |
| `PUT /customers/:customerId/consent` | 광고 수신 동의·거부와 확인 방법 기록. 화면에서 확인한 번호를 `expectedPhone`으로 전달하면 그 사이 번호가 변경된 경우 409를 반환한다. |
| `GET /messaging/sender`, `POST /messaging/preview` | 발신번호 연결 상태, 수신 조건에 맞는 서로 다른 번호의 수 |
| `POST /messaging/send`, `GET /messaging/history` | 직접 발송과 발송 결과. 클라이언트는 같은 발송을 재시도할 때 같은 `requestId`를 사용한다. |
| `GET /monthly-schedules/:id/:month/preview` | 이번 달 예상 수신 번호 수와 같은 일정의 지난달 접수 고객 중 이번 달 제외된 고객·사유. 비교할 접수 명단이 없으면 `excluded: null`, 제외 고객이 없으면 빈 배열. 발송 확인에서 `?customers=true`로 현재 계정 고객의 `id, name, reason` 목록도 요청한다. 포함 고객의 사유 값은 `null`이고, 수신 번호 수는 같은 번호를 한 번만 센다. |
| `GET, POST /monthly-schedules`, `DELETE /monthly-schedules/:id` | 월간 일정 조회·생성·중단 |
| `PUT /monthly-schedules/:id/:month/approval`, `POST /monthly-schedules/:id/:month/send` | 해당 한국 시간 월(`YYYY-MM`)의 문안 승인, 승인된 회차 직접 발송 |
| `GET /monthly-attention` | 이번 달과 지난달의 보류·확인 필요 알림 |
| `POST /monthly-schedules/:id/:month/dismiss` | 지난달 미처리 알림 확인. 지난 회차의 발송은 실행하지 않는다. |

고객 목록과 내보내기는 `groupId`와 `tagId`를 동시에 지정하면 둘 다 만족하는 고객을 반환한다. 직접 발송, 미리보기, 내 수첩 연습은 `groupId`를 선택적으로 받는다. 지정한 그룹이 없거나 다른 계정의 그룹이면 대상은 0명이다. 발송 내역의 `groupName`은 발송 당시 이름이다.

### 실발송 연결

기본 상태에서는 제공자 자격 증명과 계정별 발신번호가 등록되어야 실제 발송할 수 있다. 발송 대상 미리보기와 문안 준비는 연결 전에 가능하다.

1. 운영자가 SOLAPI에서 한국 문자 발송 자격과 상담사 휴대전화 발신번호의 소유권·사전 등록을 확인한다. 광고·사은품 발송을 사용하려면 SOLAPI 계정의 무료 수신거부 서비스 가입과 차단 목록 적용도 확인한다. 요금·번호 등록 서류와 제공 조건은 사용 계정에서 확인한다. [발신번호 등록](https://solapi.com/guides/senderid) · [수신거부 관리](https://solapi.com/guides/blocklist) · [광고 문자 안내](https://solapi.com/guides/sms-ad-guide)
2. API 키와 시크릿은 서버 환경 변수 `SOLAPI_API_KEY`, `SOLAPI_API_SECRET`으로 주입한다. 운영자는 DB의 `messaging_senders`에 검증된 상담사 `account_id`와 발신번호 `number`를 연결한다. 광고 발송을 활성화하는 계정에만 표시할 발신자명 `brand`와 가입을 확인한 `opt_out_number`를 설정한다. 화면에서 임의의 번호로 발신할 수 없도록 운영자 등록 방식으로 시작한다.
3. **문자 → 직접 발송**에서 연결 상태와 대상을 확인한다. 광고성 문자는 등록 정보로 광고 표시와 무료 수신거부 문구를 보완하고 한국 시간 08:00~20:59에 발송한다. 계약 대상 중에서도 수신 동의가 필요하며 같은 번호에 거부 기록이 있으면 광고 대상에서 제외한다.
4. **발송 결과**의 ‘접수’는 제공자가 요청을 접수한 건수다. 네트워크 중단 등으로 결과가 불명확하면 ‘확인 필요’로 표시한다. 중복 발송 방지를 위해 자동 재전송하지 않으므로 SOLAPI의 발송 기록과 대조한다. 회신은 등록한 상담사 휴대전화에서 확인한다.
5. 발송 중에 서버가 멈추면 아직 보내지 않은 번호만 이어서 보낸다. 정상 종료는 다음 서버가 바로, 비정상 종료는 60초 뒤부터 30초마다 확인해 이어받는다. 보내던 번호는 이미 접수됐을 수 있어 ‘확인 필요’로 남긴다. 시작한 지 1시간이 지났으면 나머지를 보내지 않고 ‘제외’로 끝낸다. 이어서 보낼 때도 계약, 수신 조건, 발신번호, 광고 시간을 다시 확인한다.
6. 수신거부를 기록한 번호는 `blocked_numbers`에 계정별로 남는다. 고객을 삭제하거나 전화번호를 바꿔도 광고 대상에서 빠지며, 같은 번호에 새 수신 동의를 기록하면 풀린다. 080 무료 수신거부로 들어온 번호는 자동으로 가져오지 않는다.

### 탈퇴 취소와 비밀번호 확인

유예 중인 계정에서 올바른 자격으로 POST /auth/login을 호출하면 토큰 없이 409와 withdrawalUntil을 반환한다. 본인이 취소를 선택하면 기존 로그인 요청에 cancelWithdrawal을 추가해 서버에서 받은 ISO 시각을 그대로 보낸다. 유예 기간이 지나면 401을 반환한다. 로그인과 별도로 비밀번호 변경과 탈퇴 신청은 계정당 합산 분당 5회로 제한한다. 체험 수첩에서는 마이페이지 API를 사용할 수 없다. [탈퇴, 복구 및 배포 주의사항](../docs/account-templates.md)

### 로그인 제한과 프록시

가입 인증번호 요청은 IP당 분당 10회, 이메일당 시간당 5회까지 허용한다. 같은 주소에 1분 이내 재요청해도 요청 횟수에 포함한다. 가입 완료와 로그인은 각각 IP당 분당 15회까지 허용한다. 로그인은 추가로 소문자로 정규화한 이메일당 분당 5회까지 허용한다. 성공한 시도와 미등록 이메일도 포함한다. 초과 시 429와 Retry-After를 반환한다. 단일 앱 프로세스의 메모리 기준으로 재시작하면 초기화된다. 다중 인스턴스 전환 시 공유 저장소가 필요하다.

기본값은 전달 헤더를 신뢰하지 않는다. Caddy 뒤에서 앱이 관측하는 직전 프록시 IP가 고정돼 있고 해당 주소에서 프록시를 거치지 않는 요청이 불가능하며 Caddy가 전달 헤더를 재작성할 때만 `MEETLY_PROXY_IP`에 그 IP 하나를 지정한다. Docker 게이트웨이 주소를 추정해서 넣지 않는다. 미설정 시 같은 프록시를 지나는 사용자가 IP 한도를 공유할 수 있다. [Fastify trustProxy](https://fastify.dev/docs/latest/Reference/Server/#trustproxy)

### 오류 기록 확인

서버 오류는 한 줄짜리 JSON으로 컨테이너 로그에 남는다. 요청 방식과 경로 틀, 오류 이름·코드, 소스 위치, 화면에 표시한 오류 번호(`request`)를 기록한다. 고객 정보나 본문이 섞일 수 있는 오류 메시지와 실제 주소·쿼리는 남기지 않는다. 사용자가 오류 번호를 알려 주면 로그에서 그 번호를 찾는다. 문자 업체가 거절하면 HTTP 상태와 업체 오류 이름을 기록한다.

### 여러 화면에서 같은 고객을 변경할 때

아래 경로는 `/api/customers/:customerId` 기준이다. 화면을 열 때 받은 `version`을 해당 작업의 쿼리 `?version=<uuid>`로 보낸다. 버전은 작업별로 다르다.

| 작업 | 버전 조회 | 변경 요청 | 다시 확인할 조건 |
| --- | --- | --- | --- |
| 이름·전화번호·이메일 수정 | GET 고객 상세 | PUT 고객 상세 | 고객 정보 변경 |
| 광고 수신 동의 기록 | GET `/messaging` | PUT `/consent` | 전화번호 또는 동의 상태·확인 기록 변경 |
| 고객 삭제 | GET `/deletion-preview` | DELETE 고객 상세 | 고객 정보, 동의, 상담 메모, 할 일, 일정, 계약, 그룹·태그 연결 변경 |
| 메모·할 일·일정 수정과 삭제 | 목록, 상세, 타임라인 | PUT·DELETE 해당 기록 | 그 기록 변경. 저장된 내용과 같은 PUT은 성공으로 처리 |

병합하면 세 버전 모두 바뀐다. 삭제 창에는 미리보기가 반환한 이름과 건수를 표시한다. 메모 내용만 바뀌어도 다시 확인한다.

버전이 오래됐거나 누락되면 409를 반환한다. 다른 계정의 고객이거나 이미 삭제된 경우는 404다. 충돌 시 자동 재전송하지 않고 사용자가 최신 정보를 확인한 뒤 다시 결정한다. 이전 `mergeVersion`만 보내는 클라이언트는 새 화면으로 갱신해야 한다. 배포 시 마이그레이션 019를 적용하고 웹과 API를 함께 갱신한다.
