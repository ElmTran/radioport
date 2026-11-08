# Radioport：Agent 工作规则

Radioport 是一个个人自用的 Android 音乐播放器，只出 APK，用 Expo + React Native 开发。兼容 LX Music 的自定义源，支持五个平台的曲库。1.0.0 是第一个发布版本，之后都是在它上面小步迭代。

参考实现在 `~/code/lx-music-mobile`，只读，不要修改那个仓库。

## 目录

| 位置 | 内容 |
|---|---|
| `src/core/` | 纯 TS 的业务逻辑：曲库 SDK、音源宿主、取链和换源、播放逻辑、歌词、数据层。能在 Node 里测试 |
| `src/platform/` | `core` 用到的平台能力的 RN 实现 |
| `src/store/` | 界面状态（zustand），播放进度走 Reanimated shared value |
| `src/features/` | 各个页面和浮层 |
| `src/ui/` | 设计 token、主题、基础组件、手势物理 |
| `modules/` | 本地原生模块：`lx-native`（加密、压缩、QuickJS 音源沙箱）、`radioport-player`（Media3 播放）、`radioport-system`（把 App 的深浅色告诉系统） |
| `plugins/` | Expo config plugin（发布签名） |
| `tests/` | Jest 测试，Node 环境 |

## 硬性规则

1. **preload 脚本原样复制，其余用 TS 重写。** `user-api-preload.js` 是音源兼容的基准，一个字节都不改。曲库 SDK、音源宿主、数据转换都用 TS 实现，lx 只作算法和行为参考。签名、加解密、数据格式转换都要有用 lx 实现算出的 golden fixture 做差分测试（`tests/fixtures/`）。平台接口失效时，先去 lx 上游看有没有修复，再照着改。
2. **`src/core/` 不准 import `react-native` 或任何 `expo-*` 包。** 网络、加密、存储、定时器都通过 `src/core/platform.ts` 注入，这样 core 能在 Node 里测试。ESLint 会拦。
3. **私人数据不进 git。** 音源脚本、Cookie、导出的歌单、截图、发布密钥都放 `.local/`，这个目录已 gitignore。
4. **不引入 UI 组件库**（React Native Paper、NativeBase、Tamagui 等）。颜色、字体、间距、圆角、时长只从 `src/ui/tokens` 取，不写魔法数。
5. **动画只改 `transform` 和 `opacity`，在 UI 线程跑。** 播放进度和逐字歌词走 Reanimated shared value，不用 setState 驱动。长列表用 FlashList。不对滚动的内容做实时模糊，实时模糊只用在悬浮层（mini 条、面板、对话框、提示条）上。
6. **依赖用 `npx expo install` 安装**，让 Expo 选兼容版本。不手改 `android/`，它由 `expo prebuild` 生成；原生改动通过 `plugins/` 下的 config plugin 或 `modules/` 下的本地模块完成。
7. **界面文案只用简体中文。**
8. **安装包不内置任何音源，文档里不写具体的音乐平台名。** 音源只能由用户自己导入；README、AGENTS.md 这类文档提到曲库时只说"平台"，不点名。

## 开发和验证

- 检查：`npx tsc --noEmit`、`npx tsc --noEmit -p tests`、`npm run lint`、`npx jest`。联网测试要 `RADIOPORT_E2E=1`，真实音源脚本放在 `.local/sources/`。
- 打包：`CI=1 npx expo prebuild -p android --clean`，然后在 `android/` 里 `./gradlew assembleRelease -PreactNativeArchitectures=arm64-v8a`。有 `.local/release/keystore.properties` 时用发布密钥签名，没有时用调试密钥（装不上已经装了发布版的手机）。
- 真机：`adb install -r`，截图 `adb exec-out screencap -p`，放 `.local/shots/`。手机也是用户自己在用的，操作前先确认 Radioport 在前台。

## 完成的定义

一项任务算完成，要同时满足：

- 上面的检查都没有错误，相关测试通过。
- 改了界面：在真机装 release 包，截图，自己看过截图确认没问题。
- 改了播放：在真机上确认锁屏后继续播放、通知栏控制可用。
- 自己没法验证的（比如需要用户在手机上操作），在汇报里写清楚需要用户做什么、看什么。

## 提交和发版

- 小步提交，一个提交只做一件事。格式：`feat(player): ...`、`fix(sdk): ...`、`docs: ...`，scope 用模块名。
- 汇报时如实说明做了哪些验证、哪些没做。
- 发版：改 `package.json` 的 `version`，提交后打 `v<版本号>` 的 tag 推上去，GitHub Actions 会编好 APK 发到 Releases（见 README）。
