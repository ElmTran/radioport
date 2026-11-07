# 进度和待办

给接手的 agent 看：现在做到哪了、哪些验证过、下一步做什么。每完成一项就更新这份文件。

更新于 2026-11-07（第十次）。分支 `claude/phone-wireless-check-7d5521`，在 `claude/eloquent-pare-5ab6a7` 之上。手机上装的是 `5b926df`；走查后修了两处（`2c9166d`），新包已编好、还没装。

**先看 §0.3**：今天做完了用户交代的六项调整，我在真机上走查过一遍，结果在 `docs/ACCEPTANCE.md` §14，剩下的要和用户一起过。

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

- 手势（第七次，真机逐项验证过）：封面上滑开歌词、左右切歌（快滑、慢滑、短距离回弹）、下拉收起、点歌词跳转、mini 条上滑展开和左滑切歌；发现页、设置页、榜单详情的滚动，tab 左右翻页，推入页右滑返回。
- mini 条：毛玻璃（`expo-blur`）、旋转唱片、按钮不再误触展开。杀掉重开后 mini 条和最近播放能恢复。
- 在手机上走查的脚本：`.local/bin/rp-ui.sh`（不进 git，新 worktree 要复制），靠 `dev.sh` 确认 Radioport 在前台才操作。音乐播放时唱片一直在转，`uiautomator dump` 拿不到数据，要先暂停；dump 里的顺序不等于绘制顺序，滚到屏幕外的元素坐标也不可信，点之前先确认。
- 踩过的坑：
  - RNGH 在手势激活时把 translation 清零，第一个 update 总是 (0, 0)，不能用它判方向，要用 `e.x - 按下时的 x`。
  - **子视图 `pointerEvents: none` 拦不住检测层自己的手势**（`GestureHandlerOrchestrator` 的 BOX_NONE 分支）。隐藏状态的手势必须用 `enabled` 关掉，否则全屏的 pan 激活后会取消下层所有滚动。
  - worklet 在创建时捕获外部变量，声明写在手势后面捕获到的是 `undefined`，ESLint 不报。
  - `git checkout` 还原临时代码会连未提交的改动一起丢，测量代码用 `git diff > patch`、`git apply -R`。
  - `adb shell input motionevent DOWN/MOVE/UP` 能拖住不放、方便截中间状态，但几乎没有速度，按位置判定的手势（右滑返回要过半屏）会弹回。测“滑完会怎样”用 `input swipe`。
  - `screenrecord` 会录到启动前的桌面，录完只留 Radioport 的帧，其余删掉（手机是用户自己的）。

### 0.3 接下来

**2026-11-07 做完的六项调整**（用户凌晨交代的，原话：“封面和图标，例表页对歌曲左右滑动，加一点炫酷的3d动效，现在的边框全是直角，太硬了，可以稍微圆角，加点透明磨砂的质感，阴影之类的，设计高级一点，网易云音源前移”）。动手前和用户确认过带“？”的地方，结论写在每项后面。都过了 tsc、lint、jest，**都还没上真机**：

1. **图标和启动图**（`792a594`）：出了四版（光圈、唱片、调频、字标），用户选了 **B 唱片**。“封面”是指启动图。源文件在 `design/icon/`，四版的对比图在 `.local/icon/options.png`（不进 git）。启动图用 `expo-splash-screen`，深浅色两种底。
2. **列表左右滑**（`dfca27e`）：用户定的是**左滑喜欢、右滑移除（要确认）**；和返回、翻页手势冲突时选了“只在推入页的列表里滑”（歌单详情、最近播放）。在线歌单和榜单只能左滑。最近播放的移除是新加的（`removeHistory`）。
3. **3D 效果**（`5cdb231`、`5b926df`）：用户四个都要：卡片按住倾斜、播放页切歌立方体、歌词滚筒、卡片长按翻面；另外播放页大封面按住也会倾斜。见 DESIGN.md §7.8。
4. **圆角**、5. **质感**（`c28ab3c`）：圆角改成小封面 6、卡片 14、面板 22；面板、对话框、提示条是实时模糊的磨砂玻璃，设置和音源页是卡片，封面卡片、mini 条、播放键有阴影。见 DESIGN.md §7.4、§7.7。
6. **网易云前移**（`6b49958`）：`ONLINE_SOURCES` 改成 `wy` 在前，平台切换和换源的同等候选都先网易云。

