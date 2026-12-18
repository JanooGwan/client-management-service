# Azure VM 자동 배포

VM의 systemd 타이머가 5분 간격으로 공개 GitHub 저장소의 최근 성공한 `main` push CI를 조회한다. 테스트와 GHCR 게시를 모두 마친 커밋의 전체 SHA 태그를 사용한다. VM에서 GHCR 이미지를 먼저 받아 둔 뒤 기존 Compose 프로젝트의 `app` 서비스만 교체한다. 운영 SSH 인바운드 규칙은 그대로 사용할 수 있다.

## VM에서 처음 한 번 설정

Ubuntu VM에 Docker Compose v2, Python 3, systemd가 있고 기존 `meetly-prod-app-1`이 실행 중이어야 한다. 설치 프로그램은 컨테이너의 Compose 라벨에서 프로젝트 이름, 작업 디렉터리, 설정 파일을 읽는다. 설치 전에 `curl -fsS http://127.0.0.1:3000/health`가 정상인지 확인한다. VM은 HTTPS로 GitHub API와 GHCR에 접근해야 하며, 비공개 패키지는 VM의 root Docker 계정에 읽기 권한이 필요하다. 기존 Compose 설정·환경 파일은 신뢰하는 운영자만 수정할 수 있도록 관리한다.

Termius로 VM에 접속한 뒤 홈 디렉터리에서 실행한다.

```bash
git clone --depth 1 https://github.com/JanooGwan/client-management-service.git ~/meetly-deploy-setup
sudo python3 ~/meetly-deploy-setup/deploy/azure/deploy.py install
```

기존 배포에서 Compose 변수 치환에 별도 파일을 지정했고 해당 파일이 라벨에 기록되지 않았다면 설치 명령 끝에 원래 사용한 `--env-file /경로/파일`을 붙인다. 서비스 자체의 `env_file:`은 기존 Compose 파일을 그대로 따른다. 앱 이름을 변경했다면 `--container 이름`을 지정한다. 설치는 기존 프로젝트에서 조회한 앱 ID와 실제 실행 중인 컨테이너 ID가 일치할 때 진행된다.

최초 확인은 타이머 활성화 약 30초 후다. 바로 실행하거나 결과를 확인하려면 아래 명령을 사용한다.

```bash
sudo systemctl start meetly-deploy.service
sudo journalctl -u meetly-deploy.service -n 40 --no-pager
sudo docker inspect --format '{{.Config.Image}}' meetly-prod-app-1
curl -fsS https://meetly.r-e.kr/health
```

### 배포 프로그램 갱신

앱 이미지가 바뀌어도 VM의 배포 프로그램은 자동으로 바뀌지 않는다. `deploy/azure`가 바뀌면 VM에서 다시 설치한다. 처음 설치할 때 `--env-file`이나 `--container`를 썼다면 똑같이 붙인다.

```bash
systemctl is-enabled meetly-backup.timer
git -C ~/meetly-deploy-setup pull
sudo python3 ~/meetly-deploy-setup/deploy/azure/deploy.py install
sudo grep -c meetly-backup.service /usr/local/lib/meetly-deploy/deploy.py
```

