import { describe, expect, it } from '@jest/globals';

import { parseListInput } from '@/core/music/list-link';

describe('parseListInput', () => {
  it('纯 ID 按当前平台', () => {
    expect(parseListInput('  3778678 ', 'wy')).toEqual({ source: 'wy', id: '3778678' });
    expect(parseListInput('123', 'kw')).toEqual({ source: 'kw', id: '123' });
  });

  it('按域名判断平台，不看当前选中的', () => {
    const cases = [
      ['https://music.163.com/playlist?id=1', 'wy'],
      ['https://163cn.tv/abc', 'wy'],
      ['https://y.qq.com/n/ryqq/playlist/1', 'tx'],
      ['https://www.kugou.com/yy/special/single/1.html', 'kg'],
      ['https://kuwo.cn/playlist_detail/1', 'kw'],
      ['https://music.migu.cn/v5/#/playlist?playlistId=1', 'mg'],
    ] as const;
    for (const [url, source] of cases) expect(parseListInput(url, 'kw')).toEqual({ source, id: url });
  });

  it('从分享文字里取出链接，去掉后面的中文', () => {
    expect(parseListInput('分享小明创建的歌单《夜行》: https://music.163.com/playlist?id=9 (@网易云音乐)', 'kw')).toEqual({
      source: 'wy',
      id: 'https://music.163.com/playlist?id=9',
    });
    expect(parseListInput('听听这个https://y.qq.com/n/ryqq/playlist/7，很好听', 'wy')).toEqual({ source: 'tx', id: 'https://y.qq.com/n/ryqq/playlist/7' });
  });

  it('不认识的域名按当前平台，交给 SDK 去跳转解析', () => {
    expect(parseListInput('https://t.cn/abc', 'wy')).toEqual({ source: 'wy', id: 'https://t.cn/abc' });
  });

  it('域名只是碰巧包含平台名时不算', () => {
    expect(parseListInput('https://fakeqq.com/1', 'wy')?.source).toBe('wy');
  });

  it('没有链接、又带空格的文字打不开', () => {
    expect(parseListInput('', 'wy')).toBeNull();
    expect(parseListInput('   ', 'wy')).toBeNull();
    expect(parseListInput('一段 没有链接 的话', 'wy')).toBeNull();
  });
});
