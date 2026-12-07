# 长安远程自建验证后端（Keygate）

目标：让 App 脱离 XXAuth（api.xxauth.com），验证服务跑在自己的服务器上。
第一步只做免费模式：**无卡密、无强制登录、无心跳**，App 原生端只读公开静态配置。
卡密生成/验证、设备绑定、管理后台深度使用留给第二步。

## 架构

```
iPhone App（原生）
  └─ GET https://xinglyun.mooo.com/config.json   公开静态配置，无密钥
       ├─ login_mode: "free"        免费模式，不拦卡密
       ├─ heartbeat_interval: 30    预留，第二步浮动许可心跳用
       ├─ latest_version: "1.0.2"   新版本提示
       ├─ announcements: []         公告（空列表）
       └─ variables: {...}          6 个云变量（捐赠开关/收款码/联系方式等）
  └─ Keygate 本体只在第二步用（卡密/浮动许可）；第一步已随服务一起部署好

H5（浏览器）不受影响，仍走 Vercel /api/verify 代理（XXAuth），行为不变。
```

服务器上一共 3 个容器：`keygate`（ghcr.io/tabloy/keygate:latest）、`postgres:18-alpine`、
`caddy:2-alpine`（HTTPS 入口 + 静态 /config.json）。数据持久化在具名卷
`pgdata`（数据库）、`caddy_data`（证书）。

## 部署步骤（服务器买好后）

1. 把域名 `xinglyun.mooo.com` 的 A 记录指到服务器公网 IP（雨云香港 ¥33/月）。
   这一步必须先做，否则 Caddy 拿不到 Let's Encrypt 证书。
2. 把本目录传到服务器，例如 `/opt/keygate`（`scp -r keygate/ root@服务器:/opt/keygate`）。
3. `cd /opt/keygate && ./deploy.sh`。脚本幂等，可重复执行。
   - 未装 Docker 时自动安装；
   - 首次运行自动生成 `.env`（含 `POSTGRES_PASSWORD` / `JWT_SECRET` /
     `LICENSE_SIGNING_KEY` 三个 hex 随机值），已有的 `.env` 不会被覆盖；
   - 拉镜像、起服务、等健康、起 Caddy、输出状态检查。
4. 打开 `https://xinglyun.mooo.com` 完成 Keygate 首次设置向导
   （管理员邮箱见 `.env` 的 `ADMIN_EMAILS`，用邮箱验证码登录）。
   第一步不需要在 Keygate 后台建任何东西——产品与免费计划是第二步的事。
5. 验证：`curl https://xinglyun.mooo.com/health` 应返回 200；
   `curl https://xinglyun.mooo.com/config.json` 应返回与 `config/config.json` 相同的内容。

## 部署后检查

```bash
docker compose -p keygate ps            # keygate 与 postgres 均为 healthy/running
docker ps --filter name=caddy           # caddy running，80/443 已映射
curl -s https://xinglyun.mooo.com/health
curl -s https://xinglyun.mooo.com/config.json
docker compose -p keygate logs -f keygate   # 出问题时看日志
```

## 改公告 / 云变量 / 最新版本

直接编辑服务器上的 `config/config.json`，保存即生效（Caddy 直接读盘，无缓存，
不用重启任何服务）。字段与 XXAuth 时期的 6 个云变量一一对应：

| 字段 | 现在的值 | 说明 |
|---|---|---|
| `login_mode` | `"free"` | 免费模式，App 不拦卡密 |
| `heartbeat_interval` | `30` | 秒；预留，第二步浮动许可心跳间隔 |
| `latest_version` | `"1.0.2"` | 高于 App 内 `VERSION` 时弹更新提示 |
| `announcements` | `[]` | 公告列表；有内容时 App 顶部弹横幅（取第一条） |
| `variables.ads_enabled` | `false` | 预留 |
| `variables.announcement_enabled` | `true` | 预留 |
| `variables.contact_info` | `""` | 联系方式（卡密页用，第二步） |
| `variables.donate_enabled` | `false` | `false` 时隐藏捐赠区 |
| `variables.donate_qrcode_wechat` | `""` | 微信收款码图片地址 |
| `variables.donate_qrcode_alipay` | `""` | 支付宝收款码图片地址 |

## 部署耗时估算（服务器买好、DNS 已提前指好时）

| 步骤 | 约需时间 |
|---|---|
| 装 Docker（全新 Ubuntu/Debian，apt update + 下载安装） | 2–4 分钟 |
| 拉镜像（keygate + postgres:18-alpine + caddy:2-alpine） | 1–3 分钟（看服务器带宽） |
| 首次启动 + Postgres 初始化 + Keygate 自动迁移 + 健康检查 | 约 1 分钟 |
| Caddy 启动 + Let's Encrypt 证书签发 | 约 10–30 秒 |
| **合计（DNS 已就绪）** | **约 5–10 分钟可上线** |

