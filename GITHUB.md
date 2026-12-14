# 커밋과 푸시

한 커밋에는 한 가지 목적을 담는다. 예를 들어 발신번호 검증과 월간 예약 기능은 각각 커밋한다. 동작 변경과 이를 검증하는 테스트는 함께 담아 각 커밋을 따로 검토하거나 되돌릴 수 있게 한다.

커밋 제목은 `<type>: <한국어 변경 요약>` 형식으로 쓴다. 대상과 달라진 동작이 제목에서 드러나게 한다.

| 유형 | 예시 |
| --- | --- |
| 기능 추가 | `feat: SOLAPI 문자 발송 연동 추가` |
| 버그 수정 | `fix: 해지한 계약을 문자 발송 대상에서 제외` |
| 동작을 유지하는 구조 변경 | `refactor: 계정 ID 타입을 Integer에서 Long으로 변경` |
| 테스트 | `test: 월간 문자 중복 발송 검증 추가` |
| 문서 | `docs: 문자 발송비 결정 기록` |
| CI 설정 | `ci: PR에서 백엔드 테스트 실행` |

작업 단위마다 관련 변경만 스테이징하고 차이와 검사 결과를 확인한 뒤 커밋한다. 커밋을 마치면 해당 작업 브랜치에 바로 푸시한다. 원격 추적이 없는 브랜치의 첫 푸시는 `git push -u origin HEAD`, 이후에는 `git push`를 사용한다.

## 모든 main 병합

사용자가 “main 병합 ㄱㄱ”처럼 요청하면 매번 [meetly-pre-merge](.agents/skills/meetly-pre-merge/SKILL.md)를 실행한다. 특정 PR, 여러 PR, develop 병합에 모두 적용한다. 스킬은 에이전트가 수행하며 GitHub Actions가 자동 실행하는 검사는 [CI 설정](.github/workflows/ci.yml)에서 확인한다.

1. 기능 구현·버그 수정 시 Superpowers `test-driven-development`로 실패하는 테스트부터 작성한다.
2. 최신 main에 합칠 변경을 gstack Review로 검토하고 gstack QA로 사용자 흐름과 예외 상황을 확인한다.
3. 문제가 있으면 수정하고 다시 검증한다. Superpowers `verification-before-completion`으로 실제 검사 결과를 확인한다.
4. 최신 PR의 GitHub Actions `Build and test`와 필수 검사·승인이 모두 통과한 뒤 일반 머지 커밋으로 병합한다. 실패·누락·충돌이 남으면 병합을 보류한다. main이나 PR에 새 커밋이 들어오면 다시 검증한다.
5. 병합 후 해당 SHA의 main 빌드와 GHCR 게시, Azure 반영, 운영 `/health`와 첫 화면을 확인한다. 검사 결과와 배포 증거, 확인하지 못한 항목을 구분해 보고한다.

## develop에서 main으로 병합

사용자가 “develop에서 main으로 푸시해줘”라고 요청하면 다음 절차로 병합까지 진행한다.

1. GitHub에서 대상 브랜치(base)가 `main`, 소스 브랜치(head)가 `develop`인 PR을 확인한다. 열려 있는 PR이 있으면 재사용하고, 없으면 새로 만든다. PR 제목은 정확히 `develop -> main`으로 지정한다.
2. 저장소의 필수 검사가 통과하고 병합 조건이 충족되면 **Create a merge commit**으로 병합한다. 이 방식으로 `develop`의 각 커밋과 해시를 `main` 이력에 보존한다.
