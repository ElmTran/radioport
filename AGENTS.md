# Radioport：Agent 工作规则

Radioport 是一个个人自用的 Android 音乐播放器，只出 APK，用 Expo + React Native 开发。核心是兼容 LX Music 的自定义源，并支持五个平台的曲库；界面和动效重新设计。

## 先读这些

按优先级：

1. `docs/PRD.md`：做什么。功能、音源兼容契约、取链流程。和其他文档冲突时，以它为准。
2. `docs/TECH.md`：怎么做。技术栈、目录结构、LX 代码复用清单、性能规则、开发和验证流程。
3. `docs/DESIGN.md`：长什么样。已选定 B 片 + M2 跟手，见 §7；代码里的值以 `src/ui/tokens/` 为准。
4. `docs/ROADMAP.md`：先后顺序，以及每个里程碑的验收项。
5. `docs/PROGRESS.md`：现在做到哪了、哪些没验证、下一步做什么。接手时先看它，做完一项就更新它。

参考实现在 `~/code/lx-music-mobile`，只读，不要修改那个仓库。

## 硬性规则

1. **preload 脚本原样复制，其余用 TS 重写。** `user-api-preload.js` 是音源兼容的基准，一个字节都不改。曲库 SDK、音源宿主、数据转换都用 TS 重新实现，lx 只作算法和行为参考。凡是签名、加解密、数据格式转换，都要有用 lx 实现算出的 golden fixture 做差分测试。平台接口失效时，先去 lx 上游看有没有修复，再照着改。
2. **`src/core/` 不准 import `react-native` 或任何 `expo-*` 包。** 网络、加密、存储、定时器都通过 `src/core/platform.ts` 注入，这样 core 能在 Node 里测试。
3. **私人数据不进 git。** 音源脚本、Cookie、导出的歌单、截图都放 `.local/`，这个目录已 gitignore。
4. **不引入 UI 组件库**（React Native Paper、NativeBase、Tamagui 等）。颜色、字体、间距、时长只从 `src/ui/tokens` 取，不写魔法数。
5. **动画只改 `transform` 和 `opacity`，在 UI 线程跑。** 播放进度和逐字歌词走 Reanimated shared value，不用 setState 驱动。详见 TECH.md §5。
6. **依赖用 `npx expo install` 安装**，让 Expo 选兼容版本。不手改 `android/`，它由 `expo prebuild` 生成；原生改动通过 config plugin 或 `modules/` 下的本地模块完成。
7. **界面文案只用简体中文。**

## 完成的定义

一项任务算完成，要同时满足：

- `npx tsc --noEmit` 和 `npm run lint` 没有错误，相关测试通过。
- 改了界面：在真机装 release 包，用 `adb exec-out screencap -p` 截图，自己看过截图确认没问题。截图放 `.local/shots/`。
- 改了播放：在真机上确认锁屏后继续播放、通知栏控制可用。
- 自己没法验证的（比如需要用户在手机上操作），在汇报里写清楚需要用户做什么、看什么。

## 提交

- 小步提交，一个提交只做一件事。
- 格式：`feat(player): ...`、`fix(sdk): ...`、`docs: ...`，scope 用模块名。
- 汇报时如实说明做了哪些验证、哪些没做。
