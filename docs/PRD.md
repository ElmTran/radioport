# Radioport 产品需求

## 1. 定位

个人自用的 Android 音乐播放器：

- 兼容 LX Music 的自定义源脚本，已有的音源直接导入就能用。
- 支持酷我、酷狗、QQ 音乐、网易云、咪咕五个平台的搜索、歌单、排行榜和歌词。
- 界面和动效重新设计，见 [DESIGN.md](DESIGN.md)。

只出 APK，不上架，不考虑多用户和商用。

参考实现是 LX Music Mobile（本地 `~/code/lx-music-mobile`，v1.9.2，Apache-2.0）。只借用它的曲库和音源逻辑；交互和界面不照搬，以本文档为准。

## 2. 术语

| 术语 | 含义 |
|---|---|
| 平台 | 音乐平台。代号 `kw` 酷我、`kg` 酷狗、`tx` QQ 音乐、`wy` 网易云、`mg` 咪咕 |
| 音源 | 用户导入的 JS 脚本（LX 自定义源格式），只负责把一首歌换成可播放的链接 |
| 曲库 SDK | 内置的各平台接口代码：搜索、歌单、排行榜、歌词、封面。移植自 lx 的 `src/utils/musicSdk` |
| 音质 | `128k`、`320k`、`flac`、`flac24bit` |
| 换源 | 当前平台取不到链接时，去其他平台找同一首歌 |

## 3. 功能范围

### 3.1 P0：第一版必须有

**F1 音源管理**

- 导入：选本地 `.js` 文件，或输入 URL 下载。
- 管理：列出已导入的音源（名称、版本、作者、主页），可以删除，可以切换当前音源。同一时间只启用一个。
- 状态：初始化中 / 可用 / 失败（附错误信息）。可用时显示它支持的平台和音质。
- 更新提示：脚本调用 `updateAlert` 时弹一次提示，带更新日志和链接。每个音源可以单独关掉这个提示。
- 验收：导入用户的真实音源脚本后状态为"可用"，脚本声明支持的每个平台都能取到链接并播放。

**F2 搜索**

- 按平台搜索歌曲，可切换平台，滚动分页加载。
- 输入时显示搜索建议；输入框为空时显示热搜和搜索历史，历史可清空。
- 结果每行显示歌名、歌手、专辑、时长、可用的最高音质。
- 对结果可以：播放、下一首播放、添加到歌单。

**F3 发现**

- 歌单广场：按平台浏览，支持分类标签和排序（以 SDK 提供的为准），分页加载。
- 歌单详情：封面、简介、歌曲列表；可以播放全部，或把整个歌单收藏到"我的音乐"。
- 打开歌单：粘贴歌单链接或 ID 直接打开，SDK 支持链接解析。
- 排行榜：按平台列出榜单，可进入查看详情。

**F4 播放**

- 取链流程见 §5。
- 后台播放；通知栏和锁屏的媒体控制；蓝牙和有线耳机的按键。
- 音频焦点：来电或其他 App 开始播放时暂停；拔出耳机时暂停。
- 播放队列：从某个列表点歌，队列就是这个列表。支持"下一首播放"插队，可以查看队列、删除和调整顺序。
- 播放模式：列表循环、单曲循环、随机、顺序。
- 拖动进度，上一首 / 下一首。
- 缓存：边听边缓存音频，上限可设置；缓存播放链接，但链接会过期，播放失败时要重新获取。
- 失败处理：先刷新链接重试一次 → 换源 → 还不行就跳到下一首并提示原因。连续失败 3 首后停止播放，不要一直跳。
- 恢复：重启 App 后恢复上次的队列、当前歌曲和进度，但不自动开始播放。

**F5 歌词**

- 来源：曲库 SDK 的 `getLyric`，包括原文 `lyric`、翻译 `tlyric`、罗马音 `rlyric`、逐字 `lxlyric`。获取后缓存到本地。
- 显示：随进度滚动，当前行高亮；有逐字数据时逐字高亮；翻译和罗马音可以开关。
- 交互：点某一行跳到对应时间。
- 取不到歌词时显示"暂无歌词"，不影响播放。

