# 进度和待办

给接手的 agent 看：现在做到哪了、哪些验证过、下一步做什么。每完成一项就更新这份文件。

更新于 2026-11-05。分支 `claude/stoic-poincare-00d4bf`。

## 1. 已完成

| 内容 | 提交 | 验证 |
|---|---|---|
| DESIGN.md §7：选定 B 片 + M2 跟手，写入 token 和动效参数 | `docs(design): record B 片 …` | — |
| Expo SDK 58 工程骨架（RN 0.88、React 19.3、TS strict、Expo Router、ESLint、Jest） | `feat(app): scaffold …` | tsc、lint、jest 通过 |
| 内嵌字体：霞鹜文楷 Screen、Source Serif 4（正体 + 斜体）、JetBrains Mono | `feat(app): embed …` | prebuild 后确认三款字体按 family 名注册 |
| `src/ui/tokens`：颜色、字体字号、版式、动效 | `feat(ui): add design tokens …` | `tests/ui/tokens.test.ts` |
| 主题（深浅色、减少动效）、基础组件、字体样张页、playground | `feat(ui): add theme …` | Metro 能打出 Android 包；**没有上真机** |

TECH.md §2 的依赖已经装好：Reanimated 4.7 + worklets、Gesture Handler 3.3、Skia 2.14、FlashList 2.3、expo-image、expo-sqlite、MMKV 4（Nitro）、Zustand、react-native-svg。

**还没装 react-native-track-player。** 原因见 §4。

## 2. 没有验证过的（都需要真机）

做这些工作的机器没连手机，也没装 Android SDK，所以下面这些都没跑过：

- `./gradlew assembleRelease`：没打过 APK。prebuild 是在临时目录里跑的，只检查了生成的配置。
- 首页字体样张：三款字体在手机上是否真的生效。
- Grain 噪点层：Skia `FractalNoise` 的频率（0.9）是照着示例的 SVG 噪点估的，颗粒粗细需要截图对照 `design/demos/b-physical.html`，不对就调。
- Pressable 按压反馈的手感。
- 深浅色切换后的状态栏颜色。

## 3. 接手后先做这些

### 3.1 准备环境（一次性）

- JDK 17。Gradle 是 9.4.1，如果报 JDK 版本问题，换 JDK 21。
- Android SDK，设好 `ANDROID_HOME`，然后装：
  ```bash
  sdkmanager "platform-tools" "platforms;android-37" "build-tools;37.0.0" "ndk;27.1.12297006"
  ```
  版本来自 `node_modules/react-native/gradle/libs.versions.toml`，升级 RN 后以那里为准。
- 连手机：见 TECH.md §6。

### 3.2 第一次打包，并完成 M0 的界面验收

```bash
npm ci
npx expo prebuild -p android --clean
cd android && ./gradlew assembleRelease
adb install -r android/app/build/outputs/apk/release/app-release.apk
adb exec-out screencap -p > .local/shots/m0-fonts-dark.png
```

要检查的：

1. 首页每一行都是标注的字体：文楷的"雨落在霓虹的背面"、Source Serif 斜体的"Blade Runner 2049"、等宽的读数。如果显示成系统字体，先看 `android/app/src/main/res/font/` 和 `MainApplication.kt` 里有没有 `addCustomFont`。
2. 点"切换为浅色"，再截一张 `m0-fonts-light.png`。
3. 点"组件样张"进入 playground，深浅色各截一张，和示例对照颜色、发丝线、噪点。
4. `adb logcat -s ReactNativeJS:V AndroidRuntime:E` 里没有报错。

### 3.3 完成 M0 剩下的部分：播放

ROADMAP M0 还差这一项：播放一个固定的 mp3，验证锁屏继续播放、通知栏和锁屏控制、蓝牙耳机按键。

先试 react-native-track-player，不行就自己写 Media3 模块（TECH.md §2）。决定之前先看 §4 第 1 条。

## 4. 已知问题和待决定

