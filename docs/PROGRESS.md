# 进度和待办

给接手的 agent 看：现在做到哪了、哪些验证过、下一步做什么。每完成一项就更新这份文件。

更新于 2026-11-05（第二次）。分支 `claude/stoic-poincare-00d4bf`。

## 1. 已完成

| 内容 | 位置 | 验证 |
|---|---|---|
| DESIGN.md §7：选定 B 片 + M2 跟手 | `docs/DESIGN.md` | — |
| 工程骨架（Expo SDK 58、RN 0.88、React 19.3、TS strict、Expo Router、ESLint、Jest） | 根目录 | tsc、lint、jest |
| 内嵌字体：霞鹜文楷 Screen、Source Serif 4、JetBrains Mono | `assets/fonts`、`app.config.ts` | prebuild 后确认注册 |
| 设计 token、主题、基础组件 | `src/ui/` | `tests/ui/` |
| 手势物理：松手判定、橡皮筋、视差、共享元素插值 | `src/ui/motion/` | `tests/ui/physics.test.ts` |
| 全部界面 S1–S8、交互 I1–I9（假数据） | `src/features/`、`app/` | Metro 能打包；**没上真机** |
| `platform.ts` 注入接口 | `src/core/platform.ts` | tsc |
| 播放逻辑：音质选择、队列、四种模式、失败策略 | `src/core/player/logic.ts` | `tests/core/player-logic.test.ts` |
| LX 备份导入解析（F7） | `src/core/import/lx.ts` | `tests/core/import-lx.test.ts` |
| 歌词解析：LRC、翻译对齐、逐字 | `src/core/lyric/parse.ts` | `tests/core/lyric.test.ts` |
| 数据层：SQLite 迁移、歌单、去重、最近播放、缓存 | `src/core/data/library.ts`、`src/data/driver.ts` | `tests/core/library.test.ts`（node:sqlite） |

界面现在由 `src/store/player.ts` 的模拟播放器和 `design/sample-data.json` 驱动。接入真实 SDK、音源和播放器以后，只替换 store 的实现。

**还没有播放器。** 原因见 §4 第 1 条。

## 2. 没有验证过的（都需要真机）

做这些工作的机器没连手机，也没装 Android SDK，所以下面这些都没跑过：

- `./gradlew assembleRelease`：没打过 APK。prebuild 是在临时目录里跑的，只检查了生成的配置。
- 字体样张（`/fonts`，从 playground 或 `radioport://fonts` 进入）：三款字体在手机上是否真的生效。
- 所有界面和手势：松手阈值、弹簧、共享元素展开、切歌视差、歌词滚动，都按 DESIGN.md §7.5 写的，没调过手感。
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

1. 字体样张每一行都是标注的字体：文楷的"雨落在霓虹的背面"、Source Serif 斜体的"Blade Runner 2049"、等宽的读数。如果显示成系统字体，先看 `android/app/src/main/res/font/` 和 `MainApplication.kt` 里有没有 `addCustomFont`。
2. 点"切换为浅色"，再截一张 `m0-fonts-light.png`。
3. 点"组件样张"进入 playground，深浅色各截一张，和示例对照颜色、发丝线、噪点。
4. `adb logcat -s ReactNativeJS:V AndroidRuntime:E` 里没有报错。

### 3.3 完成 M0 剩下的部分：播放

ROADMAP M0 还差这一项：播放一个固定的 mp3，验证锁屏继续播放、通知栏和锁屏控制、蓝牙耳机按键。

先试 react-native-track-player，不行就自己写 Media3 模块（TECH.md §2）。决定之前先看 §4 第 1 条。

## 4. 已知问题和待决定

1. **播放器打算自己写 Media3 模块。** react-native-track-player 最新稳定版 4.1.2 发布于 2025-08，之后只有 nightly。expo-audio（SDK 58）也看过：单个播放器不支持通知栏和蓝牙的上一首/下一首（`LockScreenPlayable.supportsNextTrack` 固定为 false），播放列表模式又要求预先给出所有链接，和"切到哪首才取链"的流程不合。所以按 TECH.md 的备选方案，在 `modules/` 下写 Media3 本地模块。
2. **npm 拦下了 `@parcel/watcher` 的安装脚本**（npm 11 的 install-scripts 机制）。它有预编译的二进制包，目前 tsc、lint、jest 和 Metro 打包都正常。如果 `expo start` 报文件监听的错误，运行 `npm install-scripts approve @parcel/watcher`。
3. **App 图标和启动图还是 Expo 模板自带的。** 可以等 M5 再换，比如用博客的光圈标志。
4. **主题设置没有持久化。** 深浅色和减少动效现在只存在内存里，F8 设置做到时接 MMKV。
5. **字体文件 26MB**，基本都是文楷。体积如果成问题，可以按 GB2312 加常用字做子集，但要先确认生僻字歌名会怎样回落。

## 5. 待办（按顺序一个一个做）

标了"真机"的需要手机，其他的在 Node 里就能做完和验证。

- [ ] M2 音源运行时 Node 部分：preload 原样复制、脚本信息解析、宿主协议、quickjs-emscripten 测试、真实脚本测试
- [ ] M1 曲库 SDK：TS 重写五个平台，`MusicProvider` 接口，差分测试，E2E 冒烟
- [ ] 换源匹配 `findMusic`、取链流程（PRD §5）
- [ ] `modules/lx-native`：QuickJS、加密、gzip（Kotlin，没法编译验证）
- [ ] `modules/` Media3 播放模块（Kotlin，没法编译验证）
- [ ] `src/platform/`：RN 版 platform
- [ ] 界面接真实数据，替换假数据 store
- [ ] 真机：M0–M4 的验收项，界面手感调整（见 §2、§3）

## 6. 约定

- token 的唯一来源是 `src/ui/tokens/`，DESIGN.md §7 是它的说明，改值时两边一起改。
- 动效参数里的速度单位是 px/ms，和示例一致；RNGH 给的是 px/s，用之前除以 1000。
- `src/core/` 的 import 限制由 ESLint 强制（`eslint.config.js`），违反会直接报错。
- 测试：`npm test` 只跑 Node 环境的测试，在 `tests/` 下。