**F6 我的音乐**

- 默认有"我喜欢"列表；用户可以新建、重命名、删除歌单，调整歌单顺序。
- 歌曲操作：添加到歌单、移除、移动到其他歌单、多选批量操作、拖拽排序、列表内搜索。
- 收藏的在线歌单保存为本地副本，可以手动从平台重新拉取更新。
- 最近播放：自动记录，保留最近 500 首。
- 去重：同一个列表里 id 相同的歌只保留一首（id 规则见 §6）。

**F7 导入 LX 数据**

- 支持 lx 导出的 `.lxmc`（gzip 压缩的 JSON）和 `.json` 文件。
- 支持这几种 `type`：
  - `playList_v2`：全部列表，在 `data` 字段
  - `allData_v2`：完整备份，列表在 `playList` 字段，其中的设置不导入
  - `playListPart_v2`：单个列表，在 `data` 字段
- 这些格式里的歌曲已经是 lx 新版格式，可以直接保存。lx 的"试听列表"（id `default`）导入为一个普通歌单，"我的收藏"（id `love`）合并进"我喜欢"。
- 冲突：已经有同 id 的歌单时，让用户选择覆盖或合并。
- 参考：lx 的 `src/screens/Home/Views/Setting/settings/Backup/actions.ts`、`src/utils/tools.ts` 里的 `handleReadFile`。

**F8 设置（最小集）**

- 音源管理（F1 的入口）
- 首选音质；是否允许自动换源
- 缓存：音频缓存上限，一键清理
- 显示：深色 / 浅色 / 跟随系统；中文字体（文楷 / 宋体）；减少动效
- 电池优化引导，避免后台播放被系统杀掉
- 关于：版本号，致谢 LX Music

### 3.2 P1：之后再做

- 下载到本地：选音质、文件命名规则，写入标签、封面和歌词
- 本地音乐：选目录扫描，读取标签和内嵌封面
- 定时停止：按时长，或者播完当前这首再停
- 桌面歌词悬浮窗
- 评论：热门评论和最新评论
- 屏蔽：不喜欢的歌曲或歌手不再播放
- 跨平台聚合搜索
- 歌词时间偏移调整
- 导出为 lx 兼容的 `.lxmc`，方便回迁
- 导入 lx 旧版格式（`playList`、`allData`、`playListPart`、`defautlList`，要用 `toNewMusicInfo` 转换）

### 3.3 不做

- 桌面端同步（以后单独设计）
- iOS、平板和横屏适配、多语言（只做简体中文）
- 主题商店（只有深色、浅色两套）
- 应用内检查更新
- 百度、虾米等已经失效的平台

## 4. 音源兼容契约

目标：用户现有的 LX 自定义源脚本，不改一行就能用。基准是 lx-music-mobile v1.9.2 的实现：自定义源 API 版本 `2.0.0`，`lx.env` 为 `mobile`。

### 4.1 脚本格式

脚本开头必须是 `/* */` 块注释，用 `@字段 值` 声明信息：

```js
/**
 * @name 示例音源
 * @description 示例描述
 * @version 1.0.0
 * @author someone
 * @homepage https://example.com
 */
```

| 字段 | 最大长度 |
|---|---|
| `name` | 24 |
| `description` | 36 |
| `author` | 56 |
| `homepage` | 1024 |
| `version` | 36 |

超长的截断并加 `...`。没有 `name` 时用 `user_api_` 加导入时间。没有开头注释的脚本拒绝导入。参考 lx `src/utils/data.ts` 的 `matchInfo` 和 `addUserApi`。

### 4.2 运行环境

- 每个音源跑在独立线程的 QuickJS 上下文里，不在 RN 的 JS 引擎里。同一时间只运行当前音源，切换时销毁旧上下文。
- QuickJS 库用 `wang.harlon.quickjs:wrapper-android`，和 lx 一致。
- 启动顺序：
  1. 在全局注册下表的原生函数
  2. 执行 preload 脚本：lx 的 `android/app/src/main/assets/script/user-api-preload.js`，原样复制
  3. 调用 `lx_setup(key, id, name, description, version, author, homepage, rawScript)`。`key` 每次启动随机生成，之后双向通信都要带上它
  4. 执行用户脚本。执行抛错时调用 `__lx_native__(key, '__run_error__')`，并把这个音源标为失败
