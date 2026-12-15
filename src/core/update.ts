import { getPlatform } from './platform';

const REPO = 'ElmTran/radioport';
const LAST_CHECK = 'appUpdate.lastCheck';
const DAY = 24 * 60 * 60 * 1000;

export type AppUpdate = { version: string; url: string; size: number; sha256: string };

/** 与 Android versionCode 一致，只接受正式版。 */
function versionCode(version: string): number {
  const match = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d?)\.(0|[1-9]\d?)$/.exec(version);
  if (!match) throw new Error('版本号无效');
  return Number(match[1]) * 10000 + Number(match[2]) * 100 + Number(match[3]);
}

/** 自动检查每天至多成功一次；手动检查不受限制。 */
export async function checkAppUpdate(manual: boolean): Promise<AppUpdate | null> {
  const { storage, appVersion, http } = getPlatform();
  const elapsed = Date.now() - Number(storage.get(LAST_CHECK));
  if (!manual && elapsed >= 0 && elapsed < DAY) return null;

  const response = await http.request({
    url: `https://api.github.com/repos/${REPO}/releases/latest`,
    headers: { accept: 'application/vnd.github+json', 'user-agent': `Radioport/${appVersion}` },
    timeout: 10000,
  });
  if (response.statusCode !== 200 || typeof response.body !== 'string') throw new Error('检查更新失败');
  const release = JSON.parse(response.body);
  if (release.draft || release.prerelease || !release.tag_name?.startsWith('v')) throw new Error('不是正式版本');
  const version = release.tag_name.slice(1);
  let update: AppUpdate | null = null;
  if (versionCode(version) > versionCode(appVersion)) {
    const name = `radioport-v${version}.apk`;
    const asset = release.assets.find((item: { name: string }) => item.name === name);
    const sha256 = /^sha256:([a-f0-9]{64})$/.exec(asset?.digest)?.[1];
    if (!sha256 || !Number.isSafeInteger(asset.size) || asset.size <= 0) throw new Error('安装包信息不完整');
    // 不使用远端提供的任意下载地址，只下载本仓库、对应标签下的正式 APK。
    update = { version, url: `https://github.com/${REPO}/releases/download/v${version}/${name}`, size: asset.size, sha256 };
  }
  storage.set(LAST_CHECK, String(Date.now()));
  return update;
}
