# 进度和待办

给接手的 agent 看：现在做到哪了、哪些验证过、下一步做什么。每完成一项就更新这份文件。

更新于 2026-11-06（第六次）。分支 `claude/pull-latest-changes-ba5ab1`。

**先看 §0**：这一次接上了真机，主线（导入音源 → 搜歌 → 取链 → Media3 出声）已经在手机上跑通，§0 是当天停下时的状态和明天的待办。

## 0. 当前状态（2026-11-06 停在这里）

### 0.1 开发环境（已就绪，全在 WSL 里）

- JDK 17（apt）、Android SDK 在 `~/Android/Sdk`（platform 37.0、build-tools 37.0.0、NDK 27.1.12297006），`ANDROID_HOME`、PATH 写在 `~/.bashrc`。Gradle 代理在 `~/.gradle/gradle.properties`（127.0.0.1:7890）。
- 手机：Redmi Note 12 Turbo（Android 15，HyperOS 3.0），**无线 adb `192.168.1.2:5555`**。手机重启后 tcpip 模式会丢，要让用户在"无线调试"里重新配对。
- 先起 adb server 再用：`(nohup ~/Android/Sdk/platform-tools/adb server nodaemon >/dev/null 2>&1 &)`，否则 adb 自启的守护进程会卡住命令。
- `.local/bin/dev.sh`（不进 git）：`tap/swipe/text/key/shot/ui` 每次都先确认 Radioport 在前台，不在就不动手（手机是用户自己在用的）。`install`、`start`、`stop`、`url <deep link>`、`log`、`clearlog`。
- 打包：`CI=1 npx expo prebuild -p android --clean`，然后 `cd android && ./gradlew assembleRelease -PreactNativeArchitectures=arm64-v8a`（只编 arm64，增量 30 秒到 3 分钟）。`adb install` 时小米会弹"继续安装"，要用户点。
- Gradle 偶尔 TLS 握手失败（`Remote host terminated the handshake`）：`./gradlew --stop` 再来。
- 音源脚本在 `.local/sources/qdy-latest.js`（全豆要 v9.3）。

### 0.2 真机上已经验证的

- 加密自检 23/23；曲库 SDK 搜索、热搜、榜单、歌单广场都有数据。
- 音源：音源页"从链接导入"→ 初始化成功（18ms），五个平台 128k/320k/flac。开发页"音源自检"：kw、kg、tx、wy 取链成功，mg 在手机上 SSL 握手失败（Node 里正常，是那个接口和手机网络的问题，见 0.3）。
- Media3（`radioport://dev-player`）：固定 mp3 出声；前台服务 `PlaybackService` 在；媒体会话 PLAYING，上一首/下一首/拖动/播放暂停四个动作都开放；`cmd media_session dispatch next` 能切歌（JS 收到 remote 事件）。
- **主线**：首页"最近播放"点歌 → 走音源取链 → Media3 出声，媒体会话元数据正确，进度在走，播完自动下一首。
- 真机上修掉的问题：release 禁止明文 HTTP（kw 搜索失败）、`Pressable` 样式放错层（热搜只剩编号）、榜单卡片百分比宽度算不出来、`springTo` 回调不是 worklet（打开面板闪退）、worklet 默认参数引用外部变量（点 mini 条闪退）。

### 0.3 明天先做（按优先级）