DNS 刚改时不算在内：A 记录生效通常几分钟到几小时（看 TTL 与各地缓存），
Caddy 会在 DNS 生效后自动拿到证书并上线，不用人工干预。
首次设置向导（建管理员账号）另需约 2 分钟。

## 鉴权说明（第一步）

- `GET /config.json`：完全公开，无密钥、无登录。内容本身就是要公开给所有 App
  读的（公告、开关、最新版本号），不含任何秘密。
- Keygate 自身的公开接口（`GET /api/v1/config`、`GET /api/v1/version`、
  `GET /license/pubkey`）同样无需密钥，但它们不提供公告/云变量/login_mode，
  所以第一步不用它们。
- 需要 `license_key` 的接口（`POST /api/v1/license/verify`、
  `/license/activate`、`/license/floating/*`、`/license/entitlements`）：
  App 端**不直调**，因为免费模式下每个用户没有自己的 key，而把一个共用 key
  打进 App 包等于把密钥公开。它们是第二步卡密/浮动许可的接口，
  到时由服务端流程发 key，App 只在用户输入卡密后才持有。
- 管理接口（`/admin/*`）一律要 `Authorization: Bearer kg_live_…`，
  只在服务器后台用，绝不进 App。

## Keygate 真实 API 清单（查自上游仓库 docs/openapi.yaml 与 docs/api-contract.md）

基地址：`{服务器}/api/v1`。响应统一信封
`{"success": true, "data": {...}}` / `{"success": false, "error": {"code": "…", "message": "…"}}`。

| 接口 | 方法与路径 | 参数 | 鉴权 | 第一步用否 |
|---|---|---|---|---|
| 公开站点配置 | `GET /api/v1/config` | 无 | 无 | 否（只有 site_name/base_url/attribution，无公告与变量） |
| 服务版本 | `GET /api/v1/version` | 无 | 无 | 否（返回 Keygate 自身构建信息，非 App 最新版） |
| 健康检查 | `GET /health`（根路径，不在 /api/v1 下） | 无 | 无 | 是（部署检查与 Caddy/Compose 健康检查） |
| 验签公钥 | `GET /api/v1/license/pubkey` | 无 | 无 | 否（离线 token 验签，第二步） |
| 激活许可 | `POST /api/v1/license/activate` | `{license_key, identifier, identifier_type?, label?}` | body 里的 `license_key` 即凭证 | 否（第二步） |
| 验证许可 | `POST /api/v1/license/verify` | `{license_key, identifier}` | body 里的 `license_key` | 否（第二步） |
| 浮动许可签出 | `POST /api/v1/license/floating/checkout` | `{license_key, identifier, label?}` | body 里的 `license_key` | 否（第二步） |
| 浮动许可心跳 | `POST /api/v1/license/floating/heartbeat` | `{license_key, identifier}` | body 里的 `license_key` | 否（第二步；对应 XXAuth `card/heartbeat`） |
| 浮动许可归还 | `POST /api/v1/license/floating/checkin` | `{license_key, identifier}` | body 里的 `license_key` | 否（第二步） |
| 权益查询 | `POST /api/v1/license/entitlements` | `{license_key, feature?}` | body 里的 `license_key` | 否 |
| 停用设备 | `POST /api/v1/license/deactivate` | `{license_key, identifier}` | body 里的 `license_key` | 否 |
| Tauri 更新清单 | `GET /api/v1/releases/{slug}/upgrade.json?platform=…&channel=…` | platform 仅限 darwin/windows/linux，**无 iOS** | 公开（产品未开 `feed_license_required` 时） | 否（无 iOS 平台值，App 版本检查仍走 /config.json 的 `latest_version`） |

注意：Keygate 没有等价于 XXAuth `/init` 的匿名初始化接口——没有一个接口能一次
返回 login_mode、公告、云变量与最新版本。这就是第一步用自家静态 `/config.json`
承接 `/init` 的原因；第二步的卡密验证再按上表接 `/license/*`。

## 第二步还剩什么

- 在 Keygate 后台建产品（建议 slug `changan-remote`）与免费计划，决定是否启用卡密；
- 卡密生成/验证流程：App 卡密页调 `POST /api/v1/license/activate` +
  `POST /api/v1/license/verify`（用户输入卡密后才持有 key，不打进包）；
- 如用浮动许可：`checkout` + 每 30 秒 `floating/heartbeat`，
  `404 SESSION_NOT_FOUND` 时重新 checkout；
- 版本检查改走 Keygate 发版的前提：Keygate 的 release feed 目前只有
  darwin/windows/linux 平台，没有 iOS——要么继续用 `/config.json` 的
  `latest_version`，要么等上游支持移动端；
- 管理后台深度使用（发卡、封禁、统计）与崩溃上报。
