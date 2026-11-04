# Radioport 技术方案

## 1. 为什么用 React Native

- **复用**：曲库 SDK 是 lx 里大约 1 万行的 JS，大部分是各平台的签名和加解密逻辑。用 RN 可以原样复制；换 Flutter 或 Kotlin 就得移植，这是整个项目最容易出 bug、也最难查清的部分。
- **音源**：音源沙箱本来就要用 QuickJS，lx 已有 Java 实现，可以直接搬过来。
- **动效**：Reanimated 的动画跑在 UI 线程，Skia 能做着色器、模糊和噪点，上限够用。
- **其他**：AI 写 TS 最熟练，用户也能读懂。

## 2. 技术栈

| 层 | 选型 | 说明 |
|---|---|---|
| 框架 | Expo，用当前最新 SDK | 用 dev build，不用 Expo Go。开启新架构和 Hermes |
| 语言 | TypeScript，`strict` | |
| 路由 | Expo Router | 播放页是全局浮层，不是路由页面 |
| 动画 | Reanimated 4 + react-native-gesture-handler | |
| 图形 | @shopify/react-native-skia | 噪点、模糊背景、波形、着色器 |
| 列表 | @shopify/flash-list | |
| 图片 | expo-image | 磁盘缓存，切换时交叉淡化 |
| 播放 | react-native-track-player（底层 ExoPlayer） | M0 先验证它在新架构下能后台播放。不行就在 `modules/` 用 Media3 写一个本地原生模块，接口保持一样 |
| 音源沙箱 | `modules/lx-native` 本地原生模块（Kotlin） | QuickJS 用 `wang.harlon.quickjs:wrapper-android`，和 lx 一致 |
| 加密 | 同一个 `modules/lx-native` | 移植 lx 的 AES、RSA（Java），同时提供给音源沙箱和曲库 SDK 用 |
| 存储 | expo-sqlite（歌单、歌曲、历史、缓存）+ react-native-mmkv（设置） | |
| 状态 | Zustand | 播放进度不进 store，走 Reanimated shared value |
| 字体 | expo-font 配置插件，构建时内嵌 | |
| 测试 | Jest（jest-expo）测 app 层；core 层可以直接在 Node 里跑 | |

规则：
- 依赖一律用 `npx expo install` 安装。
- 包管理器用 npm。
- 不引入 UI 组件库，设计系统自己写。

## 3. 目录结构

```
radioport/
├─ app/                     # Expo Router 页面，只做组装
├─ src/
│  ├─ core/                 # 纯 TS，不准 import react-native 或 expo-*
│  │  ├─ platform.ts        # 平台能力接口：http、crypto、gzip、storage、timer，由 app 层注入
│  │  ├─ types/             # 移植 lx 的类型：music、list
│  │  ├─ sdk/               # 曲库 SDK，移植自 lx 的 musicSdk（kw/kg/tx/wy/mg）
│  │  ├─ source/            # 音源宿主逻辑：脚本信息解析、请求分发、超时、状态
│  │  ├─ music/             # 取链、歌词、封面、换源、缓存策略
│  │  ├─ lyric/             # 歌词解析，包括逐字
│  │  └─ import/            # LX 数据导入
│  ├─ platform/             # platform.ts 的 RN 实现
│  ├─ data/                 # SQLite 表结构、迁移、DAO
│  ├─ player/               # 播放服务封装、队列、播放模式、进度同步
│  ├─ store/                # Zustand
│  ├─ ui/                   # 设计系统：tokens、基础组件、动效原语
│  └─ features/             # 各功能的界面组件
├─ modules/
│  └─ lx-native/            # Expo 本地模块：QuickJS 沙箱 + preload 脚本 + AES/RSA/MD5 + gzip
├─ assets/fonts/
├─ tests/                   # Node 测试：core 单测、SDK 冒烟、音源协议
├─ design/                  # 设计示例 HTML、示例数据
├─ docs/
└─ .local/                  # 不进 git：音源脚本、截图、导出的歌单
```

`android/` 由 `npx expo prebuild` 生成，已 gitignore，不手改。原生配置通过 `app.config.ts` 和 config plugin 完成。

## 4. LX 代码复用清单

lx 在 `~/code/lx-music-mobile`。"复制"指只改 import 路径和平台注入，改动处用 `// radioport:` 注释标出。

