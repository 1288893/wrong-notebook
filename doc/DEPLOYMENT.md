# 部署流程（本 fork 生产环境）

## 访问方式

1. 先连接 OpenVPN：`xyhykj`
2. 用密钥登录服务器：
   ```
   ssh -i C:\Users\admin\.ssh\id_ed25519 root@192.168.9.10
   ```

## 完整发布流程（必须按顺序，且等 docker build 结束再执行后面命令）

```bash
cd /storage/wrong-notebook/wrong-notebook
git fetch origin && git reset --hard origin/main
docker build -t wrong-notebook:local .
cd ../
docker compose down
docker compose up -d
```

要点：

- `docker build` 会跑全量测试，**必须等构建完成**再执行 `docker compose`，否则会用旧镜像启动。
- `docker compose` 必须在 **`/storage/wrong-notebook`（父目录）** 执行，父目录的 compose 用的是 `image: wrong-notebook:local`。
- 子目录 `wrong-notebook/docker-compose.yml` 用的是 `ghcr.io/margrop/wrong-notebook:latest`（上游镜像），**不要在那里执行 `docker compose up -d`**，否则会短暂跑成官方版。
- 数据卷：`/storage/wrong-notebook/data`（SQLite `dev.db`）与 `/storage/wrong-notebook/config`。
- 容器启动时由 entrypoint 自动执行 `prisma migrate deploy`。

## 发布后验证

```bash
docker inspect wrong-notebook --format 'image={{.Config.Image}} status={{.State.Status}} health={{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}'
curl -s -o /dev/null -w "login=%{http_code}\n" http://127.0.0.1:3000/login
curl -s -o /dev/null -w "asr=%{http_code}\n" -X POST http://127.0.0.1:3000/api/asr
```

预期：`image=wrong-notebook:local`、`status=running`、`health=healthy`、`login=200`、`asr=401`（401 表示路由存在且需要登录）。
