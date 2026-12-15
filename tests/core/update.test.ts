import { describe, expect, it, jest } from '@jest/globals';

import { setPlatform, type Http } from '@/core/platform';
import { checkAppUpdate } from '@/core/update';
import { createNodePlatform } from '../support/node-platform';

const sha256 = 'ab'.repeat(32);
const asset = { name: 'radioport-v1.10.0.apk', size: 77082694, digest: `sha256:${sha256}` };
const release = { tag_name: 'v1.10.0', assets: [{ name: `${asset.name}.sha256` }, asset] };

function setup(body: unknown, statusCode = 200) {
  const request = jest.fn<Http['request']>(async ({ url }) => ({ statusCode, url, headers: {}, statusMessage: '', body: JSON.stringify(body) }));
  const platform = createNodePlatform({ appVersion: '1.9.9', http: { request } });
  setPlatform(platform);
  return { request, storage: platform.storage };
}

describe('应用内更新', () => {
  it('按数字比较版本，只取对应正式 APK，并固定下载来源', async () => {
    const { request } = setup({ ...release, assets: [...release.assets.slice(0, 1), { ...asset, browser_download_url: 'file:///tmp/other' }] });
    await expect(checkAppUpdate(false)).resolves.toEqual({
      version: '1.10.0', size: asset.size, sha256,
      url: 'https://github.com/ElmTran/radioport/releases/download/v1.10.0/radioport-v1.10.0.apk',
    });
    expect(request.mock.calls[0]?.[0].url).toBe('https://api.github.com/repos/ElmTran/radioport/releases/latest');
  });

  it.each(['v1.9.9', 'v1.9.8', 'v1.2.10'])('同版或旧版 %s 不提示', async (tag_name) => {
    setup({ tag_name });
    await expect(checkAppUpdate(true)).resolves.toBeNull();
  });

  it.each([
    { ...release, prerelease: true }, { ...release, draft: true }, { ...release, tag_name: 'v1.10.0-beta' },
    { ...release, assets: [] }, { ...release, assets: [{ ...asset, digest: 'sha256:bad' }] },
    { ...release, assets: [{ ...asset, size: 0 }] }, { ...release, tag_name: 'v1.10.0/other' },
  ])('拒绝非正式版本和不完整的安装包信息 %#', async (body) => {
    setup(body);
    await expect(checkAppUpdate(true)).rejects.toThrow();
  });

  it('自动检查成功后一天内不重复，手动检查不受限', async () => {
    const { request, storage } = setup(release);
    await checkAppUpdate(false);
    await expect(checkAppUpdate(false)).resolves.toBeNull();
    expect(request).toHaveBeenCalledTimes(1);
    await checkAppUpdate(true);
    expect(request).toHaveBeenCalledTimes(2);
    storage.set('appUpdate.lastCheck', String(Date.now() - 86400000));
    await checkAppUpdate(false);
    expect(request).toHaveBeenCalledTimes(3);
  });

  it('网络失败不会挡住下一次检查', async () => {
    const { request } = setup({}, 403);
    await expect(checkAppUpdate(false)).rejects.toThrow();
    await expect(checkAppUpdate(false)).rejects.toThrow();
    expect(request).toHaveBeenCalledTimes(2);
  });
});
