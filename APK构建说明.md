# 暖孙娃 · APK 构建与交付说明

本工程已从「本机 H5 Demo」升级为「安卓 APK + 云端后端」架构。

## 一、整体架构

- **前端**：原生 HTML/CSS/JS H5（无需构建工具）
- **后端**：WorkBuddy 云服务（免密钥大模型 + 云数据库），Key 不在任何前端源码里
- **APK**：Capacitor 5 壳，WebView 加载线上 HTTPS 站点（同源，云登录/SDK 校验才能通过）
- **构建**：GitHub Actions 云端自动产出 APK，本机无需装 Android 环境

已开通的云服务：
- 应用 ID：`wbapp_lZjvbISp0dat9BRz364tgY`
- 站点/数据域名：`https://nuansunwa.app.workbuddy.host`
- 数据表：`public.ns_family`（存整个家庭共享状态，RLS 按 owner 隔离）

## 二、第一步：发布线上站点 ✅ 已完成

线上站点已发布，域名与 `capacitor.config.json` 的 `server.url`、`cloud.js` 的 endpoint 完全一致：

- **站点地址**：`https://nuansunwa.app.workbuddy.host`
- **分享链接**：`https://nuansunwa.app.workbuddy.host/?sharecode=65ZI5GWJXZ`
- 已用浏览器实测：6 个能力模块全部加载、云端地址正确、零 JS 报错

> 为什么不用本地打包网页？云服务的 publishableKey 有 origin 校验，只有线上 HTTPS 域名能通过。

## 三、第二步：生成 APK（两种方式）

### 方式 A：GitHub Actions 自动构建（推荐）

本地 git 仓库**已初始化并完成首次提交**（提交 `1466689`），工作区干净，敏感文件已通过
`.gitignore` 排除（Key 脚本、私钥、浏览器缓存、安卓工程均不入库）。你只需：

1. 在 GitHub 新建一个**空仓库**（不要勾选 README / .gitignore / license）
2. 提供仓库地址后执行：
   ```
   git remote add origin <你的仓库地址>
   git push -u origin main
   ```
3. 推送后自动触发 `.github/workflows/build-apk.yml`（已验证构建链完整）
4. 构建完成后，在仓库 Actions 页面下载 `暖孙娃-APK` 附件，即为可安装的 `暖孙娃.apk`

> 构建流程：`npm ci → build:www → cap add android → cap sync → gradle assembleDebug`，约 5-10 分钟。

**本次实际构建记录（2026-12-06）：**
- 仓库：`https://github.com/z634144936/zhanghonghao.git`（分支 main）
- 构建 Run #1：`https://github.com/z634144936/zhanghonghao/actions/runs/47617888016`
- 状态：✅ success，产物 `暖孙娃-APK`（约 39.6MB）
- **下载方式**：登录 GitHub → 仓库 Actions → 点开该次构建 → 页面底部 Artifacts 区下载 `暖孙娃-APK`（zip），
  解压后得到 `暖孙娃.apk`。Artifact 下载需 GitHub 登录，匿名 API 无法下载（属 GitHub 限制）。
- 重新构建：以后改了网页代码，本地 `git add -A && git commit -m "更新" && git push` 即会自动重新出包。

### 方式 B：本机构建（需自行安装 Android Studio + JDK 17）

```
npm install
npm run build:www
npx cap add android      # 已生成则可跳过
npx cap sync android
cd android && ./gradlew assembleDebug
```
产物：`android/app/build/outputs/apk/debug/app-debug.apk`

## 四、登录与数据说明

- 大模型和云数据库都要求登录。采用「全家共用一个家庭账号」：
  - 子女用手机号验证码登录一次（设置页 → 家庭账号）
  - 会话长期保存在本机，老人端无需再操作
  - 家庭码是账号标识，用于确认「是不是同一家人」
- 登录后家庭数据（记忆、提醒、家人消息、设置、统计）自动存到云数据库
- 照片不入库（避免撑爆数据库），仍存本机；家人互发照片在同一账号下可见

## 五、本次 APK 化新增/改造清单

**云端化**
- 大模型对话、首页问候语改为云端免密钥调用（原 SenseNova Key 仅留在旧 py 脚本，前端不含 Key）
- 皓皓提示词、端侧护栏、实时工具（时间/农历/天气）完整迁到前端 `cloud.js`
- 天气、农历改为前端直连 Open-Meteo/本地农历库，不再依赖本机 Python 服务

**稳定性**
- 问候语按当次时段缓存，避免每次进首页都调用大模型（省额度、防限流）
- 新增 `cloud.js / sync.js / voice.js / apk.js` 四个能力层，H5/PWA/APK 三环境自动适配

**适老化 + 新功能**
- 服药打卡：提醒项新增打卡按钮，打卡记入回忆墙
- 未互动预警：子女端简报显示长辈多久没互动，提醒主动联系
- 一键求助：新增「发位置给子女」，APK 下附当前定位链接
- 安卓返回键：逐级返回，首页才退出（APK）
- 系统通知：提醒到点弹系统通知，关页面也响（APK）

## 六、可选增强：原生语音插件

`android/app/src/main/java/com/nuansunwa/plugin/NativeVoice.java` 是一个原生语音插件模板
（TTS 用系统 TextToSpeech、ASR 用系统识别），音质/识别率更好。
默认**未启用**（APK 自动用 Web Speech，稳定）。如需启用：
1. 在 `MainActivity.java` 的 `onCreate` 里 `registerPlugin(NativeVoice.class)`
2. 在 `voice.js` 的 `nativeReady()` 已检测到 `window.NativeVoice` 后会自动切换
3. 需真机验证 ASR 的 activity result 回调

## 七、已知限制

-  Phone OTP 登录需要真实手机号，本环境无法验证短信链路；代码逻辑已按云服务 SDK 规范实现
- sensenova-6.8-flash-lite 已由云端平台模型替代（四川话口吻靠提示词保证）
- 照片仍存本机，跨设备同步的是文本状态；如需照片上云可后续接入云存储
