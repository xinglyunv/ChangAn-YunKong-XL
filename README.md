# 免费版长安车控（功能版）

同样功能、完全免费、谁都能自己装。手机直连长安官方云（登录/车况/控车/位置/行程），不经过任何第三方服务器存数据；云验证（公告/版本/广告开关）走 XXAuth。

## 架构

```
浏览器 ──同源──> Vercel 静态前端 (public/)
        └─同源──> /api/changan (Serverless) ──> 长安官方云
                    incallapi.changan.com.cn / m.iov.changan.com.cn / open.iov.changan.com.cn
        └─同源──> /api/verify  (Serverless) ──> 验证平台
```

- 前端不直连长安，避免跨域；请求头、client_id 由服务端补齐。
- 服务端不存用户数据、不存 token：token 由前端随每次请求带来，只在内存里转发。
- 控车要车辆 PIN 码（车主自己在长安官方 App 里设的），PIN 只存浏览器 sessionStorage，服务端只在内存里用一次（RSA 加密后即丢弃）。

## 接口（拆包来源：岁岁长安 v7.8.1，com.icar.core）

| 功能 | 长安接口 |
|---|---|
| 发短信验证码 | POST /api/sms/sendAuthcode（body: phone=） |
| 登录 | POST /app2/api/oauth2login/token/stageOne（body: mobile=&vercode=） |
| 刷新 token | POST m.iov /cac/api/v1/oauth2/refresh_token |
| 车辆列表 | GET /app2/api/user/cars?type=0&token= |
| 车况 | POST /app2/api/car/data?carId=&keys=*&isNev=0&token= |
| 位置 | POST /appserver/api/cardata/getCarLocation?carId=&mapType=AMap&token= |
| 行程 | GET /app2/api/driving?carId=&startDate=&endDate=&token= |
| 轨迹 | POST /appserver/api/cardata/historyTrackFromDayTableByDate?carId=&startDate=&endDate=&token= |
| 操作记录 | GET /appserver/api/car/getControlActionHistory?carId=&pageSize=&page=&token= |
| 控车 | security key → PIN 验证码 → RSA-OAEP 加密 → POST /app2/api/v3/control/execute → 轮询 /api/car/getControlInfo |
| 空调开关 | 开放网关 POST /openc-apigw/vrtm-agent/api/v2/open/car-control/（openAir/closeAir） |

控车指令：LockDoor / UnLockDoor / OpenWindow / CloseWindow / WindowSlit / SkyWindowLiftUp / OpenDormer / CloseDormer / RemoteSearchCar / OpenEngine / CloseEngine / FlashLight。

## 本地运行

```bash
# 1. 装 Vercel CLI（只需一次）
npm i -g vercel
# 2. 配环境变量
cp .env.example .env   # 填入 XXAUTH_APP_ID（XXAuth 后台软件「长安控车」的 app_id）
# 3. 本地开发（前端 + serverless 一起跑）
vercel dev
# 打开 http://localhost:3000
```

## 部署到 Vercel（免费版）

需要一个 Vercel 账号（免费）。步骤：

1. 注册/登录 Vercel：https://vercel.com/signup（可用 GitHub 账号直接登录，不用绑卡）。
2. 在本项目目录执行：`vercel`（按提示登录并关联项目），或在 Vercel 网页点 New Project → 导入本仓库。
3. 在 Vercel 项目设置 → Environment Variables 里加：`XXAUTH_APP_ID` = XXAuth 后台软件「长安控车」的 app_id。
4. 部署：`vercel --prod`（或网页点 Deploy）。
5. 得到地址：`https://<项目名>.vercel.app`。

备选（同样免费）：Netlify（`netlify deploy`，serverless 函数放 `netlify/functions/`，需少量改路径）、Cloudflare Pages + Workers（需把 api 改成 Worker 格式）。

## 实测记录

- 2026-12-07 本地代理实测通过：XXAuth /init 返回 login_mode=free；长安发短信接口通（无效号返回业务成功，格式被接受）；登录接口通（错误验证码返回「验证码错误，请重试」40304）；车况/车辆列表接口通（假 token 返回 code 2 token 已过期）。
- 控车 RSA 加密执行、开放网关空调开关尚未用真实车辆验证，需车主用自己的长安账号+车辆+PIN 实测。

## 风险与边界

- 这是第三方客户端，长安官方随时可能改接口、封 client_id、加风控——接口失效就修，不能保证永久可用。
- 只做车主本人的车，不做代控、批量、绕过 PIN 的功能。
- 不要内置任何收费点、广告、捐赠弹窗。