| lx 路径 | 新位置 | 方式 |
|---|---|---|
| `src/utils/musicSdk/{kw,kg,tx,wy,mg}/` | `src/core/sdk/` | 复制，各平台逻辑不改 |
| `src/utils/musicSdk/index.js`、`utils.js`、`options.js` | `src/core/sdk/` | 复制，删掉 bd 和 xm |
| `src/utils/musicSdk/api-source.js` | `src/core/source/` | 参考改写：`getMusicUrl` 接到音源运行时 |
| `src/utils/request.js` | `src/core/sdk/request.ts` | 改写成基于注入的 http，对外接口不变 |
| `android/app/src/main/assets/script/user-api-preload.js` | `modules/lx-native/android/src/main/assets/` | **原样复制** |
| `android/.../userApi/*.java` | `modules/lx-native/android/` | 移植成 Expo Module，Kotlin 或保留 Java 都行 |
| `android/.../crypto/{AES,RSA}.java` | `modules/lx-native/android/` | 复制 |
| `src/core/init/userApi/index.ts`、`request.js` | `src/core/source/` | 参考改写：请求分发、20 秒超时、代发 HTTP |
| `src/utils/data.ts` 的 `matchInfo`、`addUserApi` | `src/core/source/script-info.ts` | 复制 |
| `src/utils/index.ts` 的 `toOldMusicInfo`、`toNewMusicInfo`、`fixNewMusicInfoQuality` | `src/core/music/` | 复制 |
| `src/core/music/utils.ts`、`online.ts` | `src/core/music/` | 参考改写：音质选择、换源、缓存 |
| `src/utils/lrcTools.ts`，npm 包 `lrc-file-parser` | `src/core/lyric/` | 复用 |
| `src/types/music.d.ts`、`list.d.ts` | `src/core/types/` | 复制，改成模块导出 |
| `src/screens/Home/Views/Setting/settings/Backup/actions.ts` | `src/core/import/` | 参考：导入逻辑 |

不复用的：所有 UI（`components`、`screens`、`navigation`、`theme`）、同步（`sync`）、wix navigation、lx 的 store 和事件系统。

SDK 里有几处直接依赖 RN 或 lx 全局变量，要换成注入：
- `@/utils/nativeModules/crypto`
- `react-native-quick-md5`、`react-native-quick-base64`
- `react-native-background-timer`
- `@/store/setting/state`
- `global.lx`

**许可**：复制自 lx 的文件保留原有版权声明，并在根目录 `NOTICE` 里注明来源（Apache-2.0）。

## 5. 性能规则

1. **动画**只改 `transform` 和 `opacity`，在 UI 线程跑（Reanimated worklet）。动画过程中不调 setState。
2. **播放进度**：原生播放器的位置每 250ms 左右同步一次到 shared value，UI 线程插值成平滑进度。逐字歌词也基于这个 shared value 计算，不触发 React 重渲染。
3. **列表**用 FlashList，行高固定，key 用歌曲 id；封面按显示尺寸请求缩略图。
4. **模糊背景**：把封面缩到 64px 左右，用 Skia 模糊一次后缓存。不对滚动内容做实时毛玻璃；悬浮条在低端机上降级为纯色半透明。
5. **字体**只内嵌需要的字重。
6. **线程**：曲库请求在 JS 线程；音源脚本在 QuickJS 线程，HTTP 由宿主代发。两者都不阻塞 UI 线程。
7. **启动**：首屏只加载"我的音乐"；音源初始化、SDK、非首屏页面全部延后或懒加载。
8. **验证**：性能只看 release 包，debug 包的表现没有参考价值。

## 6. 开发环境（WSL2）

**一次性准备**
- Node LTS、JDK 17、Android SDK（cmdline-tools、platform-tools、build-tools，以及当前 RN 版本要求的 NDK），设置好 `ANDROID_HOME`。
- 让 WSL 能连到手机：Windows 11 的 `%UserProfile%\.wslconfig` 里设置 `[wsl2] networkingMode=mirrored`，WSL 就和手机在同一个局域网里。做不到的话，用 Windows 上的 `adb.exe`。
- 手机上打开"开发者选项 → 无线调试"，然后：
  ```bash
  adb pair <手机IP>:<配对端口>
  adb connect <手机IP>:<调试端口>
  ```

**构建和安装**
```bash
npx expo prebuild -p android --clean
cd android && ./gradlew assembleRelease
adb install -r android/app/build/outputs/apk/release/app-release.apk
```
个人自用，release 包可以用 debug keystore 签名。开发时用 `npx expo run:android` 配合 Metro 热更新。

**自查**
```bash
adb exec-out screencap -p > .local/shots/<名称>.png
adb logcat -s ReactNativeJS:V AndroidRuntime:E
adb shell dumpsys media_session
```
- 截图看界面
- logcat 看 JS 报错和崩溃
- `dumpsys media_session` 检查媒体会话（通知栏和锁屏控制）是否正常

## 7. 测试

- **单测**（Node，默认跑）：core 里的纯逻辑。包括音质选择、id 规则、新旧格式转换、脚本信息解析、`.lxmc` 解析、歌词解析。
- **SDK 冒烟**（Node，访问真实网络，设置 `RADIOPORT_E2E=1` 才跑）：每个平台跑一遍搜索、歌单列表和详情、榜单、歌词。平台接口变动后先跑这个定位问题。
- **音源协议**（Node）：用 `quickjs-emscripten` 加载同一份 `user-api-preload.js`，原生函数用 Node 的 `crypto` 实现，然后跑 `.local/sources/*.js` 里的真实音源脚本，检查 `inited` 和 `musicUrl` 的结果。这样不装到手机也能验证兼容性。没有脚本时跳过。
- **真机验收**：每个里程碑结束时，在 release 包上按 ROADMAP 的验收项逐条检查，并截图。
