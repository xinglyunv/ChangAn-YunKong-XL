# 长安远程 1.0.8 三端打包 — 总协调进度

任务：用户 2026-12-08 13:52 CST “打包吧”，把 1.0.8 H5 打成 iOS/Android/HarmonyOS 三包推下载页。
源码 HEAD d68258f = 远端 HEAD，已确认与线上 H5 一致。Android 已是 9/1.0.8，iOS 已是 1.0.8/build 9，Harmony 需改 1000007/1.0.7 → 1000008/1.0.8。

## HarmonyOS — 已完成（2026-12-08 13:55 CST）
- 文件：~/workspace/harmony-build/changan-1.0.8.hap
- 字节数：27,222,342
- SHA-256：194a891ca9344c6e224348f097c61e92393b4a52b7221938ce6694f76ce78a5e
- 版本：bundleName com.changan.carcontrol，versionCode 1000008，versionName 1.0.8（包内 pack.info 实测）
- 包内：13 个车模齐全（含 C236.glb 3,180,748 字节），viewer3d.js 23,129 字节与本地一致，index.html 本地引用 viewer3d.js（0 处 wwd 外链）
- 签名：debug 签（SDK 内置开发证书）；正式签待用户办华为开发者账号
- 状态：未上传服务器，等总协调统一处理

## iOS — 已完成（2026-12-08 13:57 CST）
- 文件：~/workspace/ipa/changan-car-control-unsigned.ipa
- 字节数：20,005,168
- SHA-256：65b95336a6928376efb554b944fb7acd4a7965867fd0c47c27dc24dc665a44d0
- 版本：CFBundleShortVersionString 1.0.8，CFBundleVersion 9，Bundle ID com.changan.carcontrol（Info.plist 实测）
- 包内：13 个车模齐全（含 C236.glb 3,180,748 字节），viewer3d.js 23,129 字节与本地一致，index.html 本地引用 viewer3d.js（0 处 wwd 引用）
- 签名：unsigned（无 _CodeSignature、无 embedded.mobileprovision）
- 构建：workflow run 47997853393，head d68258f，success；旧 IPA 已移至 /tmp/ipa-old-backup/
- 状态：未上传服务器，等总协调统一处理

## Android — 已完成并已上架（2026-12-08 13:58 CST）
- 文件：服务器 /opt/changan-download/files/changan-1.0.8.apk
- 字节数：20,633,032
- SHA-256：8eb8cf28da35b236e7fe2b02a60b467d1c3fb9e64cd5f0e6ec2f9d191f6470b9
- 版本：versionCode 9、versionName 1.0.8、包名 com.changan.carcontrol（AndroidManifest 实测）
- 包内：13 个车模齐全（含 C236.glb 3,180,748 字节），viewer3d.js 23,129 字节与本地一致，index.html 本地引用（0 处 wwd 外链）
- 签名：复用服务器 keystore（未新建），证书 SHA-256 指纹 ab76272bfe2e9f4be69f98a40053f5ec4676d2844ca347805804876058597353，总协调独立复核与 1.0.7 一致；v2+v3 通过
- 构建：GitHub Actions android.yml run 47997851183，head d68258f

## 总协调最终验证 — 全部通过（2026-12-08 约 14:00 CST）
- 服务器三文件就位，大小与 SHA-256 与三端回报一致；旧 1.0.6/1.0.7 文件未动
- /api/files：iOS/Android/Harmony 均为 1.0.8 available:true；企业签 available:false、certExists:false
- 下载页：版本号从 /api/files 动态渲染（' · v' + version），首屏推荐位即 1.0.8

## 待总协调做
- 收到三端后：上传 hap + ipa 到 /opt/changan-download/files/（Android 代理自己传）
- 核对 /api/files 三端 1.0.8 available:true，企业签 available:false
- 核对下载页首屏推荐位为 1.0.8
- 汇总回报给主代理