- preload 会冻结全局对象，禁用 `eval` 和 `Function` 构造函数。这是兼容行为的一部分，不要去掉。

**宿主要注册的全局函数**（preload 在 `lx_setup` 时读取，然后从全局删除）：

| 函数 | 参数 | 作用 |
|---|---|---|
| `__lx_native_call__` | `(key, action, dataJson)` | 脚本发消息给宿主，action 见 §4.3 |
| `__lx_native_call__set_timeout` | `(id, ms)` | 定时器。到时调用 `__lx_native__(key, '__set_timeout__', id)` |
| `__lx_native_call__utils_str2b64` | `(str)` | UTF-8 字符串转 base64 |
| `__lx_native_call__utils_b642buf` | `(b64)` | base64 转字节，返回 JSON 数组字符串 |
| `__lx_native_call__utils_str2md5` | `(str)` | 入参已被 `encodeURIComponent`，先 URL 解码，再算 MD5 hex |
| `__lx_native_call__utils_aes_encrypt` | `(dataB64, keyB64, ivB64, mode)` | mode 为 `AES/CBC/PKCS7Padding` 或 `AES`（ECB 无填充），返回 base64 |
| `__lx_native_call__utils_rsa_encrypt` | `(dataB64, key, padding)` | 返回 base64 |

宿主调用脚本统一走 `__lx_native__(key, action, dataJson)`。实现细节以 lx 的 `android/app/src/main/java/cn/toside/music/mobile/userApi/QuickJS.java` 和同级的 `crypto/` 为准，比如 `b642buf` 返回的是 Java 有符号字节。

### 4.3 通信协议

**脚本 → 宿主**（`__lx_native_call__` 的 action）：

| action | 数据 | 宿主要做的 |
|---|---|---|
| `init` | `{ status, info, errorMessage }` | 脚本已调用 `lx.send('inited', ...)`。`status` 为 true 时 `info.sources` 是它支持的平台，每个平台有 `type: 'music'`、`actions`、`qualitys`，preload 已经按白名单过滤过。据此更新音源状态和各平台可用音质 |
| `request` | `{ requestKey, url, options }` | 脚本通过 `lx.request` 发起 HTTP 请求，由宿主代发，见 §4.4 |
| `cancelRequest` | `requestKey` | 取消上面那个请求 |
| `response` | `{ requestKey, status, result, errorMessage }` | 脚本对宿主一次 `request` 的应答 |
| `showUpdateAlert` | `{ log, updateUrl, name }` | 弹更新提示，每次运行最多一次 |

**宿主 → 脚本**（`__lx_native__` 的 action）：

| action | 数据 | 说明 |
|---|---|---|
| `request` | `{ requestKey, data: { source, action, info } }` | 让脚本取链 |
| `response` | `{ requestKey, error, response }` | 把 §4.4 代发请求的结果交回给脚本 |
| `__set_timeout__` | `id` | 定时器到期 |

**取链请求**：

```js
{ source: 'kw', action: 'musicUrl', info: { type: '320k', musicInfo } }
```

- 脚本返回 http(s) 链接，长度不超过 2048。preload 会校验返回值。
- 宿主等待超时 20 秒；切换音源时，把还没返回的请求全部置为失败。
- 对五个平台，preload 只开放 `musicUrl`。歌词和封面一律走曲库 SDK。

**`musicInfo` 必须是 lx 的旧格式。** 音源脚本会直接读里面的字段。转换规则见 lx `src/utils/index.ts` 的 `toOldMusicInfo`：

