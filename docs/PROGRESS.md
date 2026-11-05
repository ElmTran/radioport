# 进度和待办

给接手的 agent 看：现在做到哪了、哪些验证过、下一步做什么。每完成一项就更新这份文件。

更新于 2026-11-05（第三次）。分支 `claude/stoic-poincare-00d4bf`。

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
| MusicInfo 类型（lx 新版形状）、新旧格式转换 | `src/core/types/music.ts`、`src/core/music/convert.ts` | 对照 lx 的 golden fixture |
| 音源脚本信息解析 | `src/core/source/script-info.ts` | 对照 lx 的 golden fixture |
| 沙箱原生函数、Node 版 platform | `src/core/source/native-utils.ts`、`tests/support/node-platform.ts` | 对照 openssl 算的 fixture（`tests/fixtures/crypto.json`） |
| preload 原样复制 | `modules/lx-native/android/src/main/assets/script/user-api-preload.js` | sha256 和 lx 一致 |
| 音源宿主：协议、代发 HTTP、20 秒超时、销毁 | `src/core/source/host.ts`、`sandbox.ts`、`script-request.ts` | `tests/source/protocol.test.ts`（真实 preload + QuickJS） |
| 真实音源脚本测试 | `tests/source/real-scripts.test.ts` | 见下 |

**真实音源实测**（2026-11-05，用户提供的"全豆要聚合音源 v9.3"，放在 `.local/sources/qdy-latest.js`，不进 git）：初始化成功，支持 kw/kg/tx/wy/mg 的 128k/320k/flac；`RADIOPORT_E2E=1` 时五个平台 320k 全部取链成功，每个 0.6–2 秒。也就是说音源兼容这条链路在 Node 里已经通了。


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

## 5. 待办

标了"真机"的需要手机，其他的在 Node 里就能做完和验证。

- [x] M2 音源运行时 Node 部分
- [ ] **M1 曲库 SDK（下一个）**：TS 重写五个平台，见下面的做法
- [ ] 换源匹配 `findMusic`、取链流程（PRD §5），串起 SDK + 音源宿主 + 播放逻辑
- [ ] `modules/lx-native`：QuickJS 沙箱实现 `SourceSandbox`、加密、gzip（Kotlin，没法编译验证；加密要对照 `tests/fixtures/crypto.json`）
- [ ] `modules/` Media3 播放模块（Kotlin，没法编译验证）
- [ ] `src/platform/`：RN 版 platform
- [ ] 界面接真实数据，替换假数据 store（`src/store/player.ts`、`src/store/sample.ts`）
- [ ] 真机：M0–M4 的验收项，界面手感调整（见 §2、§3）

**可以并行的划分**（每个 agent 各开 worktree，互不碰对方目录）：
- A：`src/core/sdk/kw`、`kg`
- B：`src/core/sdk/tx`、`wy`、`mg`
- C：`modules/lx-native` + Media3 模块（Kotlin）
- 主会话：先写好 `src/core/sdk/types.ts`、`http.ts`、`util.ts`、`registry.ts` 这几个公共文件再派出 A、B；之后做 `findMusic`、取链流程和界面接线。
- 内存：每个 worktree 要 `npm ci`（约 1.8GB 磁盘），同时跑多个 jest/tsc 会吃内存；WSL 已设 `autoMemoryReclaim=gradual`。

### M1 曲库 SDK 的做法（已定，还没开始写代码）

- 每个平台一个目录 `src/core/sdk/<平台>/`，TS strict，实现统一的 `MusicProvider` 接口：`search(keyword, page, limit)`、`getLyric(musicInfo)`、`getPic(musicInfo)`、`leaderboard.{getBoards, getList(boardId, page)}`、`songlist.{getTags, getList(sortId, tagId, page), getDetail(id, page)}`、`hotSearch()`、`tipSearch(keyword)`，可选 `parseSonglistLink`。registry 按 source 取。
- 输出：各平台先拼出 lx 旧格式（和 lx 的 handleResult 一样的字段），再走 `toNewMusicInfo` 转成新格式。这样 id 规则和 meta 字段自动和 lx 一致（kg 的 id 是 `songmid_hash`）。
- 网络只走 `getPlatform().http`，在 `src/core/sdk/http.ts` 写薄封装（json/text/binary、form、超时、统一错误）。不需要 lx 的 request.js 和 bHh 头。
- 工具：`decodeName`（lx 用 `he` 解 HTML 实体，这里自写一个小的：命名实体 amp/lt/gt/quot/apos/nbsp + 数字实体）、`formatPlayTime`（0 秒时返回 `--/--`）、`sizeFormate`、`formatPlayCount`（亿/万）。实现见 lx `src/utils/common.ts`、`index.ts`。
- 加解密、签名：用 `platform.crypto`、`platform.zip`；每个都要有差分测试。生成 fixture 的做法参考 `tests/fixtures/gen-convert.mjs`：从 lx 源码截出纯函数，用 Node 的 TS 类型剥离直接跑；依赖 RN 的部分（`aesEncryptSync` 等）在生成脚本里用 Node crypto 替身。
- 逐字歌词统一转成 lxlyric（`[mm:ss.mmm]<开始,时长>字`，见 `src/core/lyric/parse.ts`）。kw 的歌词：`mlyric.kuwo.cn/mobi.s?...lrcx=1`，binary 返回，`tp=content` 头之后 inflate，lrcx 时再 base64 + 与 `yeelion` 异或；逐字时间要按 `[kuwo:八进制]` 标签里的 offset 换算（lx `kw/util.js` 的 lrcTools）。
- 优先级：五个平台的 search、lyric、leaderboard 先做通，然后 songlist、hotSearch/tipSearch、pic。不做：评论、bd/xm、api-source。
- 测试：单测默认跑；`tests/e2e/sdk.test.ts` 在 `RADIOPORT_E2E=1` 时跑五个平台的搜索、歌单、榜单、歌词、热搜，记录每一项结果。真实歌曲 id 可参考 `tests/source/sample-music.ts`。

## 6. 约定

- token 的唯一来源是 `src/ui/tokens/`，DESIGN.md §7 是它的说明，改值时两边一起改。
- 动效参数里的速度单位是 px/ms，和示例一致；RNGH 给的是 px/s，用之前除以 1000。
- `src/core/` 的 import 限制由 ESLint 强制（`eslint.config.js`），违反会直接报错。
- 测试：`npm test` 只跑 Node 环境的测试，在 `tests/` 下；`npm run typecheck` 同时检查 App 和 tests（tests 有自己的 tsconfig，带 Node 类型）。
- golden fixture：`tests/fixtures/gen-*.mjs` 生成，结果进 git，不要手改 json。
- Jest 里加载 QuickJS 要用 `tests/support/quickjs-sandbox.ts` 里的 require 方式（quickjs-emscripten 默认的动态 import 在 Jest 里不能用）。
- 方针（2026-11-05 用户决定）：只有 preload 原样复制，其余都用 TS 重写，lx 只作参考。
