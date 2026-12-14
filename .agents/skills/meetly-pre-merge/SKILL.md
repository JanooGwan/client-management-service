---
name: meetly-pre-merge
description: Use when a user requests a Meetly merge into main, including "main 병합 ㄱㄱ", "develop에서 main으로 푸시", a PR number targeting main, multiple PRs, or a pre-merge check.
---

# Meetly main 병합

[GitHub 작업 규칙](../../../GITHUB.md)을 읽고 검증한 변경만 병합한다. 점검 요청은 결과 보고에서 끝낸다. 병합 권한은 사용자 요청에서 확인한다.

## 병합 전

1. **대상 고정**. `git fetch origin` 후 PR 번호, base가 main인지, base SHA와 head SHA, 초안 여부, 승인·충돌 상태를 기록한다. 여러 후보 중 요청 범위가 불분명하면 확인한다. 기존 작업은 보존하고 깨끗한 작업 공간에서 최신 main과 합친 결과를 검사한다.
2. **gstack Review**. 설치된 `.agents/skills/gstack-review/SKILL.md`를 읽고 변경 전체와 리뷰 의견을 확인한다. 계정 경계, 동시 저장·삭제, DB 변경과 이전 버전 호환성, 실제 발송 가능성을 살핀다.
3. **gstack QA**. `.agents/skills/gstack-qa/SKILL.md`를 읽고 격리된 환경에서 정상·실패 경로와 인접 기능을 검증한다. 가상 데이터만 사용한다. 계정별 API는 다른 계정으로도 확인하고 화면 변경은 휴대폰·태블릿·PC 크기에서 확인한다. 문자·메일·푸시는 모의 처리한다. 문서와 스킬은 링크, 트리거와 모의 요청으로 검증한다.
4. **수정**. 기능 변경·버그 수정에는 Superpowers `test-driven-development`로 실패하는 테스트를 먼저 확인하고 최소 수정 후 재실행한다. 이미 작성된 코드의 TDD 여부는 근거가 있어야 기록한다. 작은 커밋으로 푸시하고 변경된 후보를 다시 리뷰하고 QA한다.
5. **최종 검증**. Superpowers `verification-before-completion`을 읽고 실제 명령의 종료 코드와 결과를 확인한다. [CI](../../../.github/workflows/ci.yml)에 맞춰 백엔드 타입·PostgreSQL 테스트, Rust·웹 테스트와 빌드, 컨테이너 기동을 확인한다. 최신 PR의 GitHub Actions `Build and test` 성공과 모든 필수 검사·승인을 확인한다.

## 중단과 재검증

| 상황 | 처리 |
| --- | --- |
| 급한 요청, 이전 QA 통과, 검사 일부 누락 | 최신 증거를 확보한다. 필수 스킬이나 검사가 막히면 원인을 해결하고 재검증할 때까지 병합을 보류한다. |
| 새 커밋, 다른 PR 병합으로 main 변경 | SHA를 다시 고정하고 최신 조합으로 검증한다. 여러 PR은 각각의 승인·검사와 합친 결과를 모두 확인한다. |
| PR에서 GHCR 게시가 skipped | main push 전용이라 정상이다. 빌드 검사는 반드시 성공해야 한다. |
| 운영이 정상 응답하지만 버전 불명 | 서비스 상태와 새 버전 반영 여부를 구분해 보고한다. |

## 병합과 배포

직전에 대상과 두 SHA를 다시 조회한다. 예를 들어 검증한 PR 번호와 head SHA를 각각 PR, HEAD_SHA에 담아 `gh pr merge "$PR" --merge --match-head-commit "$HEAD_SHA"`로 일반 병합한다. 보호 규칙을 우회하지 않는다. develop PR 제목은 `develop -> main`이다.

병합 커밋 SHA로 main push 실행을 찾아 빌드와 GHCR 게시가 모두 성공했는지 본다. [Azure 배포 주기](../../../deploy/azure/README.md)를 고려해 운영 `https://meetly.r-e.kr/health`와 첫 화면을 확인한다. 가능하면 실제 이미지 SHA나 변경된 정적 자산까지 대조한다. 실패 시 후속 병합을 멈추고 로그와 운영 영향을 확인한다.

결과에 PR·SHA, Review 발견 및 조치, QA 시나리오, 테스트 결과, CI 링크, 병합·게시·운영 상태, 미확인 범위를 남긴다. 건너뛴 검사는 이유와 함께 구분한다.
