---
name: meetly-apk
description: Use when the user requests a fresh Meetly Android test APK, an APK download from main, or recovery of a specific Meetly mobile preview build. 안드로이드 APK 빌드, 테스트 설치 파일, 병합 후 APK 재생성.
---

# Meetly Android 테스트 APK

운영 웹을 여는 디버그 APK다. 웹 배포와 앱 빌드 상태를 따로 확인한다. 스토어용 서명이나 배포는 이 스킬의 범위 밖이다.

## 빌드

저장소 루트에서 Python 3.9 이상과 인증된 GitHub CLI를 사용한다. 저장소의 Actions 실행 및 아티팩트 읽기 권한이 필요하다. 토큰은 출력하지 않는다.

1. 요청한 변경이 원격 main에 포함됐는지 확인한다. 병합 직후라면 병합 커밋 전체 SHA를 사용한다. 이전 파일이나 가장 최근에 성공한 다른 브랜치의 실행을 대신 전달하지 않는다.
2. 아래 예시는 현재 main으로 새 빌드를 한 번 시작한다. 결과 폴더는 저장소 밖에서 선택한다.

```bash
sha=$(gh api repos/JanooGwan/client-management-service/commits/main --jq .sha)
python3 .agents/skills/meetly-apk/build.py --sha "$sha" --out /workspace/shared/downloads
```

3. 실행 URL을 보관한다. 도구 대기 시간이 지나면 기존 프로세스부터 확인한다. 완료하면 APK 절대 경로, 커밋, 실행 링크, APK SHA-256을 전달한다. Android 15 에뮬레이터 설치·실행과 실기기 테스트를 구분한다.

## 자주 생기는 문제

| 상황 | 대응 |
| --- | --- |
| main 병합 후 APK가 없음 | 현재 모바일 워크플로는 main 푸시를 무시한다. 수동 실행한다. |
| 응답 유실, 대기 중단 | Actions에서 같은 SHA의 수동 실행을 찾고 기존 명령에 `--run-id 숫자`를 붙인다. 실행을 중복 생성하지 않는다. |
| 업로드 성공 후 설치 실패 | Android 작업 로그를 확인한다. 재시도 시 이전 실행의 파일과 섞이지 않게 새 실행을 사용한다. |
| CLI 다운로드 거부 | 표시된 아티팩트 ID로 GitHub 플러그인의 `download_workflow_artifact`를 호출한다. ZIP을 작업 공간으로 받아 기존 명령에 `--run-id 숫자 --archive ZIP경로`를 붙인다. 임시 서명 URL은 공유하지 않는다. |
| ZIP 검증 실패 | GitHub의 digest는 다운로드한 ZIP과 비교한다. 전달할 APK의 체크섬은 압축 해제 후 별도 계산한다. |
| 이전 앱과 서명 충돌 | CI 디버그 키가 달라질 수 있다. 업데이트가 거부될 때만 기기 내 로그인 정보가 지워짐을 알리고 기존 테스트 앱 제거 및 재설치를 안내한다. |

[설치 안내](../../../docs/mobile-preview.md) · [모바일 워크플로](../../../.github/workflows/mobile-preview.yml)
