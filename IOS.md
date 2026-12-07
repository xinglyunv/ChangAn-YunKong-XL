# 长安控车 iOS IPA 打包说明

## 现状

- H5 已用 Capacitor 9 包成 iOS App：App 名「长安控车」，包名 `com.changan.carcontrol`。
- 13 个车模 GLB（共 25MB）全部在 `public/models/`，打包进 App 本地；App 内优先读本地模型，本地加载失败才回落 pixeldrain 直链。
- 云验证走飞鸟/管理后台绝对地址（https://wws.yxmama.com、https://wwa.yxmama.com），长安接口走线上 Vercel 代理（`/api/changan`）；原生直连模块见 public/changan-direct.js。
- 卡密流程、捐赠、轨迹、轨迹分享、燃油车（无充电）全部保留，和 H5 同一份代码。

## 推到哪个仓库（等确认再推，不要擅自推）

把整个 `~/workspace/changan-app/` 推到一个 GitHub 仓库，`ios/` 目录要一起推（`ios/App/App/public/` 是同步生成的，已忽略）。
不要推 `node_modules/`、`.env`（已忽略）。

```bash
cd ~/workspace/changan-app
git init
git add -A
git commit -m "长安控车 iOS App：Capacitor 打包 + 云编译工作流"
git remote add origin https://github.com/xinglyunv/<仓库名>.git
git push -u origin main
```

## 云编译出 IPA

1. 打开仓库 → Actions → 「iOS IPA（未签名，自签安装）」→ Run workflow。
2. 跑完在该次运行页底部 Artifacts 下载 `changan-car-control-unsigned-ipa`，里面是 `changan-car-control-unsigned.ipa`（未签名）。

## 自签安装（不用开发者证书）

- **AltStore（推荐）**：电脑装 AltServer，手机装 AltStore，用自己的 Apple ID 登录后把 IPA 传进 AltStore 安装；7 天到期前 AltStore 自动续签（手机和电脑同一 Wi-Fi）。
- **Sideloadly**：电脑装 Sideloadly，手机连电脑，用 Apple ID 签名后装机；7 天到期重装一次。
- 免费 Apple ID 自签限制：7 天有效期、最多 3 个自签 App；不要用主力 Apple ID 的密码去不明网站，只在 AltStore / Sideloadly 本地填。
- 想给所有人用：把未签名 IPA 文件发给他们，每人用自己的 Apple ID 按上面方法自签安装。

## 本地改动点（备查）

- `public/viewer3d.js`：`modelUrlFor()`，原生环境读 `models/*.glb`，失败回落 pixeldrain；浏览器 H5 行为不变。
- `public/app.js`：`API_BASE` + `apiUrl()`，原生环境接口走 `https://changan-car-control-free.vercel.app`，浏览器 H5 走同源相对路径，行为不变。
- `capacitor.config.json`：appId `com.changan.carcontrol`，webDir `public`。
- `.gitignore`：加了 `ios/App/App/public/`（同步生成）、`build/`。
- Vercel 部署不受影响：`deploy.py` 只打包固定 8 个文件，模型不在部署包里（当前部署包 128,479 / 131,072 字节，仍在上限内）。