**真机走查（2026-11-07 下午）**：立方体接缝、滚筒、翻面、磨砂、圆角都看过，没问题。修了两处：行滑动时底下的图标不显示（withTiming 的动画对象被拿来做乘法，得到 NaN），歌单广场小卡片背面的简介露半行；顺手让被系统打断的滑动不算数。帧率数字在 ACCEPTANCE §14。

**用户试用后的四处修改（2026-11-07 傍晚）**：

1. 点进度条会先闪回旧位置再跳过去：松手时 UI 线程先把位置放到目标上，另外丢掉 seek 前发出、还在路上的旧进度事件（`7a779e7`）。
2. 立方体切歌看着奇怪：改成交叉淡化（`7c73e96`）。
3. 在列表里点歌后默认打开播放页（`7c73e96`）。
4. 深色时启动图是白的、启动图能不能不要：Android 12 起关不掉；改成不放图标、只有底色，并把 App 的深浅色告诉系统（新的本地模块 `modules/radioport-system`，`ca8e215`）。用户那次看到白底，多半是 App 里选了深色而系统是浅色（HyperOS 的深色模式按日落到日出自动切换）。

用户的评价：“其他的观感都很不错，属于可以长期使用了，后面再做一些小的迭代更新就可以了。”

**用户试用后的第二轮（2026-11-07 傍晚）**：

1. 切歌后封面还会闪一下、按钮切歌是硬切：封面改成按歌分层，切歌不重新加载，按钮切歌也淡过去（`424c669`）。
2. 光圈加载图标和音乐无关：换成转动的小唱片（`7c0e23e`）。
3. 点封面进沉浸式：只剩封面（`5188bfc`；第一版点了没反应，没拖起来的 pan 松手时是 FAILED，`82bd45d` 修了）。

手机上是 `82bd45d`，三项都录屏看过，见 ACCEPTANCE §14 第二轮。

装上 `ca8e215` 后我在手机上看过：启动图深色下是黑底；进度条录屏逐帧看没有闪回；列表点歌会展开播放页。交叉淡化第一版的当前封面跟手平移，边上露出下一首的硬边，改成原地淡出（`0524acb`，包已编好，还没装）。

**还要和用户一起过的**（原来列的风险点，打勾的已经看过）：

- 3D 有没有走样：Android 上立方体和滚筒是用“绕中心转 + 缩放”近似的（DESIGN.md §7.8 末尾），要看两个面的接缝、滚筒上下行的间距是否自然。
- 帧率：面板、对话框的实时模糊（底下页面不滚，应该还好）；歌词滚筒每行一个 transform（几十行）；卡片阴影在歌单广场里很多张。用 `.local/bin/rp-frames.sh` 量。
- 行左滑和推入页右滑返回、tab 翻页、FlashList 竖滑之间不打架；左边 24px 能返回。
- 深色主题下卡片和阴影是不是太淡、浅色下是不是太重。
- 长按卡片翻面会不会和 TiltPressable 的按压倾斜冲突；翻面后点“播放”能出声。
- 新图标在桌面、主题图标、启动图上的样子。

**A. 功能走查的状态：** 新功能都在真机上过了一遍，发现的 5 个问题已修（键盘不收、大字兜底、单数的歌单墙、设置页压状态栏、搜索后键盘挡 mini 条）。旧功能走查到一半，队列操作、上一首下一首按钮、拖进度、播放模式、设置项、音源切换和删除还没确认，见 `docs/ACCEPTANCE.md`。

**B. 用户决定最后一起过：** 后台连续播放、导入 LX 数据、性能。

**C. 待决定：毛玻璃的性能。** 滚榜单（adb 模拟快滑，120Hz 屏）的帧耗时中位数：无模糊基线 16–20ms，超时帧 34–42%；开模糊 25–28ms，超时帧 74–77%。改半径没用（半径 4、8 反而是 31–36ms），大头是把整页包进 `BlurTargetView`（只包不模糊就要 25–27ms），这是 Android 上真毛玻璃的前提。基线是换 FlashList **之前**量的，要重新量。如果用户滑起来觉得卡，备选：提高不透明度，或者用一次性模糊的封面当底（TECH.md §5 第 4 条的做法，没有每帧开销，但透不出底下的内容）。

