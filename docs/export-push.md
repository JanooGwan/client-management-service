# 고객 명단 저장과 월간 문자 알림

## 엑셀로 저장하기

고객 수첩에서 검색과 필터를 적용하고 **엑셀 내보내기 → 엑셀 파일 저장**을 누른다. 현재 수첩에서 조건에 맞는 고객을 모든 페이지에서 모은다. 1만 명을 초과하면 조건을 좁힌다. 체험 수첩은 체험 데이터만 내보낸다.

이름, 전화번호, 이메일 세 열을 텍스트로 저장한다. 전화번호 첫 자리 0을 보존하고 수식처럼 보이는 이름도 문자열로 취급한다. 상담 메모와 계약 정보는 빠진다. 서버는 파일을 보관하지 않는다. 내려받은 파일에는 암호가 없으므로 개인 저장소에 두고 사용이 끝나면 삭제한다.

- 웹에서는 브라우저의 다운로드 목록을 확인한다.
- Android 앱 0.2에서는 [시스템 저장 창](https://developer.android.com/training/data-storage/shared-documents)에서 위치를 선택한다. 최신 [Android System WebView](https://developer.android.com/reference/androidx/webkit/WebViewCompat)가 필요하다.
- Android 앱에서 저장 응답이 120초 안에 오지 않으면 실패 안내가 표시되고 내보내기 창을 닫거나 취소할 수 있다. 요청 번호를 지원하는 새 앱은 시간 초과된 엑셀 요청의 슬롯을 즉시 풀고 늦은 응답은 요청 번호로 버린다. 요청 번호를 지원하지 않는 옛 앱은 늦은 저장 응답이 오기 전까지 엑셀 저장이 막힐 수 있고, 그때는 앱을 다시 연다.
- iPhone과 iPad 앱 0.2에서는 [공유 메뉴](https://developer.apple.com/documentation/uikit/uiactivityviewcontroller)에서 파일에 저장을 선택한다. 기존 앱에서 저장 창이 안 열리면 웹 브라우저를 사용한다.

## 월간 문자 알림 켜기

상담사가 모바일 앱에서 본인 수첩을 열고 **홈 → 이번 달 문자 → 알림 켜기**를 누른 뒤 기기 알림 권한을 허용한다. 발송 24시간 전부터 미승인 자동 발송 문구를 안내하고, 직접 발송 시각과 보류·결과 확인이 필요한 일정도 알린다. 고객에게 문자를 보내거나 문구를 자동 승인하지 않는다. 고객 이름, 전화번호, 문자 원문은 푸시에서 제외한다.

알림은 최대 24시간인 개별 세션에 연결된다. 로그인 유지를 선택해도 등록이 새 세션으로 이전되지는 않는다. 세션이 바뀌면 알림 상태를 확인하고 다시 켠다. 홈에서 알림을 끄거나 로그아웃하면 등록이 삭제된다. 이미 전송한 알림은 기기에 남을 수 있다. 알림이 도착하지 않으면 홈과 월간 발송 화면에서 확인한다.

## 배포 설정

1. PostgreSQL에 기존 마이그레이션을 포함해 `backend/migrations/007-push.sql`까지 적용한다. 로컬에서는 `npm --prefix backend run migrate`를 쓴다. Firebase 설정이 없으면 푸시만 꺼진 상태로 동작한다.
2. 동일한 Firebase 프로젝트에 앱을 등록하고 Cloud Messaging API를 활성화한다. [Firebase Admin SDK 설정](https://firebase.google.com/docs/admin/setup)에 따라 서버에 전송 권한이 있는 ADC를 제공한다. Azure에서 자격 증명 파일이 필요하면 Git 작업 경로 밖에 보관하고 앱 컨테이너에서만 읽기 전용으로 마운트한다. `GOOGLE_APPLICATION_CREDENTIALS`에는 컨테이너 내부 경로를 지정한다. 관리자 키를 앱, GitHub 빌드 설정이나 로그에 넣지 않는다.
3. 서버에 `MEETLY_FCM_PROJECT_ID`와 `MEETLY_FCM_TOKEN_KEY`를 함께 주입한다. 후자는 다른 비밀과 구분한 무작위 32바이트의 64자리 16진수다. 기존 운영 비밀 관리 절차로 저장한다. 프로젝트 ID만 설정하면 키 검증에서 시작이 중단된다. 설정을 바꾼 뒤 앱 컨테이너를 다시 만들고 /health를 확인한다.
4. [Android 설정](https://firebase.google.com/docs/cloud-messaging/android/get-started)에서 패키지 `kr.meetly.preview`의 클라이언트 설정을 받아 로컬은 `mobile/android/app/google-services.json`에 둔다. CI는 GitHub Actions 비밀 `MEETLY_GOOGLE_SERVICES_JSON`에 이 파일 내용을 등록하고 main에서 모바일 워크플로를 수동 실행한다. 작업 브랜치 빌드에는 이 설정이 빠진다. Android 8 이상, Firebase Messaging 24.1.2 기준이며 Google Play 서비스가 없는 기기나 연결이 제한된 지역에서는 수신을 보장할 수 없다. [Android 13 이상 알림 권한](https://developer.android.com/develop/ui/views/notifications/notification-permission)을 확인한다.
5. [Apple 설정](https://firebase.google.com/docs/cloud-messaging/ios/get-started)에서 실제 서명할 번들 ID를 등록한다. `mobile/ios/Meetly/GoogleService-Info.plist`를 저장한 뒤 XcodeGen으로 재생성한다. iOS 16.4 이상, FirebaseMessaging 11.15.0 기준이다. Push Notifications를 지원하는 Apple 개발자 팀과 프로비저닝 프로파일, Firebase에 등록한 APNs 인증 키가 필요하다. 현재 개발용 서명 설정을 사용하므로 배포용 빌드에서는 APNs 환경과 서명을 다시 확인한다.

서버는 1분마다 한국 시간 기준 월간 상태를 확인한다. 세션·일정·월·상태 조합으로 중복 처리를 줄인다. [FCM 전송](https://firebase.google.com/docs/cloud-messaging/send/admin-sdk)에 실패하면 5분 간격으로 최초 포함 최대 3회 시도한다. 수신 보장은 없다. [등록 토큰](https://firebase.google.com/docs/cloud-messaging/manage-tokens)은 AES-256-GCM으로 암호화하고 만료된 세션과 등록 해제된 토큰을 정리한다. 장애 시 서버에서 프로젝트 ID를 제거하고 앱을 다시 시작해 전송을 중단한다. 암호화 키 교체 전에는 전송을 멈추고 기존 등록을 정리한 뒤 재등록을 안내한다.

## 실기기 확인표

별도 테스트 계정과 가상 고객만 사용한다. 기종, OS, 앱 버전, 성공 여부만 기록한다.

- [ ] 휴대폰과 태블릿에서 로그인 후 가로·세로 회전, 큰 글자, 키보드가 열린 상태로 고객을 추가한다.
- [ ] 엑셀 저장을 취소한 뒤 다시 저장한다. 파일을 열어 선택한 범위, 열 세 개와 전화번호 첫 자리 0을 확인한다.
- [ ] 발송 연습에서 유지·동의 1명 포함, 해지·동의 미확인 2명 제외와 각 사유, 실제 발송 0건을 확인한다.
- [ ] 알림 권한을 거부한 뒤 설정에서 허용한다. 테스트용 직접 발송 알림 일정을 설정하고 앱을 열었을 때와 백그라운드에서 각각 수신을 확인한다. 잠금 화면에 개인정보가 없어야 한다.
- [ ] 알림을 끈 뒤 새 일정의 알림이 오지 않는지 확인한다. 로그아웃 후 다른 계정으로 바꿔 이전 계정 알림이 새로 전송되지 않는지 확인한다.