1. **歌词页上滑打不开**：播放页里上滑（从封面区、慢滑、motionevent 都试过）`lyricsOpen` 不动；左右滑切歌也没反应，但点按钮、拖进度条都正常。先查 `Player.tsx` 的 `playerPan`：`onUpdate` 里 `playerOpen.value < 0.98 && drag.value === 'none'` 时直接 return，怀疑 `playerOpen` 停在 0.98 以下（弹簧收尾阈值），或者外层 `pointerEvents` 动画样式挡住了手势。可以在 onUpdate 里打日志看 `playerOpen.value`。
2. **一首播完后停在暂停**：凌晨这次 4:06/4:07 停住，状态是 PAUSED，没切下一首。原生 `PlayerHost.kt:199` 有 `STATE_ENDED -> player.seekToDefaultPosition()`，和 `ended` 事件、JS 的 `advance(1, true)` 的先后要查；也可能是 `loaded.id` 对不上被丢掉了（`player.ts` 的 `onEngineEvent`）。
3. **锁屏后台播放**：还没真正测过（充电时常亮挡住了熄屏）。要拔线、手动锁屏，听 5 首以上，看自动切歌是否在后台正常（取链 → load 全在后台），参见 rp-playerjs 报告里的风险：Media3 在 ended 状态会掉前台服务。
4. **新改的封面没上真机看过**：`src/store/covers.ts`（列表行逐个补封面）、`src/store/board-covers.ts`（榜单用榜首歌的封面）、我喜欢等空歌单借最近播放的封面。用户觉得"一个大字"的兜底很丑，这一版去掉了大字。
5. **mini 条透明度**：底下的列表文字透得太多。DESIGN 要求 `surface` 80% + 小面积模糊，现在只有 80% 底色没有模糊；可以用 Skia `BackdropBlur`，或者把 `floating` 调到更不透明。
6. **默认音源平台**：用户说网易云质量最好，搜索页默认已改成 wy（发现页本来就是）。
7. 设置页、音源切换和删除、会话恢复（杀掉重开）、深浅色截图都还没在真机上过。
8. mg 取链失败：手机上 `music.haitangw.cc` SSL 握手被关，可能是手机走的网络/代理不同；不是我们的代码问题，必要时让音源换源兜底。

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
| 曲库 SDK 公共层：`MusicProvider` 接口、网络封装、工具函数 | `src/core/sdk/{types,http,util,registry}.ts` | `tests/sdk/util.test.ts`（工具函数对照 lx 算的值） |
| **曲库 SDK 五个平台**（kw/kg/tx/wy/mg）：搜索、歌词（逐字、翻译、罗马音）、封面、榜单、歌单（标签、列表、详情、链接解析）、热搜、联想 | `src/core/sdk/<平台>/` | 回放差分 `tests/sdk/replay.test.ts`（175 个场景，见 §5.1）；联网冒烟 20/20 |
| 换源匹配 `findMusic` | `src/core/sdk/find-music.ts` | `tests/sdk/find-music.test.ts`（164 个场景，对照 lx 的 findMusic） |
| 取链、歌词、封面和换源（PRD §5） | `src/core/music/online.ts` | `tests/core/online.test.ts`；联网 `tests/e2e/online.test.ts` |
| lx-native 的加密、压缩（Kotlin） | `modules/lx-native/` | **没编译过**；Expo autolinking 能找到这个模块 |
| RN 版 platform | `src/platform/index.ts` | tsc、Metro 打包；**没上真机** |
| 开发页：加密自检、切平台搜歌、看歌词（M1 真机验收用） | `app/dev-sdk.tsx`（`radioport://dev-sdk`） | Metro 打包；**没上真机** |
| 界面接真实数据：搜索、发现、歌单和榜单详情、我的音乐、歌曲操作、播放页、歌词 | `src/features/`、`src/store/` | tsc、lint、Metro 打包；分页规则 `tests/ui/paging.test.ts`；**没上真机** |

**真实音源实测**（2026-11-05，用户提供的"全豆要聚合音源 v9.3"，放在 `.local/sources/qdy-latest.js`，不进 git）：初始化成功，支持 kw/kg/tx/wy/mg 的 128k/320k/flac；`RADIOPORT_E2E=1` 时五个平台 320k 全部取链成功，每个 0.6–2 秒。也就是说音源兼容这条链路在 Node 里已经通了。

**取链全流程实测**（`RADIOPORT_E2E=1 npx jest tests/e2e/online.test.ts --forceExit`）：五个平台都是"曲库 SDK 搜到歌 → 真实音源取到 320k 链接 → 拿到歌词"，除了这次 wy 搜到的那首，其余都有逐字。模拟原平台取链失败时，会自动换到其他平台的同一首歌，取链成功。


