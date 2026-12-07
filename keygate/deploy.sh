#!/usr/bin/env bash
# 长安远程自建验证后端一键部署（Keygate + Postgres + Caddy）
# 目标：全新 Ubuntu / Debian 服务器。幂等：重复执行只会更新镜像并重启服务，
# 不会丢数据（Postgres 用具名卷 pgdata，Caddy 证书用具名卷 caddy_data）。
# 前置：域名的 A 记录已指到本服务器公网 IP（否则 Caddy 拿不到证书，会反复重试；
# 脚本只警告不退出，DNS 生效后 Caddy 会自动拿到证书）。
# 用法（服务器上）：把本目录传上去，执行 ./deploy.sh
set -euo pipefail

cd "$(dirname "$0")"
PROJECT=keygate
COMPOSE="docker compose -p $PROJECT -f docker-compose.yml"

need_cmd() { command -v "$1" >/dev/null 2>&1 || { echo "缺少命令：$1" >&2; exit 1; }; }

# ---------- 1. 装 Docker（未装才装） ----------
if ! command -v docker >/dev/null 2>&1; then
  echo "== 安装 Docker =="
  need_cmd apt-get
  sudo apt-get update -qq
  sudo apt-get install -y -qq ca-certificates curl gnupg
  sudo install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/debian/gpg | sudo gpg --dearmor -o /etc/apt/keyrings/docker.gpg
  sudo chmod a+r /etc/apt/keyrings/docker.gpg
  # shellcheck disable=SC1091
  . /etc/os-release
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] https://download.docker.com/linux/debian $VERSION_CODENAME stable" \
    | sudo tee /etc/apt/sources.list.d/docker.list >/dev/null
  sudo apt-get update -qq
  sudo apt-get install -y -qq docker-ce docker-ce-cli containerd.io docker-compose-plugin
  sudo usermod -aG docker "$USER" || true
  echo "Docker 已装好；如提示权限不足，重新登录一次再执行本脚本。"
fi
docker compose version >/dev/null 2>&1 || { echo "docker compose 插件不可用" >&2; exit 1; }
need_cmd curl
need_cmd openssl

# ---------- 2. .env：缺失则从模板生成，空密钥自动填 hex 随机值 ----------
if [ ! -f .env ]; then
  cp .env.example .env
  echo "已从 .env.example 生成 .env"
fi
gen_hex() { openssl rand -hex 32; }
fill_empty() { # fill_empty KEY VALUE：只在 KEY 为空时填
  local key="$1" val="$2" cur=""
  cur="$(grep -E "^${key}=" .env | cut -d= -f2- || true)"
  if [ -z "$cur" ]; then
    if grep -qE "^${key}=" .env; then
      sed -i "s|^${key}=.*|${key}=${val}|" .env
    else
      printf '%s=%s\n' "$key" "$val" >> .env
    fi
    echo "已生成 ${key}"
  fi
}
fill_empty POSTGRES_PASSWORD "$(gen_hex)"
fill_empty JWT_SECRET "$(gen_hex)"
fill_empty LICENSE_SIGNING_KEY "$(gen_hex)"
# shellcheck disable=SC1091
set -a; . ./.env; set +a
DOMAIN="${DOMAIN:?DOMAIN 未设置}"
echo "域名：$DOMAIN"

# ---------- 3. DNS 预检（只警告） ----------
if getent hosts "$DOMAIN" >/dev/null 2>&1; then
  echo "DNS：$DOMAIN 已解析：$(getent hosts "$DOMAIN" | awk '{print $1}' | head -1)"
else
  echo "警告：$DOMAIN 尚未解析到本机，Caddy 暂时拿不到 HTTPS 证书；DNS 生效后它会自动重试。"
fi

# ---------- 4. 拉镜像、起 Keygate + Postgres ----------
echo "== 拉取镜像 =="
$COMPOSE pull --quiet
echo "== 启动 Keygate + Postgres =="
$COMPOSE up -d

# ---------- 5. 等 Keygate 健康 ----------
echo "== 等待 Keygate 健康（最多 90 秒） =="
ok=0
for _ in $(seq 1 18); do
  if curl -fsS "http://127.0.0.1:${KEYGATE_PORT:-9000}/health" >/dev/null 2>&1; then ok=1; break; fi
  sleep 5
done
[ "$ok" = 1 ] || { echo "Keygate 未能在 90 秒内变健康，查看日志：docker compose -p $PROJECT logs keygate" >&2; $COMPOSE ps; exit 1; }
echo "Keygate 健康"

# ---------- 6. Caddy（独立容器，接 compose 网络 keygate_default） ----------
echo "== 启动 Caddy =="
docker volume create caddy_data >/dev/null
docker volume create caddy_config >/dev/null
if docker ps -a --format '{{.Names}}' | grep -qx caddy; then
  docker rm -f caddy >/dev/null
fi
docker run -d --name caddy --restart unless-stopped \
  --network "${PROJECT}_default" \
  -p 80:80 -p 443:443 \
  -e "DOMAIN=$DOMAIN" \
  -v "$PWD/Caddyfile:/etc/caddy/Caddyfile:ro" \
  -v "$PWD/config:/srv/config:ro" \
  -v caddy_data:/data -v caddy_config:/config \
  caddy:2-alpine >/dev/null
sleep 3

# ---------- 7. 状态检查 ----------
echo "== 状态检查 =="
$COMPOSE ps
docker ps --filter name=caddy --format 'table {{.Names}}\t{{.Status}}\t{{.Ports}}'
echo "--- https://$DOMAIN/health（应含 ok/healthy，DNS 未生效时可能失败，等 DNS 生效后重试）"
curl -fsS "https://$DOMAIN/health" || echo "（通过 https 暂未通：多半是 DNS 未生效或证书签发中，稍后重试本命令）"
echo "--- https://$DOMAIN/config.json"
curl -fsS "https://$DOMAIN/config.json" || echo "（通过 https 暂未通，原因同上）"
echo
echo "部署完成。下一步："
echo "  1. 打开 https://$DOMAIN 完成 Keygate 首次设置向导（建产品 changan-remote、免费计划）"
echo "  2. App 端已在原生走 https://$DOMAIN/config.json；服务器上线后发新版 IPA 生效"
echo "  3. 改公告/云变量：编辑 config/config.json 即可，立即生效（Caddy 直接读盘）"
