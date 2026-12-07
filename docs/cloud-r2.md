# Cloudflare R2 音频转存架构与协议（v1）

本文档定义 Radioport 使用 Cloudflare R2 作为个人云端音频缓存的存储结构、签名规范、同步协议与转存策略。该协议与界面和运行平台解耦，Android 客户端与未来的桌面客户端共用同一套格式。

## 1. 设计目标与边界

- **目标**：解决第三方音源不稳定、链接中途过期、换设备重听依赖音源等问题。把播过且校验完整的音频自动转存到个人 R2 私有存储桶，后续播放优先命中本地缓存或 R2，不再依赖原音源。
- **定位**：个人自用，零后端服务。客户端直接通过 S3 兼容 API（AWS Signature Version 4）读写自己的 R2 私有桶，无需部署 Worker 或配置 Wrangler。
- **范围与音质**：能拿到的音质都转存，不再限制在 320K。个人自用、曲目量不大，无损文件大一些也接受，按「存下来比重新取链更稳」取舍。
  - 首选 `320k` 时，播放与转存 1:1 对齐，零二次请求、零转码。
  - 音源只给 `128k` 时先存 `128k`；后续拿到更高音质（`320k`、`flac`、`flac24bit`、`spatial`、`hires`）时原地覆盖升级，音质变低时不覆盖。
  - 对象体积门槛仍是 200 KB，试听片段、广告照旧被拦下。
  - 10 GB 免费额度按 320K 每首约 8–10 MB 算能存一千多首；无损（`flac` 约 30 MB、`flac24bit` 约 60 MB）会明显占空间，需要时用设置页的「清理」或直接删 R2 上的对象。

## 2. 桶目录结构（v1）

所有路径均带版本号前缀，便于未来平滑演进：

```text
<bucket>/
├── audio/v1/<canonicalId>         # 音频文件实体（Content-Type 写入对象头）
├── meta/v1/catalog.json           # 云端音频索引与换源别名映射
└── meta/v1/library.json           # 预留：后续歌单与「我喜欢」跨端同步
```

### 2.1 对象命名与去重

- `<canonicalId>` 为实际提供音频的那首歌的规范 ID（即 `MusicInfo.id`，例如 `<source>_<songId>`）。
- 音频对象不按后缀区分路径，实际容器类型通过 `Content-Type`（如 `audio/mpeg`、`audio/mp4`）和 `catalog.json` 的 `mime` 字段记录。
- 播放歌曲 A 时如果自动换源到歌曲 B，音频以 B 的 ID 存入 `audio/v1/<B>`，并在 `catalog.json` 的 `alias` 中记录 `A -> B`，避免同一首歌在 R2 重复存放。

## 3. 索引格式：`meta/v1/catalog.json`

```json
{
  "version": 1,
  "updatedAt": 1796083200000,
  "objects": {
    "s1_10001": {
      "quality": "320k",
      "mime": "audio/mpeg",
      "size": 8912340,
      "durationMs": 235000,
      "uploadedAt": 1796083100000
    }
  },
  "alias": {
    "s2_20002": {
      "target": "s1_10001",
      "updatedAt": 1796083150000
    }
  },
  "tombstones": {
    "s1_99999": 1796080000000
  }
}
```

### 3.1 字段说明

- `version`：固定为 `1`。
- `updatedAt`：文档最后修改的毫秒时间戳。
- `objects`：键为 `canonicalId`，记录已存在于 `audio/v1/<canonicalId>` 的音频实体元数据。
- `alias`：键为源歌曲 `songId`，值为 `{ target, updatedAt }`，用于将换源后的歌曲映射到同一个音频实体。
- `tombstones`：键为 `canonicalId` 或 `songId`，值为删除时的毫秒时间戳，防止多端同步时把已删除条目复活。

### 3.2 多端并发合并（ETag + LWW）

客户端不依赖后端数据库，使用 S3 条件请求保证多端并发安全：