**界面的数据来源**（2026-11-05 接上真实数据）：

- 搜索页、发现页、在线歌单和榜单详情：曲库 SDK（`src/store/services.ts` 的 `sdk()`），分页用 `src/store/async.ts` 的 `usePaged`。发现页和搜索页第一次打开时才请求网络。
- 我的音乐、歌单详情、最近播放、歌曲操作：SQLite（`src/store/library.ts`）。在线歌单"收藏"存成本地歌单，再收藏一次就是重新拉取。
- 搜索历史：MMKV（`src/store/search-history.ts`）。
- 播放：`src/store/player.ts` 走真实流程（记最近播放 → 取链和换源 → 歌词 → 封面）。歌曲按 id 存在 `src/store/songs.ts` 里，队列和面板只存 id。
- `design/sample-data.json` 只给 HTML 示例用了，App 里不再读它。

~~模拟播放~~：已经去掉。2026-11-06 起播放走 Media3（`modules/radioport-player`），取链走手机上的 QuickJS 沙箱（`modules/lx-native` 的 `SourceSandbox.kt`），见 §0。

## 2. 没有验证过的（都需要真机）

做这些工作的机器没连手机，也没装 Android SDK，所以下面这些都没跑过：

- `./gradlew assembleRelease`：没打过 APK。prebuild 是在临时目录里跑的，只检查了生成的配置。
- 字体样张（`/fonts`，从 playground 或 `radioport://fonts` 进入）：三款字体在手机上是否真的生效。
- 所有界面和手势：松手阈值、弹簧、共享元素展开、切歌视差、歌词滚动，都按 DESIGN.md §7.5 写的，没调过手感。
- 真实数据下的界面：长歌名、没有封面的歌（渐变兜底）、榜单卡片（平台不给榜单图，全是渐变）、几百首的歌单滚动、逐字歌词的性能，都只在代码层面检查过。
- Grain 噪点层：Skia `FractalNoise` 的频率（0.9）是照着示例的 SVG 噪点估的，颗粒粗细需要截图对照 `design/demos/b-physical.html`，不对就调。
- Pressable 按压反馈的手感。
- 深浅色切换后的状态栏颜色。
- `modules/lx-native` 的 Kotlin 代码：没编译过。开发页的"加密自检"能在手机上核对结果。
- `src/platform/index.ts`：RN 的 fetch 取二进制（`arrayBuffer()`）、自定义 `User-Agent` 头、MMKV，都没在真机上跑过。
- 定时器用的是 JS 的 `setTimeout`，App 在后台时能不能按时触发还不知道（取链超时、换源超时要用它）。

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

### 3.4 M1 的真机验收

装好 release 包后：

```bash
adb shell am start -a android.intent.action.VIEW -d radioport://dev-sdk
```

1. 点"加密自检"，应该显示"通过 N / N"。有失败项就是 `LxNativeModule.kt` 和 openssl 的结果对不上，失败项会列出来。
2. 五个平台各搜一次"晴天 周杰伦"，点第一首看歌词，截图存为 `.local/shots/m1-<平台>.png`。要看的：列表有歌名、歌手、专辑、时长、音质；歌词有时间顺序，"逐字 N 行"不是 0（wy 部分歌没有逐字）。
3. `adb logcat -s ReactNativeJS:V AndroidRuntime:E` 里没有报错。
4. 如果搜索全部失败，先看网络请求（`src/platform/index.ts` 的 fetch），再看加密自检。

### 3.5 界面接上真实数据后的真机检查

深浅色各截一张，存为 `.local/shots/ui-<页面>-<dark|light>.png`：