첫 명령이 `enabled`가 아니면 [백업부터 설치한다](#백업과-상태-검사-설치). 마지막 명령이 1 이상이면 배포 전 백업이 적용된 것이다.

## 실패와 복구

- 이미지 다운로드에 실패하면 현재 앱은 계속 실행된다. 앱 교체 중에는 짧은 접속 중단이 있을 수 있다.
- 교체 후 DB 연결까지 확인하는 로컬 `/health`가 성공해야 배포를 마친다. 실패하면 이전 로컬 이미지로 앱을 다시 만들고, 복구한 뒤에는 같은 실패 SHA를 건너뛴다. 중간에 VM이 재시작되면 다음 타이머 실행 시 복구부터 시도한다.
- 이미지 복구 범위는 앱이다. DB 마이그레이션은 유지되므로 이전 앱과도 호환되도록 변경한다. 복구 자체가 실패하면 로그와 앱 상태를 확인한다.
- 새 이미지의 마이그레이션 파일 목록이 실행 중인 앱과 다르면 `meetly-backup.service`로 먼저 백업한다. 백업에 실패하거나 [백업이 설치되지 않았으면](#백업과-상태-검사-설치) 앱을 교체하지 않고 5분 뒤 다시 시도한다. 마이그레이션이 없는 배포는 백업 상태와 관계없이 진행한다.
- 백업한 뒤 앱이 교체될 때까지 저장한 내용은 그 백업에 없다. 백업은 같은 VM에 있으므로 잘못된 DB 변경에는 쓸 수 있지만 VM 손실에는 대비하지 못한다. DB를 되돌릴 때는 로그의 `Backed up the database before`에 적힌 시각의 백업을 사용하고 아래 [복구 절차](#백업과-상태-검사-설치)를 따른다.
- 마이그레이션 021 이전 앱으로 되돌아가면 번호별 수신거부 목록을 적용하지 않으므로 광고 발송을 멈춘다. 중단된 발송도 이어받지 않는다. 새 앱으로 1시간 안에 돌아가지 못하면 아래 SQL로 남은 수신 번호와 본문을 지운다. 보내던 번호는 ‘확인 필요’, 나머지는 ‘제외’로 남는다.

```sql
BEGIN;
UPDATE message_attempts a SET number=NULL,
  outcome=CASE a.outcome WHEN 'sending' THEN 'uncertain' ELSE 'skipped' END
  FROM message_campaigns c WHERE c.id=a.campaign_id AND a.outcome IN ('pending','sending')
    AND c.job IS NOT NULL AND c.leased_until <= now();
UPDATE message_campaigns SET job=NULL, lease=NULL, leased_until=NULL
  WHERE job IS NOT NULL AND leased_until <= now();
COMMIT;
```

- 타이머 일시 정지는 `sudo systemctl disable --now meetly-deploy.timer`, 재개는 `sudo systemctl enable --now meetly-deploy.timer`다. 이미 시작한 배포는 완료될 때까지 기다린다.
- 원래 Compose 파일의 고정 태그는 수정하지 않는다. 수동으로 기존 Compose 명령만 실행하면 이전 태그로 돌아갈 수 있으므로 앱 갱신에는 위 서비스를 사용한다. Compose 파일 경로나 실행 옵션을 바꾸면 설치 명령을 다시 실행한다.
- 오래된 이미지 태그는 자동 삭제하지 않는다. `sudo docker system df`로 디스크를 확인하고 운영 중인 이미지와 복구용 `meetly-local:deploy-rollback`을 보존한다.

[GitHub Actions 실행 조회](https://docs.github.com/en/rest/actions/workflow-runs#list-workflow-runs-for-a-workflow) · [Compose 파일과 프로젝트 선택](https://docs.docker.com/reference/cli/docker/compose/) · [Compose 서비스 교체 옵션](https://docs.docker.com/reference/cli/docker/compose/up/)

## 선택 사항 · 환경 파일 암호화

Ubuntu에서 age 1.1 이상과 Docker Compose v2를 사용한다. 배포 서비스가 동작할 때만 호스트 키로 `/etc/meetly/prod.env.age`를 복호화한다. 원래 경로에는 `/run/meetly-env/prod.env`를 가리키는 링크만 남는다. /run이 tmpfs인지 확인한다. 배포 종료 시 임시 파일을 삭제하며, 강제 종료에 대비해 systemd도 정리한다. 자동 배포가 아닌 수동 명령이 강제 종료되면 아래 도우미의 cleanup을 실행한다.

이 방식은 파일 단독 유출에 대비한다. 같은 VM의 root나 Docker 권한, 디스크 전체 및 스냅샷 유출까지 보호하지 않는다. Docker는 전달받은 환경값을 메타데이터에 보관한다. 키는 Git과 DB 백업에 넣지 말고 별도 보안 저장소에 보관한다. 실제 외부 API 키를 활성화하기 전에는 별도 비밀 저장소와 관리 ID 사용을 검토한다. 과거 유출이 의심되는 키는 제공자에서 폐기·교체한다.

1. 현재 앱이 사용하는 파일이 root 소유 600인 `/etc/meetly/prod.env`인지 확인한다. 다른 프로그램도 파일을 읽거나 컨테이너에 파일 자체를 마운트한다면 전환하지 않는다. 환경 파일의 암호화된 복구 사본을 VM 밖에서 확인한다.
2. 타이머를 일시 중지하고 실행 중인 배포가 끝난 후 이 버전의 deploy.py install을 다시 실행한다. 기존 옵션을 유지한다. 설치가 타이머를 다시 켜므로 전환 전 다시 일시 중지한다.
3. 아래 activate는 원본이 암호화 후 복호화한 값과 일치할 때만 원본 경로를 링크로 교체한다. 호스트 키는 `/etc/meetly/env.key`다. 기존 디스크·백업에서 평문 흔적까지 지우지는 않는다.

```sh
sudo apt-get install age
findmnt -n -o FSTYPE /run
sudo systemctl disable --now meetly-deploy.timer
sudo systemctl is-active meetly-deploy.service
# 서비스가 inactive일 때만 계속한다.
sudo python3 /usr/local/lib/meetly-deploy/secret_env.py activate
sudo python3 /usr/local/lib/meetly-deploy/secret_env.py run -- test -s /etc/meetly/prod.env
sudo systemctl start meetly-deploy.service
sudo systemctl enable --now meetly-deploy.timer
```

수동 Compose 작업은 `sudo python3 /usr/local/lib/meetly-deploy/secret_env.py run -- docker compose …`로 감싼다. 값이 출력되는 config와 inspect 원문은 공유하지 않는다. 교체는 root 전용 /run 안에 완성된 새 파일을 준비하고 `rotate /run/새파일` 후 원본을 정리한다. 키 교체는 앱을 새로 생성해야 반영된다. 같은 이미지일 때 배포 타이머는 앱을 교체하지 않는다. 암호화 해제 복구 시 타이머를 멈추고 077 umask의 root 셸에서 age로 별도 임시 파일에 복호화한 후 성공한 경우에만 링크를 원자적으로 교체한다.

[age 사용법](https://github.com/FiloSottile/age) · [Compose env_file](https://docs.docker.com/reference/compose-file/services/#env_file)

## 백업과 상태 검사 설치

**운영 VM에서 별도로 설치해야 한다.** main 이미지가 바뀌어도 호스트의 Python 스크립트와 타이머는 자동으로 바뀌지 않는다. Ubuntu, Docker Compose v2, PostgreSQL 17 공식 이미지와 기본 컨테이너 이름을 기준으로 한다. 운영자만 수정 가능한 검토된 코드에서 실행한다. 기존 파일이 있으면 먼저 설정과 경로를 비교한다.

1. VM과 분리된 신뢰할 수 있는 복구 장치에서 `age-keygen -o meetly-recovery.key`를 실행한다. 해당 개인키의 복구 사본도 별도로 보관한다. `age-keygen -y meetly-recovery.key > backup.pub`로 만든 공개키 한 줄만 VM으로 복사한다. 배포용 env.key와 공유하지 않는다.
2. VM에서 DB 컨테이너가 `meetly-prod-db-1`이고 올바른 POSTGRES_DB와 로컬 소켓 인증을 사용하며, 앱과 Caddy가 각각 `meetly-prod-app-1`, `signpen-caddy`인지 확인한다. Caddy는 SignPen과 함께 쓰는 공용 프록시이고 설정은 SignPen 저장소의 `deploy/shared-caddy.sh`가 관리한다. 이름이 다르면 설치 전 backup.sh와 monitor.py의 대상을 맞춘다. 설치 경로는 저장소 루트다.

```sh
sudo apt-get install age
sudo install -o root -g root -m 600 ~/backup.pub /etc/meetly/backup.pub
sudo bash deploy/azure/install-ops.sh
sudo systemctl list-timers 'meetly-*'
sudo journalctl -u meetly-backup -u meetly-monitor -n 20 --no-pager
```

설치 직후 첫 백업을 실행한다. 이후 매일 한국 시간 03시 10분에 DB를 읽고 표준 출력에서 age로 바로 암호화한다. 로그인 세션, 갱신 정보, 이메일 인증번호, 푸시 등록과 전송 상태를 제외한다. 저장한 문자 템플릿은 보존한다. /var/backups/meetly 안에서 새 백업 완료 후 전용 이름의 14일 초과 백업만 정리한다. 보관 기간은 시범 운영 기본값이다. 백업 실패 시 만료 삭제도 멈춘다. 실패와 작업 지연을 포함하면 하루 이상의 데이터 손실이 가능하다.

VM 고장에도 복구하려면 아래 [VM 밖에 백업 복사](#vm-밖에-백업-복사)도 설정한다. 첫 백업과 이후 월 1회 이상, 버전 변경 전에는 복구 장치에서 아래 검사를 수행한다. 개인키를 VM에 올리지 않는다.

```sh
bash deploy/azure/restore-check.sh "$BACKUP_FILE" "$RECOVERY_KEY_FILE"
```

위 두 변수에 각각 암호문과 복구 개인키의 경로를 지정한다. 복구 장치에는 age와 Docker, PostgreSQL 17 이미지가 필요하다. 운영 사본은 신뢰할 수 있는 경로로 전달한 것만 사용한다. 복호화한 DB가 임시 Docker 볼륨에 기록되므로 암호화된 디스크에서 검사한다. 외부 연결이 없는 새 컨테이너에만 복원하고, 스키마와 세션 행 부재를 확인한 뒤 컨테이너와 임시 볼륨을 없앤다. 호스트 강제 종료 시 잔여 볼륨을 점검한다.

실제 장애 복구는 별도 승인 후 새 DB에 진행한다. 앱·예약 작업을 중지하고 기존 DB를 보존한다. 삭제·수신 거부 이력과 복원 시점 이후의 발송 결과를 대조한 뒤 누락된 삭제와 수신 거부를 먼저 재적용한다. 중복 발송 위험이 해소될 때까지 발송 키를 연결하지 않는다. 계정 경계, 건수와 건강 상태를 확인한 뒤 서비스 연결 대상을 전환한다.

### VM 밖에 백업 복사

암호화한 백업을 Azure Blob Storage에 한 벌 더 둔다. 매시 25분에 새 백업이 있는지 확인해 올리고, 실패하면 다음 시간에 다시 시도한다. 처음에는 최신 백업 하나만 올린다. VM에는 저장소 키를 두지 않고 VM의 관리 ID를 사용한다. 이 ID는 파일을 새로 추가할 수만 있어 VM을 빼앗겨도 이미 올린 백업을 읽거나 바꾸거나 지울 수 없다. 저장소는 VM과 다른 리소스 그룹 `meetly-backup`에 만든다.

1. Azure Portal 위쪽의 Cloud Shell(Bash)을 구독 소유자 계정으로 연다. VM의 리소스 그룹과 이름, 새로 만들 저장소 계정 이름을 넣는다. 저장소 이름은 Azure 전체에서 겹치지 않는 영문 소문자와 숫자 3~24자다. 저장 용량과 요청에 따라 비용이 생긴다.

```sh
git clone --depth 1 https://github.com/JanooGwan/client-management-service.git
bash client-management-service/deploy/azure/setup-offsite.sh VM리소스그룹 VM이름 저장소이름
```

2. 끝에 출력된 `echo https://… | sudo tee /etc/meetly/offsite.url`을 VM에서 실행한다.
3. VM에서 다시 설치한다. 새 백업을 하나 만들고 바로 올린다. 권한이 퍼지기 전이면 403으로 실패할 수 있으니 10분 뒤 `sudo systemctl start meetly-offsite.service`로 다시 확인한다.

```sh
git -C ~/meetly-deploy-setup pull
sudo bash ~/meetly-deploy-setup/deploy/azure/install-ops.sh
sudo journalctl -u meetly-offsite -n 20 --no-pager
```

`Offsite copy complete`가 나오면 Cloud Shell에서 파일이 있는지 확인한다.

```sh
az storage blob list --auth-mode login --account-name 저장소이름 -c backups --query '[].[name,properties.contentLength]' -o table
```

- 저장소의 수명 주기 규칙이 올린 지 14일이 지난 파일을 지운다. Azure가 비정기로 처리하므로 하루 이상 늦을 수 있다. VM의 14일과 별개라 생성일 기준으로는 더 오래 남을 수 있다.
- 사본은 VM과 같은 지역에 있다. 지역 전체 장애에는 대비하지 않는다. 구독이나 `meetly-backup` 그룹을 지우면 사본도 사라진다.
- 같은 VM의 다른 컨테이너도 이 ID로 파일을 추가할 수 있다. 복원할 때는 파일 이름과 크기, 올라온 시각을 VM의 기록과 대조한다.
- 백업은 DB만 담는다. Compose와 Caddy 설정, 환경 파일, 복구 개인키는 VM 밖에 따로 보관한다. 개인키가 없으면 사본이 있어도 복구할 수 없다.
- 복구 검사용 사본은 Cloud Shell이나 Azure CLI가 있는 복구 장치에서 `az storage blob download --auth-mode login --account-name 저장소이름 -c backups -n 파일이름 -f 파일이름`으로 받는다.
- 중단하려면 `sudo systemctl disable --now meetly-offsite.timer`를 실행하고 `/etc/meetly/offsite.url`을 지운다.

### 모니터링

- 2분마다 로컬 /health와 앱·DB·Caddy 컨테이너를 확인한다. 건강 상태 확인이 실패하면 5초 후 한 번 더 확인한다. 가용 RAM이 96MiB 또는 총량의 10% 중 더 큰 값 미만이거나 /var 여유가 2GiB 미만, 백업이 없거나 26시간 경과, 외부 복사를 켠 뒤 26시간 동안 올린 백업이 없으면 비정상으로 기록한다. 임계치는 1GiB급 VM의 초기값이다.
- `sudo journalctl -u meetly-monitor.service --since today`에서 health_failed, low_memory, low_disk, backup_overdue, offsite_overdue, 서비스별 down·oom·unknown을 확인한다. 현재 Docker 상태만 읽으므로 재시작이 끝난 순간적인 OOM은 놓칠 수 있다. 호스트 정지 시 로컬 기록도 멈춘다. 백업 시각 검사는 복구 가능성을 보장하지 않는다.
- `/etc/meetly/alert.to`에 받는 주소 한 줄을 두면 앱의 인증 메일 계정(`/etc/meetly/mail/smtp.env`)으로 운영자에게 메일을 보낸다. 백업·외부 복사 지연과 디스크 부족은 바로, 나머지는 2분 간격 검사에서 연속 두 번 나와야 알린다. 배포 중 앱 교체처럼 잠깐 끊긴 것은 알리지 않는다. 같은 문제는 해결될 때까지 6시간마다 다시 알리고, 모두 사라지면 복구 메일을 한 번 보낸다. 메일에는 이유 코드와 시각만 담는다. 발송에 실패하면 `alert_send_failed`를 기록하고 다음 검사에서 다시 보낸다. 메일 계정 자체가 막히거나 VM이 멈추면 메일도 못 보내므로 아래 외부 확인을 함께 켠다.

```sh
echo 받는주소 | sudo tee /etc/meetly/alert.to >/dev/null && sudo chmod 600 /etc/meetly/alert.to
sudo bash ~/meetly-deploy-setup/deploy/azure/install-ops.sh
```

끄려면 `/etc/meetly/alert.to`를 지운다. 발송 상태는 `/var/lib/meetly-monitor/alert.json`에 남는다.

- 외부 확인은 GitHub Actions의 Meetly public health에서 수동 실행한다. 저장소 Actions 변수 MEETLY_UPTIME_ENABLED를 true로 설정하면 기본 브랜치에서 매시 07분·37분에 HTTPS /health를 확인한다. 장애를 GitHub 실행 실패로 표시한다. 예약 실행의 알림은 워크플로를 만든 사용자에게 가고, 이후 cron을 바꾸거나 워크플로를 다시 켠 사용자가 있으면 그 사용자에게 간다. 메일로 받으려면 GitHub의 Notification settings → System → Actions에서 Email과 "Only notify for failed workflows"를 고른다. [알림 기준](https://docs.github.com/en/actions/concepts/workflows-and-actions/notifications-for-workflow-runs) GitHub 예약은 지연되거나 공개 저장소 장기 비활동 시 중단될 수 있다. [예약 실행 조건](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule)
- 타이머 해제는 `sudo systemctl disable --now meetly-backup.timer meetly-monitor.timer`로 한다. 기존 백업은 유지한다.

### 가상 데이터 검증

```sh
python3 -m unittest discover -s deploy/azure -v
bash deploy/azure/test-backup.sh
python3 deploy/azure/monitor.py --public
```

CI도 첫 두 명령을 실행한다. 두 명령에는 Docker Compose와 age가 필요하다. 복구 실험은 일회용 DB에 마이그레이션을 적용하고 가상 고객, 계약, 메모의 연결과 세션 제외를 확인한다. 고의로 손상한 파일을 테스트할 때 age 오류가 출력될 수 있다. 마지막 명령은 공개 HTTPS 엔드포인트만 조회한다.

[pg_dump](https://www.postgresql.org/docs/17/app-pgdump.html) · [pg_restore](https://www.postgresql.org/docs/17/app-pgrestore.html) · [age](https://github.com/FiloSottile/age)