1. **拉取**：发送 `GET meta/v1/catalog.json`，若本地存有上次的 `ETag` 则附带 `If-None-Match`。返回 `304 Not Modified` 时跳过解析；返回 `404` 视为首次初始化（空索引）。
2. **合并**：按 LWW（Last-Write-Wins）规则合并本地与远端文档：
   - `tombstones`：同名取较大的时间戳。
   - `objects`：若某条目的 `uploadedAt <= tombstones[id]` 则剔除；两端都存在时取 `uploadedAt` 较新者，时间戳相同则优先高音质（`320k` > `128k`）。
   - `alias`：两端都存在时取 `updatedAt` 较新者；若目标已被删除或不在 `objects` 中可保留或延迟清理。
3. **写回**：将合并后的 JSON 带 `If-Match: <lastEtag>`（首次创建时不带）`PUT` 回 `meta/v1/catalog.json`。
   - 返回 `200`：保存新的 `ETag`，清空本地脏标记。
   - 返回 `412 Precondition Failed`：说明其他设备刚更新过，重新执行「拉取 → 合并 → 写回」，最多重试 3 次。
4. **防抖**：连续上传多首歌时，本地 SQLite 立即写入生效，远端 `catalog.json` 延迟 10 秒防抖合并上传。

## 4. S3 API 签名规范（AWS SigV4）

- **Endpoint**：`https://<accountId>.r2.cloudflarestorage.com`（Path-Style：`/<bucket>/<key>`）。
- **Region**：`auto`；**Service**：`s3`。
- **Payload Hash**：
  - `GET` / `HEAD` / `DELETE`：空字符串 SHA-256（`e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855`）。
  - `PUT`（JSON 索引）：对 UTF-8 字节计算真实 SHA-256。
  - **预签名 URL（Presigned GET / PUT）**：使用 `UNSIGNED-PAYLOAD`，`X-Amz-SignedHeaders=host`。
- **有效期**：
  - 播放用的 Presigned GET URL：1 小时（3600 秒），本地直接计算，零额外网络 RTT。
  - 原生流式上传用的 Presigned PUT URL：15 分钟（900 秒）。

## 5. 播放三级解析与异步转存流程

### 5.1 读路径（L1 → L2 → L3）

1. **L1 本地 `SimpleCache`**：检查 `AudioCache.isCached(cacheKey)`。命中时直接使用本地占位 URI `radioport-cache://<cacheKey>` 交给 Media3 播放，不再依赖本地缓存的第三方链接。
2. **L2 云端 R2**：查询本地 SQLite 镜像表（`cloud_object` / `cloud_alias`）。命中后本地生成 Presigned GET URL 交给 Media3，同时携带 `cacheKey` 边播边回填本地缓存。若播放 R2 返回 HTTP 404，自动移除该条失效索引并降级到 L3。
3. **L3 第三方音源**：走现有取链与自动换源流程。播放开始后，原生侧并行启动 `CacheWriter` 将整首音频顺序拉入 `SimpleCache`。

### 5.2 写路径（转存四道闸门）

为避免试听片段、残缺文件或手滑误点污染云端桶，音频必须同时通过以下校验才进入持久化上传队列：

1. **完整落盘**：`AudioCache.isCached(cacheKey)` 为真（已获知总字节数且 `[0, length)` 全部在缓存中）。
2. **非试听片段**：将播放器解码出的真实时长 `actualDurationMs` 与歌曲元数据 `interval` 比对。若预期时长 ≥ 90 秒，但真实时长 ≤ 65 秒且低于预期 75%（或预期 ≥ 120 秒且真实时长低于 60%），判定为试听片段，拒绝上传。
3. **有效收听**：实际收听满 20 秒、自然播完，或歌曲属于任意本地歌单 / 我喜欢。
4. **音质与体积**：音质为 `128k` 或 `320k`，且缓存文件大小 ≥ 200 KB（避免把错误 HTML 页面上传）。

### 5.3 零拷贝流式上传与队列策略