1. **搜索**：热搜能出来；输入时有联想（咪咕没有，只显示输入的原文）；提交后有结果，往下滑会继续加载；历史在重启 App 后还在。
2. **发现**：五个平台切换，榜单和歌单广场都有内容；点"最新/最热"能切排序；滑到底继续加载。点进歌单和榜单，列表能加载，"收藏"后在"我的音乐"里出现。
3. **我的音乐**：收藏的歌单出现在歌单墙；歌曲"更多"里能加到我喜欢和其他歌单；在本地歌单里能"从这个歌单移除"。
4. **播放**：点一首歌，mini 条和播放页显示正确的歌名、歌手、专辑；封面一会儿后出现（多数平台列表不带封面，播放时才取）；读数行写着"模拟播放"；上拉歌词有逐字高亮，点歌词能跳进度；最近播放里多了这首。
5. 留意：长歌名和长歌词行的截断、没有封面时的渐变是否难看、几百首的歌单滑动是否掉帧。

## 4. 已知问题和待决定

1. **播放器打算自己写 Media3 模块。** react-native-track-player 最新稳定版 4.1.2 发布于 2025-08，之后只有 nightly。expo-audio（SDK 58）也看过：单个播放器不支持通知栏和蓝牙的上一首/下一首（`LockScreenPlayable.supportsNextTrack` 固定为 false），播放列表模式又要求预先给出所有链接，和"切到哪首才取链"的流程不合。所以按 TECH.md 的备选方案，在 `modules/` 下写 Media3 本地模块。
2. **npm 拦下了 `@parcel/watcher` 的安装脚本**（npm 11 的 install-scripts 机制）。它有预编译的二进制包，目前 tsc、lint、jest 和 Metro 打包都正常。如果 `expo start` 报文件监听的错误，运行 `npm install-scripts approve @parcel/watcher`。
3. **App 图标和启动图还是 Expo 模板自带的。** 可以等 M5 再换，比如用博客的光圈标志。
4. **主题设置没有持久化。** 深浅色和减少动效现在只存在内存里，F8 设置做到时接 MMKV。
5. **字体文件 26MB**，基本都是文楷。体积如果成问题，可以按 GB2312 加常用字做子集，但要先确认生僻字歌名会怎样回落。
6. **tx 搜索偶尔失败**：联网测试里出现过两次（连续 6 次重试都失败），单独测 20 多次都复现不了。错误信息里已经带上了平台返回的错误码，下次出现时看 `code=…`。
7. **联网测试结束时 Jest 提示有句柄没关**：启动了音源宿主（QuickJS）的测试都有这个提示，`--detectOpenHandles` 也报不出来。不影响结果，跑联网测试时加 `--forceExit`。
8. **咪咕联想接口已经下线**（v3 suggest 跳到 v5 首页），lx 也一样失败。冒烟测试把它当作"预期失败"；界面要能接受联想失败，不要弹错误。
9. **咪咕 v3 网页歌单链接**（`music.migu.cn/v3/music/playlist/123`）在 lx 里解析不了，我们照 lx 的行为。咪咕已经全站切到 v5，这种链接很少见。
10. **和 lx 有意不同的地方**都是修 lx 自己的 bug，逐条写在各平台的提交信息里（搜提交信息里的 "Deliberate differences" 和 "Fixes lx"）。影响最大的是咪咕的 `getMusicInfos`：lx 里它每次都抛错，导致咪咕封面和搜索结果的歌词永远取不到。
11. **回放里有 3 个场景依赖前一个场景留下的状态**（tx 的 `board-list-cached`、`lyric-no-songid-cached`，wy 的 `detail-cookie-kept`），和 lx 的行为一致。按平台整体跑没问题，用 `-t` 单独跑这几个会失败。
12. **播放链接缓存不过期**（和 lx 一样）：链接过期后播放会失败，由失败策略的"刷新链接重试"重新取。
13. **界面还没做的部分**：歌单广场的分类标签选择（现在只能切排序，固定"全部分类"）；粘贴歌单链接打开（SDK 已支持，缺入口）；新建、重命名、删除歌单的界面（数据层已有）；列表里的歌逐个补封面（现在只在播放时补，列表行多数是渐变兜底）；最近播放的完整列表页（首页只显示 10 首）。
14. **歌词行高固定 68**：滚动位置在 UI 线程直接按行号算。太长的行会被截断，要真机看效果再决定是缩小字号还是改成可变行高。