1. **track-player 可能不兼容。** 最新稳定版 4.1.2 发布于 2025-08，之后只有 5.0 的 nightly 版本，已经一年多没有正式发布。它能不能在 RN 0.88 新架构上正常后台播放，要在真机上验证。如果有问题，直接按 TECH.md 的备选方案，在 `modules/` 下用 Media3 写一个本地模块。
2. **npm 拦下了 `@parcel/watcher` 的安装脚本**（npm 11 的 install-scripts 机制）。它有预编译的二进制包，目前 tsc、lint、jest 和 Metro 打包都正常。如果 `expo start` 报文件监听的错误，运行 `npm install-scripts approve @parcel/watcher`。
3. **App 图标和启动图还是 Expo 模板自带的。** 可以等 M5 再换，比如用博客的光圈标志。
4. **主题设置没有持久化。** 深浅色和减少动效现在只存在内存里，F8 设置做到时接 MMKV。
5. **字体文件 26MB**，基本都是文楷。体积如果成问题，可以按 GB2312 加常用字做子集，但要先确认生僻字歌名会怎样回落。

## 5. 待办（按 ROADMAP 顺序）

标了"真机"的需要手机，其他的在 Node 里就能做完和验证。

**M0 工程骨架**
- [x] 工程初始化、依赖、目录结构
- [x] 内嵌字体
- [ ] 真机：字体截图（§3.2）
- [ ] 真机：播放固定 mp3，锁屏、通知栏、蓝牙按键（§3.3）

**M1 曲库 SDK**
- [ ] `src/core/platform.ts`：定义 http、crypto（AES、RSA、MD5、base64）、gzip（inflate、deflateRaw）、storage、timer 接口
- [ ] 按 TECH.md §4 从 lx 复制 `musicSdk` 到 `src/core/sdk/`。要换成注入的地方：`@/utils/nativeModules/crypto`、`react-native-quick-md5`（`utils.js`）、`react-native-quick-base64`（`wy/utils/crypto.js`）、`react-native-background-timer`（`request.js`）、`@/store/setting/state` 和 `global.lx`（`api-source.js`、`utils.js`）。`pako` 和 `buffer` 是纯 JS，可以直接依赖
- [ ] Node 版 platform，以及五个平台的冒烟测试（`RADIOPORT_E2E=1`）
- [ ] RN 版 platform（`src/platform/`）
- [ ] 真机：搜歌、显示歌词

**M2 音源运行时**
- [ ] Node：用 `quickjs-emscripten` 跑 `user-api-preload.js` 和 `.local/sources/*.js` 里的真实脚本
- [ ] `src/core/source/`：脚本信息解析、请求分发、20 秒超时
- [ ] `modules/lx-native`：QuickJS、AES/RSA/MD5、gzip（Kotlin，需要能打包才能验证）
- [ ] 真机：取链并播放

**M3 播放核心**、**M4 数据层**：core 部分（音质选择、队列、播放模式、换源、`.lxmc` 解析、SQLite 迁移）都可以先写单测；真机验收项见 ROADMAP。

**M5 设计系统**
- [x] tokens
- [x] 静态组件：Text、Kicker、Hairline、Grain、Icon、Pressable
- [x] playground 页面（`/playground`，首页有入口）
- [ ] 底部面板、光圈加载、正在播放竖条
- [ ] 动效原语：跟手弹簧（速度接力）、共享元素展开、切歌视差、Ken Burns、列表视差、首屏编排。参数都在 `src/ui/tokens/motion.ts`。**这些要边写边在真机上试手感**，不要盲写完再调
- [ ] 真机：playground 截图和录屏，与 `b-physical.html` 对照

## 6. 约定

- token 的唯一来源是 `src/ui/tokens/`，DESIGN.md §7 是它的说明，改值时两边一起改。
- 动效参数里的速度单位是 px/ms，和示例一致；RNGH 给的是 px/s，用之前除以 1000。
- `src/core/` 的 import 限制由 ESLint 强制（`eslint.config.js`），违反会直接报错。
- 测试：`npm test` 只跑 Node 环境的测试，在 `tests/` 下。