| 旧格式字段 | 来自新格式 | 适用平台 |
|---|---|---|
| `name`、`singer`、`source`、`interval` | 同名字段 | 全部 |
| `songmid` | `meta.songId` | 全部 |
| `albumName`、`albumId` | `meta.albumName`、`meta.albumId` | 全部 |
| `img` | `meta.picUrl` | 全部 |
| `types`、`_types` | `meta.qualitys`、`meta._qualitys` | 全部 |
| `typeUrl` | 固定为 `{}` | 全部 |
| `hash` | `meta.hash` | kg |
| `strMediaMid`、`albumMid`、`songId` | `meta.strMediaMid`、`meta.albumMid`、`meta.id` | tx |
| `copyrightId`、`lrcUrl`、`mrcUrl`、`trcUrl` | `meta` 同名字段 | mg |

所以内部的歌曲数据必须完整保留 SDK 返回的这些字段，一个都不能丢。

### 4.4 代发 HTTP

脚本里调用 `lx.request(url, { method, timeout, headers, body, form, formData, binary }, callback)` 时，preload 把请求转给宿主，由宿主发出：

- `timeout` 上限 60 秒，没给时默认 13 秒。
- 默认带一个桌面浏览器的 `User-Agent`，和 lx 一致。
- `form` 编码为 `application/x-www-form-urlencoded`；`body` 是对象时按 JSON 发送。
- 返回给脚本的结构是 `{ statusCode, statusMessage, headers, body }`。`body` 先尝试 `JSON.parse`，失败就保留原字符串；`binary: true` 时返回字节。
- 参考 lx `src/core/init/userApi/request.js` 和 `index.ts`。

### 4.5 兼容性验收

- 用户提供 2–3 个常用音源脚本，放在 `.local/sources/`，不进 git。全部能初始化成功、能取到链接。
- 有一个 Node 测试，用同一份 preload 跑这些脚本，检查 `inited` 和 `musicUrl` 的结果，见 TECH.md §7。

## 5. 取链流程

1. **选音质**：从首选音质开始往下找，按 `flac24bit → flac → 320k` 的顺序，取第一个同时满足"歌曲有这个音质"和"当前音源支持这个平台的这个音质"的。都不满足就用 `128k`。参考 lx `src/core/music/utils.ts` 的 `getPlayQuality`。
2. **查链接缓存**：命中且不是强制刷新，就直接用。
3. **调当前音源**的 `musicUrl`。
4. **换源**：失败了、允许换源、而且错误不是"请求过多"时，用"歌名 + 歌手"在其他平台搜索，按歌名、歌手、时长的匹配度排序（lx `musicSdk/index.js` 的 `findMusic`），依次取链。每个平台只试一次。
5. **缓存**：成功后，原歌曲和换源后找到的歌曲都缓存这个链接。
6. **提示**：换源成功时轻提示一下，比如"已从酷狗获取"。

歌词和封面也走同样的换源逻辑。参考 lx `src/core/music/online.ts`、`utils.ts`。

## 6. 数据模型

- **歌曲**：沿用 lx 新版 `MusicInfo`，定义见 lx `src/types/music.d.ts`。`meta` 原样保存，不做裁剪。
- **歌曲 id**：`${source}_${songId}`，比如 `kw_123456`。
- **格式转换**：SDK 返回旧格式，入库前用 `toNewMusicInfo` 转成新格式；交给音源时用 `toOldMusicInfo` 转回旧格式。旧数据的音质修正用 `fixNewMusicInfoQuality`。三个函数都在 lx `src/utils/index.ts`。
- **列表**："我喜欢"的 id 固定为 `love`；自建歌单的 id 随机生成；收藏的在线歌单额外记录 `source` 和 `sourceListId`，用于重新拉取。
- **存储**：歌单、歌曲、历史、各类缓存放 SQLite，设置放 MMKV，见 TECH.md。

## 7. 非功能要求

- **性能**：在用户自己的手机上，用 release 包测：
  - 上千首歌的列表滚动不掉帧
  - 动画跟上屏幕刷新率
  - 冷启动到能操作控制在 2 秒以内
- **稳定**：后台连续播放 1 小时以上不被系统杀掉（需要配合电池优化引导）。
- **隐私**：音源脚本、Cookie、歌单只存在本机。
