# Meetly 모바일 테스트

Android 8.0 이상과 iOS 16.4 이상에서 운영 중인 Meetly를 기기의 WebView로 연다. 인터넷 연결과 같은 Meetly 계정이 필요하다. Chrome이나 Safari에서 로그인했더라도 앱에서 한 번 더 로그인한다. 고객·계약·상담·일정·가상 문자 기능과 서버 데이터는 웹과 공유한다. 테스트에는 가상 고객을 사용한다.

## Codex에서 새 APK 만들기

최신 main을 연 Codex 세션에서 `$meetly-apk main 기준으로 테스트 APK 만들어줘`라고 요청한다. [meetly-apk 스킬](../.agents/skills/meetly-apk/SKILL.md)은 GitHub Actions의 수동 실행을 사용한다. Android 15 에뮬레이터 검사와 압축 파일 검증을 통과한 APK를 커밋과 실행 번호별로 저장한다. 웹 기능은 운영 서버 배포 후 앱을 다시 열면 반영된다.

웹과 Android 앱은 기기 브리지 요청을 `<숫자>|<기존 메시지>` 형식으로 주고받을 수 있다. 새 Android 앱은 이 요청 번호를 응답 앞에 그대로 붙이고 새 웹은 같은 번호의 응답만 처리한다. 새 웹이 옛 Android 앱을 여는 경우 앱이 번호 지원 속성을 제공하지 않으므로 기존의 번호 없는 메시지와 응답을 그대로 사용한다. 새 앱은 번호 없는 요청을 받는 기존 캐시된 웹과도 호환하며 기존 응답 형식으로 돌려준다. iOS는 이미 요청별 Promise에 대응하는 `replyHandler`를 사용하므로 별도 요청 번호 형식을 넣지 않는다.

## 안드로이드폰에 설치하기

1. 휴대폰에서 GitHub에 로그인하고 **Actions → Meetly mobile preview**의 성공한 실행을 연다.
2. **Artifacts → Meetly-Android-preview**를 내려받아 ZIP을 풀고 `app-debug.apk`를 연다. 기기에서 요구하면 해당 파일 앱에 설치 권한을 부여한다.
3. Meetly를 열어 로그인하고 **고객 → 연락처 가져오기**에서 테스트 연락처를 선택한다. **더 선택**으로 번호를 추가할 수 있다. 앱에서 대상과 번호를 확인하고 저장한다. 주소록 전체 읽기 및 문자 전송 권한은 요청하지 않는다.

GitHub의 다운로드 보관 기간은 30일이다. 미리보기는 CI 실행별 디버그 키로 서명한다. 이전 테스트판과 서명이 달라 업데이트 설치가 거부될 때만 기존 테스트 앱을 제거한 뒤 새 APK를 설치한다. 앱을 제거하면 기기 내 로그인 정보가 지워지고 서버에 저장된 고객은 유지된다.

로컬 빌드는 JDK 17, Android SDK Platform 35, Gradle 8.11.1 환경에서 `gradle -p mobile/android assembleDebug`를 실행한다. APK 경로는 `mobile/android/app/build/outputs/apk/debug/app-debug.apk`다. 기기 설치 제한은 제조사·관리 정책에 따라 다를 수 있다. [Android 개발자 설치 안내](https://developer.android.com/studio/run/device) · [연락처 선택 인텐트](https://developer.android.com/guide/components/intents-common#Contacts)

## 엑셀 등록 확인

**고객 → 연락처 가져오기 → 엑셀 파일 선택**에서 2MB 이하의 `.xlsx` 파일을 연다. 첫 번째 시트의 첫 행에는 이름, 전화번호, 이메일(선택)을 적고 아래에 가상 고객 최대 1,000명을 넣는다. 미리보기에서 기존 번호, 중복 번호와 잘못된 행을 확인하고 그룹을 골라 200명씩 저장한다. 남은 고객은 **신규 선택**으로 이어서 저장한다. 기존 고객과 수신 동의 상태가 바뀌지 않는지 확인한다.

Android 앱의 엑셀 선택에는 파일 선택기가 포함된 새 APK가 필요하다. [WebView 파일 선택](https://developer.android.com/reference/android/webkit/WebChromeClient#onShowFileChooser(android.webkit.WebView,%20android.webkit.ValueCallback,%20android.webkit.WebChromeClient.FileChooserParams))과 [시스템 문서 선택기](https://developer.android.com/training/data-storage/shared/documents-files)를 사용한다. 사용자가 읽기를 허용한 문서 하나만 열고 저장소 전체 권한은 요청하지 않는다. Android 11부터는 Android/data와 Android/obb 아래 파일을 선택할 수 없다. 이전 APK에서는 브라우저에서 엑셀을 가져올 수 있다.

## 아이폰에서 테스트하기

macOS에서 Xcode와 XcodeGen을 설치하고 `mobile/ios`에서 `xcodegen generate` 후 `open Meetly.xcodeproj`를 실행한다. 시뮬레이터에서는 곧바로 실행할 수 있다. 실기기는 Xcode에서 서명 팀과 사용 가능한 번들 ID를 설정한 뒤 연결한 iPhone을 선택해 실행한다. TestFlight 외부 배포는 Apple Developer Program 및 App Store Connect 설정이 필요하다. 연락처 선택 창에서 고른 고객만 앱으로 전달된다. [Apple 실기기 실행](https://developer.apple.com/documentation/xcode/running-your-app-in-simulator-or-on-a-device) · [Apple 연락처 선택기](https://developer.apple.com/documentation/contactsui/cncontactpickerviewcontroller)