**D. 已知 Bug，还没修：**

1. 一首播完有时停在暂停（`PlayerHost.kt` 的 `STATE_ENDED`、`player.ts` 的 `onEngineEvent`）。用户怀疑和断链有关；按代码断链走 `error` → 重新取链，不该停在暂停，要在复现时抓日志（别重启 App）。
2. 歌词长句被截断：当前行被直接切掉，其他行显示省略号（§4 第 14 条）。
3. 亮色封面上，播放页顶部的文字和空心图标不太看得清。
4. 加载失败时界面显示原始的 Java 报错（`Status` 的文案直接用了异常信息）。

**E. 还没做的功能：** 拖拽排序（歌单内的歌、歌单、队列；手感要真机调，歌单现在先用前移后移，队列是长按上移一位）；中文字体切换（宋体没内嵌，见 DESIGN.md §7.2）。

**不做了：** mg 取链失败（用户决定忽略：手机上 `music.haitangw.cc` SSL 握手被关，取不到时会自动换源）。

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
3. ~~App 图标和启动图还是 Expo 模板自带的~~：2026-11-07 换成了唱片（§0.3）。
4. ~~主题设置没有持久化~~：`store/settings.ts` 已经存到 MMKV，还没在真机上验证重启后是否保留。
5. **字体文件 26MB**，基本都是文楷。体积如果成问题，可以按 GB2312 加常用字做子集，但要先确认生僻字歌名会怎样回落。
6. **tx 搜索偶尔失败**：联网测试里出现过两次（连续 6 次重试都失败），单独测 20 多次都复现不了。错误信息里已经带上了平台返回的错误码，下次出现时看 `code=…`。
7. **联网测试结束时 Jest 提示有句柄没关**：启动了音源宿主（QuickJS）的测试都有这个提示，`--detectOpenHandles` 也报不出来。不影响结果，跑联网测试时加 `--forceExit`。
8. **咪咕联想接口已经下线**（v3 suggest 跳到 v5 首页），lx 也一样失败。冒烟测试把它当作"预期失败"；界面要能接受联想失败，不要弹错误。
9. **咪咕 v3 网页歌单链接**（`music.migu.cn/v3/music/playlist/123`）在 lx 里解析不了，我们照 lx 的行为。咪咕已经全站切到 v5，这种链接很少见。
10. **和 lx 有意不同的地方**都是修 lx 自己的 bug，逐条写在各平台的提交信息里（搜提交信息里的 "Deliberate differences" 和 "Fixes lx"）。影响最大的是咪咕的 `getMusicInfos`：lx 里它每次都抛错，导致咪咕封面和搜索结果的歌词永远取不到。
11. **回放里有 3 个场景依赖前一个场景留下的状态**（tx 的 `board-list-cached`、`lyric-no-songid-cached`，wy 的 `detail-cookie-kept`），和 lx 的行为一致。按平台整体跑没问题，用 `-t` 单独跑这几个会失败。
12. **播放链接缓存不过期**（和 lx 一样）：链接过期后播放会失败，由失败策略的"刷新链接重试"重新取。
13. **界面还没做的部分**：见 §0.3 的 E。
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
- [ ] 真机：锁屏后台播放、自动切歌、会话恢复、设置持久化（§0.3 的 D）
- [x] P0 功能缺口：喜欢、歌单管理、最近播放页、分类、链接打开、简介、列表内搜索、多选、导入 LX、歌词开关（都没上真机，§0.3 的 A）
- [ ] 拖拽排序、中文字体切换（§0.3 的 E）
- [x] 界面接真实数据（没上真机；还缺的部分见 §4 第 13 条）
- [ ] 真机：M0、M1 的验收（§3.2、§3.4），界面手感调整（§2）

**下一步建议**：按 §0.3 的顺序来，先在真机上过一遍 A。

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
