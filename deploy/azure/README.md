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

## 실패와 복구

- 이미지 다운로드에 실패하면 현재 앱은 계속 실행된다. 앱 교체 중에는 짧은 접속 중단이 있을 수 있다.
- 교체 후 DB 연결까지 확인하는 로컬 `/health`가 성공해야 배포를 마친다. 실패하면 이전 로컬 이미지로 앱을 다시 만들고, 복구한 뒤에는 같은 실패 SHA를 건너뛴다. 중간에 VM이 재시작되면 다음 타이머 실행 시 복구부터 시도한다.
- 이미지 복구 범위는 앱이다. DB 마이그레이션은 유지되므로 이전 앱과도 호환되도록 변경하고 파괴적 변경 전에는 별도로 백업한다. 복구 자체가 실패하면 로그와 앱 상태를 확인한다.
- 타이머 일시 정지는 `sudo systemctl disable --now meetly-deploy.timer`, 재개는 `sudo systemctl enable --now meetly-deploy.timer`다. 이미 시작한 배포는 완료될 때까지 기다린다.
- 원래 Compose 파일의 고정 태그는 수정하지 않는다. 수동으로 기존 Compose 명령만 실행하면 이전 태그로 돌아갈 수 있으므로 앱 갱신에는 위 서비스를 사용한다. Compose 파일 경로나 실행 옵션을 바꾸면 설치 명령을 다시 실행한다.
- 오래된 이미지 태그는 자동 삭제하지 않는다. `sudo docker system df`로 디스크를 확인하고 운영 중인 이미지와 복구용 `meetly-local:deploy-rollback`을 보존한다.

[GitHub Actions 실행 조회](https://docs.github.com/en/rest/actions/workflow-runs#list-workflow-runs-for-a-workflow) · [Compose 파일과 프로젝트 선택](https://docs.docker.com/reference/cli/docker/compose/) · [Compose 서비스 교체 옵션](https://docs.docker.com/reference/cli/docker/compose/up/)
