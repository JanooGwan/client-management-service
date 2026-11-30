# 기술 구성과 운영 제안

대한민국 사용자를 대상으로 동시 접속 약 10명을 예상한다. 첫 공개 데모는 Render에 배포하고 PostgreSQL에 저장한다. 아래 구성은 반응형 웹에서 첫 사용 흐름을 검증하기 위한 제안이다. 첫 백엔드는 Fastify, PostgreSQL, 이메일·비밀번호 인증과 서버 세션으로 구현했다. 인스턴스 사양과 운영 DB 배치는 미정이다. 구현된 API와 실행 절차는 [백엔드 안내](../backend/README.md)에 있다.

## 기술 선택

| 영역 | 제안과 이유 | 대안과 선택 조건 |
| --- | --- | --- |
| 웹 | React + TypeScript. 고객 검색, 입력 폼, 일정 화면을 한 반응형 UI에서 공유할 수 있다. 로그인 후 쓰는 화면이 대부분이면 Vite 기반 SPA로 시작할 수 있다. 운영에서는 웹과 API를 같은 출처에서 제공해 인증 구성을 단순하게 유지한다. | Next.js에서 화면과 서버 경로를 함께 구성하면 초기 배포 단위를 줄일 수 있다. 공개 페이지나 서버 렌더링 수요가 있으면 더 적합하다. 분리 배포 시 세션과 CORS 구성을 별도로 다룬다. |
| 서버 | Node.js + TypeScript. 고객 소유권 확인과 입력 검증을 서버에서 공통 처리한다. 별도 모바일 클라이언트가 붙을 가능성을 고려해 작은 REST API를 제안한다. 인증은 검증된 라이브러리 또는 관리형 인증을 비교한다. | 웹만 빠르게 검증한다면 풀스택 프레임워크 내부에서 같은 책임을 처리한다. 모바일이 필요해지면 공유할 API 경계를 명시한다. |
| 데이터베이스 | PostgreSQL. 고객·기록·일정 간 관계와 계정 소유권을 제약으로 표현하고, 삭제처럼 함께 일어나야 할 변경을 트랜잭션으로 처리할 수 있다. | 로컬 UI 실험에는 가짜 데이터면 충분하다. 파일럿 DB는 자체 관리와 관리형 PostgreSQL을 운영 부담에 따라 비교한다. |
| 모바일 | 네이티브 요구를 확인한 뒤 React Native + Expo + TypeScript를 검토한다. 데이터 타입과 요청 규칙을 웹과 공유할 수 있다. 주소록 등 기기 기능은 필요한 권한과 실제 Android/iOS 기기로 검증한다. [Expo Contacts](https://docs.expo.dev/versions/latest/sdk/contacts/) | 반응형 웹으로 주요 흐름이 해결되면 웹을 계속 사용한다. 필수 네이티브 기능이 Expo 기본 모듈에서 지원되지 않으면 Expo 개발 빌드에서 네이티브 모듈을 붙일 수 있는지 확인한 후 별도 네이티브 앱과 비교한다. |
| 배포 | 가상 데이터 데모는 Render 웹 서비스 한 개에서 React 빌드 결과와 Fastify API를 함께 제공한다. 같은 리전의 Render Postgres에 내부 주소로 접속하고 외부 DB 접속은 닫는다. 배포 설정과 접속 절차는 [README](../README.md)에 있다. | Lightsail 앱 VM에 관리형 PostgreSQL을 붙이면 DB 운영 부담을 줄일 수 있다. 지역, 총비용, 네트워크와 복구 절차를 확인해 선택한다. 예상 이관량이 많은 계정을 포함한 가상 데이터로 동시 사용 시 검색과 기록 저장을 확인한 뒤 사양을 정한다. [Lightsail 관리형 DB](https://docs.aws.amazon.com/lightsail/latest/userguide/amazon-lightsail-databases.html) |

첫 구현에는 Git 저장소 하나와 웹·서버·DB 한 세트면 충분하다. 모바일 폴더와 공용 패키지는 실제로 두 클라이언트가 공유할 코드가 생길 때 추가한다.

## 데이터 경계와 개인정보

- **계정과 접근 권한 제안** — 초기에는 프리랜서 한 명이 소유하는 계정 단위로 관리한다. 고객, 상담 기록, 할 일, 일정과 도입하는 문서 항목에 소유 계정 ID를 둔다. 서버는 인증된 세션에서 계정을 확인하고 목록·검색과 단건 조회·수정·삭제 모두 그 계정 범위에서 처리한다. 자식 항목이 다른 계정의 고객을 참조하지 못하도록 DB에도 소유 계정을 포함한 외래 키를 둔다. 운영·지원 권한은 별도로 최소 범위를 부여하고 예외 접근을 기록한다. 두 테스트 계정으로 교차 접근을 검사한다.
- **수집과 저장 제안** — 고객명은 필수, 전화번호와 이메일은 선택 입력으로 검토한다. 성별·집주소는 사용하는 업무가 확인되면 입력 목적과 보관 기준을 먼저 정한다. 일정의 시간대와 상담이 실제로 일어난 시각을 기록한다. 필요한 필드만 수집하고 전송 구간을 TLS로 보호한다. DB·백업은 암호화하고 접근을 제한한다. 개발과 검증에는 가상 데이터를 사용한다. 운영 로그에는 기록 ID와 처리 결과를 중심으로 남기고 연락처와 상담 원문을 제외한다.
- **고객 문서 제안** — 제목과 링크를 저장하면 파일 보관 없이 고객별로 자료를 찾을 수 있다. 링크 자체도 접근을 제한하고, 실제 문서의 공유 권한은 원래 저장소에서 유지한다. 링크를 삭제해도 원본은 원래 저장소에 남는다. 파일 첨부를 도입할 경우 비공개 저장소, 다운로드 권한, 파일 한도와 백업·삭제 방식을 별도로 검증한다.
- **삭제와 복구 제안** — 고객 삭제 시 연결된 메모·할 일·일정과 문서 항목의 삭제 범위를 먼저 보여주고 DB 변경은 한 트랜잭션으로 적용한다. 계정 삭제 처리, 첨부나 파생 요약과 외부 제공자의 사본까지 삭제가 필요한 범위를 정한다. 백업은 운영 인스턴스와 분리하고 만료일을 둔다. 삭제 전 시점으로 복구할 경우 서비스에 연결하기 전에 삭제 요청을 다시 반영한다. 실데이터 도입 전에 복구를 한 번 리허설하고 허용 가능한 데이터 손실 범위, 복구 시간과 백업 만료를 정한다. Lightsail 관리형 DB 선택 시 자동 복구점과 수동 스냅샷의 보존·삭제 조건을 확인한다. [Lightsail DB 백업과 복구](https://docs.aws.amazon.com/lightsail/latest/userguide/amazon-lightsail-faq-databases.html)
- **AI 요약은 미정** — 첫 버전 제안에는 외부 전송이 없다. 이후에는 수동 요약 유지, 운영 환경 안에서 처리하는 모델, 외부 모델 API를 비교한다. 외부 API를 선택할 경우 사용자가 선택한 기록만 전송하고 이름·연락처와 불필요한 식별정보를 가능한 범위에서 제거한다. 전송 항목·목적을 사용자에게 알리고, 법적 처리 근거, 제공자의 저장·학습 사용·삭제 조건, 처리 지역과 국외 이전 해당 여부를 확인한다. 결과는 원문과 연결된 별도 초안으로 저장해 사용자가 확인·수정·삭제할 수 있게 한다. 자유 텍스트에는 식별정보가 남을 수 있으므로 마스킹만으로 외부 전송 여부를 결정하지 않는다. [개인정보 보호법 제28조의8](https://www.law.go.kr/법령/개인정보보호법/제28조의8)

## 연락처와 대화 기록

아래는 2026년 11월 20일 공개 문서 기준이다. 기기나 사업자 계정으로 연동을 검증하는 단계는 별도다.

### 주소록

- **Android** — 앱이 시스템 선택기를 열고 사용자가 고른 연락처나 번호를 읽는 흐름을 검토할 수 있다. 전체 주소록 조회에는 연락처 읽기 권한이 필요하다. 첫 실험에서는 선택한 연락처의 이름과 필요한 연락 수단만 앱으로 가져오는 방식을 제안한다. [Android 공통 인텐트](https://developer.android.com/guide/components/intents-common)
- **iOS** — Contacts 프레임워크에서 사용자 권한에 따라 주소록에 접근할 수 있다. iOS 18 이상에서는 사용자가 접근을 허용할 연락처를 제한할 수 있다. 전체·제한·거부 상태를 처리하고, 앱이 사용할 Expo SDK의 선택기 동작을 기기에서 확인한다. [Apple 연락처 접근](https://developer.apple.com/documentation/Contacts/accessing-the-contact-store) [Expo Contacts](https://docs.expo.dev/versions/latest/sdk/contacts/)
- **웹** — Contact Picker API는 지원 브라우저의 보안 컨텍스트에서 사용자 선택으로 일부 필드를 전달받을 수 있다. 브라우저마다 지원이 달라 공통 흐름으로 가정하지 않는다. 연락처 수가 많은 사용자의 등록 부담 때문에 CSV를 도입한다면, 저장 전에 가져올 열·중복 후보·오류 행을 보여준다. 재시도 시 중복 생성이나 기존 연락처의 조용한 덮어쓰기를 피하는 처리 방식을 검토한다. [MDN Contact Picker API](https://developer.mozilla.org/en-US/docs/Web/API/Contact_Picker_API)

### 상담 기록의 출처

| 기록 출처 | 가능 여부와 제약 |
| --- | --- |
| 직접 입력한 메모 | 웹과 앱에서 저장·조회할 수 있다. 실제 상담 일시와 작성 시각을 따로 두고, 상담 일시 순으로 표시하는 안을 제안한다. |
| 서비스에서 발송한 메시지 | 서버 경유 발송이면 수신자별 요청과 제공자 메시지 ID를 연결할 수 있다. 접수·전달·실패 상태는 제공자가 제공하는 이벤트만 기록한다. 회신은 양방향 채널과 수신 이벤트가 지원될 때만 연결한다. OS 작성 화면을 여는 방식으로는 서버에서 배송 상태나 회신을 확인할 수 없다. [Apple Message UI](https://developer.apple.com/documentation/messageui/mfmessagecomposeviewcontroller) [WhatsApp Webhooks](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/overview/) |
| 기존 Android 문자 | Google Play의 SMS 권한은 원칙적으로 기본 SMS 처리 앱 등 허용된 핵심 기능에 제한되고 예외도 심사 대상이다. 일반 고객 관리 앱에 예외가 적용된다는 근거는 확인하지 못했다. `ACTION_SENDTO`는 문자 작성 앱을 여는 용도다. [Google Play SMS 권한 정책](https://support.google.com/googleplay/android-developer/answer/10208820) [Android 공통 인텐트](https://developer.android.com/guide/components/intents-common) |
| 기존 iOS 문자·iMessage | Message UI는 사용자가 문자를 작성·전송하는 인터페이스를 제공한다. 일반 앱에서 기존 메시지 보관함을 읽을 공개 API는 확인하지 못했다. 별도 TelephonyMessagingKit은 기본 통신사 메시지 앱 권한과 지역 조건이 있는 기능이며, CRM의 과거 대화 가져오기 근거로 삼지 않는다. [Apple Message UI](https://developer.apple.com/documentation/messageui/mfmessagecomposeviewcontroller) [Apple TelephonyMessagingKit](https://developer.apple.com/documentation/TelephonyMessagingKit) |
| 외부 메신저 | 카카오톡 메시지 API는 같은 서비스 내 사용자 간 발송을 위한 것이다. 상담톡의 조회 범위는 해당 비즈니스 상담 흐름으로 제한된다. WhatsApp Business Platform은 연결한 비즈니스 계정의 수신 메시지와 발신 상태를 webhook으로 제공한다. 이 기능에서 개인 계정의 과거 대화나 다른 채널의 전체 이력 접근은 확인되지 않았다. 사업자 자격, 계정 유형, 수집 범위와 채널별 공식 내보내기 형식은 해당 채널이 정해진 뒤 확인한다. [카카오톡 메시지 API](https://developers.kakao.com/docs/ko/kakaotalk-message/common) [카카오 상담톡](https://kakaobusiness.gitbook.io/main/ad/cstalk) [WhatsApp Webhooks](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/overview/) |

기존 대화가 꼭 필요하다는 수요가 확인되면 직접 붙여넣기, 사용자가 제공하는 공식 내보내기 파일, 사업자 채널의 새 이벤트 수집을 각각 비교한다. 내보내기 파일은 선택한 서비스와 버전에서 형식, 권한, 원문에 포함된 제3자 정보, 중복 처리 방법을 확인한 뒤 지원 여부를 결정한다.

## 단체 메시지 선택지

**미정** — 국내에서 예약 안내·후속 연락·홍보 등 다양한 용도를 열어두며, 회신을 받을 수 있는 방식도 후보에 둔다. 검증할 첫 사용 사례, 고객이 주로 쓰는 채널, 월 예상 발송량과 예산, 발신 명의(프리랜서별 또는 서비스 공용), 회신을 받을 위치, 즉시·예약 발송 여부를 정한다. 여러 고객에게 보낼 때는 수신자별 개별 발송을 기본 제안으로 두어 다른 고객의 연락처가 보이지 않게 한다.

| 방식 | 적합한 경우와 사전 확인 |
| --- | --- |
| 기기 문자·메일 작성기 열기 | 사용자가 직접 확인해 소량을 보낼 때 검토한다. 운영체제·브라우저에 따라 열기 동작이 다르다. 중앙 예약 발송과 전달 추적이 필요하면 서버 연동을 검토한다. |
| 서버 SMS/LMS | 고객 전화번호가 주 연락 수단이고 한 명씩 발송해야 할 때 비교한다. 국가별 발신 번호 등록, 건당 비용, 전달 상태, 회신 가능 여부를 제공자별로 확인한다. [AWS SMS 발신자 등록](https://docs.aws.amazon.com/sms-voice/latest/userguide/registrations.html) |
| 서버 이메일 | 고객 이메일이 확보되어 있고 긴 안내가 필요할 때 검토한다. 도메인 인증, 반송·신고 처리, 수신 거부, 수신자 노출 방식을 확인한다. |
| 비즈니스 메신저 | 고객이 해당 채널을 주로 쓸 때 비교한다. 카카오 알림톡은 정보성 메시지와 승인된 템플릿 범위로 검토하고, 홍보는 브랜드 메시지 등 별도 상품의 자격과 수신 요건을 확인한다. WhatsApp은 비즈니스 계정 연결, 템플릿과 발송 정책을 확인한다. [카카오 알림톡 심사 가이드](https://kakaobusiness.gitbook.io/main/ad/infotalk/audit) [카카오 브랜드 메시지](https://kakaobusiness.gitbook.io/main/ad/brandmessage) [WhatsApp Business Platform](https://developers.facebook.com/documentation/business-messaging/whatsapp/overview) |

도입한다면 한 채널로 시작한다. 발송 미리보기에서 대상 수와 제외 사유를 보여주고, 대기·접수·실패·전달을 제공자가 확인해 주는 범위에서 구분한다. 재시도와 webhook 중복으로 같은 고객에게 두 번 발송되지 않도록 수신자별 상태와 중복 방지 키를 둔다. 수집·발송 동의 및 수신 거부 기록을 어떻게 남길지 정하고 예약 발송 시 실제로 보낼 때 다시 확인한다. 한국에서 광고성 메시지를 발송한다면 정보통신망법 제50조의 사전 동의 원칙, 예외, 표시 및 수신 거부 요건을 적용할 채널과 함께 확인한다. [정보통신망법 제50조](https://www.law.go.kr/LSW/lsLinkCommonInfo.do?chrClsCd=010202&lsJoLnkSeq=1034054981)

## GitHub와 클라우드 개발 환경

1. **저장소 제안** — 비공개 GitHub 저장소에 문서와 이후 코드를 버전 관리한다. 프로젝트 저장소는 [JanooGwan/client-management-service](https://github.com/JanooGwan/client-management-service)다. 이후 작은 브랜치에서 작업하고 검토한 변경을 기본 브랜치에 반영한다.
2. **어디서든 이어가기** — GitHub 계정과 저장소 접근을 연결한 Codex Cloud에서 같은 저장소·브랜치를 체크아웃한다. 지원되는 데스크톱 프로젝트는 연결한 GitHub 저장소를 기본 Cloud 환경에서 사용할 수 있다. 다른 기기나 Claude Code에서도 같은 저장소를 열고 README에서 시작한다. 클라우드 작업별 파일을 다음 작업에서 쓰려면 변경을 커밋해 저장소에 반영한다. [OpenAI Cloud 환경](https://learn.chatgpt.com/docs/environments/cloud-environments)
3. **환경 재현 제안** — 앱 초기화 후 Node.js 버전, 패키지 관리자 및 잠금 파일, DB 마이그레이션과 가상 시드, 비밀 값이 없는 `.env.example`을 버전 관리한다. 설치·DB 준비·실행·검사 명령을 README에 적고, 클라우드 설정과 GitHub CI가 같은 명령을 사용하도록 한다. 테스트 DB는 작업별로 준비하고 운영 DB와 자격 증명을 분리한다. 환경의 외부 네트워크·컨테이너 제약을 확인한 후 의존성 설치와 DB 실행 방법을 정한다.
4. **운영 준비 제안** — 실제 파일럿 전에 별도 환경에서 HTTPS, DB 비공개 연결, 비밀 주입, 마이그레이션 실패 시 복구, 백업 복원과 운영 오류 로그를 확인한다. 배포 도구와 클라우드 개발 환경은 독립적으로 구성한다.

## 개발 순서 제안

1. 후보 직업군을 비교하고 가상 데이터로 고객 찾기 → 상담 메모 저장 → 할 일 완료 → 문서와 일정 확인 흐름을 검증한다.
2. 대상과 첫 기능이 정해지면 저장소·환경을 설정하고 로그인, 계정 단위 권한, 기본 데이터 모델과 마이그레이션을 만든다.
3. 고객과 상담 메모·할 일을 연결한 흐름을 먼저 완성한다. 이어 고객별·전체 일정을 연결하고, 파일럿 범위에 포함된 문서 관리 방식을 적용한다.
4. 두 계정의 접근 경계, 삭제, 백업 복원, 휴대폰 사용성을 확인한 뒤 파일럿을 시작한다.
5. 등록 부담, 기록량, 발송 빈도 중 무엇이 반복 사용을 막는지 보고 가져오기, 단체 메시지, AI, 네이티브 앱의 순서를 결정한다.