## 5. 待办

标了"真机"的需要手机，其他的在 Node 里就能做完和验证。

- [x] M2 音源运行时 Node 部分
- [x] M1 曲库 SDK 的 Node 部分：五个平台、换源匹配
- [x] 取链流程（PRD §5）：`src/core/music/online.ts`
- [x] `src/platform/`：RN 版 platform（没上真机）
- [x] `modules/lx-native`：加密、压缩、QuickJS 沙箱（wrapper 3.2.3）、后台可用的原生定时器；真机上导入真实音源成功
- [x] `modules/radioport-player`：Media3 1.11.1，MediaSessionService、通知栏和锁屏控制、按 cacheKey 的音频缓存
- [x] 播放接入（`store/player.ts`）、会话恢复、失败策略、设置页（F8 最小集）、音源管理（F1）
- [ ] 真机：锁屏后台播放、自动切歌、会话恢复、设置持久化（§0.3）
- [x] 界面接真实数据（没上真机；还缺的部分见 §4 第 13 条）
- [ ] 真机：M0、M1 的验收（§3.2、§3.4），界面手感调整（§2）

**下一步建议**：按 §0.3 的顺序修；每修一项都打 release 包装到手机上截图确认。

### 5.1 曲库 SDK 的维护

- **回放差分**：`node tests/fixtures/sdk/gen.mjs <平台>` 在 Node 里直接运行 lx 的 musicSdk 源码（RN 依赖由 `harness.mjs` 打桩，时钟和 `Math.random` 固定），访问真实网络，把请求、响应和 lx 的结果录进 `tests/fixtures/sdk/<平台>.json`。`tests/sdk/replay.test.ts` 把同样的响应喂给我们的实现，要求发出的请求（URL、请求体、请求头、签名）和结果都和 lx 完全一样。
- **场景**写在 `tests/fixtures/sdk/scenarios/<平台>.mjs`，格式见 `gen.mjs` 顶部注释。lx 的输出和我们接口之间的字段映射只在 `normalize.mjs` 一处。
- **不进 git 的内容**：真实歌词。歌词场景用 `mock` 返回自编的文字，按平台的格式加密、压缩（例子见 `scenarios/kw.mjs`）。真实歌词只在联网冒烟里验证。
- **平台接口变了**：先跑 `RADIOPORT_E2E=1 npx jest tests/e2e/sdk.test.ts -t <平台>` 定位；再看 lx 上游有没有修；照着改场景和实现，重新录 fixture。
- 每次重录都要做一次变异自查：故意改坏签名、URL 参数、解析字段等几处，确认都有场景失败。
- 逐字歌词统一转成 lxlyric（`[mm:ss.mmm]<开始,时长>字`，见 `src/core/lyric/parse.ts`）。不做的：评论、bd/xm、lx 的 api-source。

## 6. 约定

- token 的唯一来源是 `src/ui/tokens/`，DESIGN.md §7 是它的说明，改值时两边一起改。
- 动效参数里的速度单位是 px/ms，和示例一致；RNGH 给的是 px/s，用之前除以 1000。
- `src/core/` 的 import 限制由 ESLint 强制（`eslint.config.js`），违反会直接报错。
- 测试：`npm test` 只跑 Node 环境的测试，在 `tests/` 下；`npm run typecheck` 同时检查 App 和 tests（tests 有自己的 tsconfig，带 Node 类型）。
- golden fixture：`tests/fixtures/gen-*.mjs` 和 `tests/fixtures/sdk/gen.mjs` 生成，结果进 git，不要手改 json。生成时需要 lx 仓库（默认 `~/code/lx-music-mobile`，用环境变量 `LX_REPO` 指定），跑回放测试不需要。
- Jest 里加载 QuickJS 要用 `tests/support/quickjs-sandbox.ts` 里的 require 方式（quickjs-emscripten 默认的动态 import 在 Jest 里不能用）。
- 方针（2026-11-05 用户决定）：只有 preload 原样复制，其余都用 TS 重写，lx 只作参考。