- **原生流式 PUT**：JS 侧仅生成 Presigned PUT URL 与请求头，由 Android 原生模块从 `SimpleCache` 以 64 KB 分块直接流式写入 `HttpURLConnection`（固定长度 `setFixedLengthStreamingMode`），音频字节不经过 JS 内存。
- **串行与网络约束**：上传队列持久化在 SQLite `upload_queue` 中，严格串行（并发 = 1）。默认仅在不计费网络（Wi-Fi）下自动上传，可在设置中开启「允许移动网络上传」。
- **容错与淘汰**：等待上传期间如果文件已被本地 `SimpleCache` 的 LRU 淘汰，直接丢弃该队列任务（不报错，下次重播再入队）；网络错误按指数退避重试（30 秒 → 2 分钟 → 10 分钟），超过 3 次标记为失败，支持在设置页一键重试。

## 6. Cloudflare R2 配置步骤

无需安装 Wrangler 或部署 Worker，只需在 Cloudflare 控制台完成两步：

1. **创建私有桶**：进入 **R2 Object Storage → Create bucket**，新建一个专用桶（例如 `radioport-audio`），保持默认的私有访问状态（不要开启 `r2.dev` 公开链接）。
2. **创建桶级 API Token**：回到 **R2 Object Storage** 总览页（不是单个桶的 Settings 页），点右上角 **API → Manage API tokens → Create API token**：
   - 权限选择 **Object Read & Write**。
   - **Specify bucket(s)** 仅勾选新建的专用桶，与账号下其他桶完全隔离。
   - 创建后复制 **Access Key ID** 和 **Secret Access Key**（不是最上面的 Token value）。Account ID 就是桶设置页 S3 API 地址里 `r2.cloudflarestorage.com` 前面那一段。
   - 填进 `.local/r2.json` 后运行 `npm run r2:qr`，用手机扫码导入（见第 7 节），或在 App 的「设置 → 云端转存」里手动填写并点「测试连接」。

### 端到端联网测试（可选）

开发时可将上述四个字段写入 `.local/r2.json`（该目录已 gitignore），运行 `RADIOPORT_E2E=1 npx jest tests/e2e/r2.test.ts` 对真实桶做签名、上传、预签名读取、ETag 并发冲突与清理的端到端校验。

## 7. 多台设备共用一个桶

所有设备填同一个 Account ID 和 Bucket 即可共用音频；密钥可以共用一对，也可以每台设备单独签发一对仅限该桶的 Token（丢了哪台只吊销那一对）。

### 7.1 配置二维码

为了不在手机上手输 64 位的 Secret，配置可以用二维码传：

- 格式：`RADIOPORT-R2:` + JSON `{ "v": 1, "accountId", "bucket", "accessKeyId", "secretAccessKey", "endpoint"? }`，编解码在 `src/core/cloud/share.ts`。
- **第一台设备**：在电脑上运行 `npm run r2:qr`，读取 `.local/r2.json` 在终端里显示二维码。
- **之后的设备**：在已配置好的手机上点「设置 · 云端转存 · 分享配置」显示二维码，另一台点「扫码导入」。
- 扫码后先测试连接，通过才保存；失败时只填进输入框，方便检查。
- 二维码里有完整的密钥，拿到就能读写整个桶：只在需要时显示，不要截图外发。

### 7.2 索引何时同步

本地写入立即生效。和远端 `meta/v1/catalog.json` 同步的时机：

- App 启动、打开云端转存开关、手动点「同步索引」时。
- 本机上传完成后 10 秒（防抖，合并连续上传）。
- App 从后台切回前台时，距上次成功同步超过 5 分钟才同步（`syncIfStale`），避免来回切换时频繁请求。

另一台设备刚上传的歌，本机在下一次同步之后才能直接从云端播放；在那之前本机如果也播完这首，会再上传一次到同一个对象路径（覆盖，不占额外空间）。

### 7.3 不同步的内容

目前只共享音频和 `catalog.json`。歌单、「我喜欢」和最近播放仍只存在各自设备上，`meta/v1/library.json` 为后续歌单同步预留。
