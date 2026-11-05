/**
 * 真实音源测试用的样例歌曲（lx 旧格式，音源脚本读的就是这个）。
 * id 在 2026-11-05 从各平台公开搜索接口查到。平台下架后换一首即可。
 */
import type { OldMusicInfo } from '@/core/music/convert';

const types = (list: [string, string][]) => ({
  types: list.map(([type, size]) => ({ type, size })),
  _types: Object.fromEntries(list.map(([type, size]) => [type, { size }])),
});

export const SAMPLE_MUSIC: Record<string, OldMusicInfo> = {
  kw: {
    name: '富士山下',
    singer: '陈奕迅',
    source: 'kw',
    songmid: '28423286',
    interval: '04:19',
    albumName: "What's Going On...?",
    albumId: '9665399',
    img: '',
    typeUrl: {},
    ...types([
      ['128k', '3.96M'],
      ['320k', '9.89M'],
      ['flac', '26.62M'],
    ]),
  },
  kg: {
    name: '富士山下',
    singer: '陈奕迅',
    source: 'kg',
    songmid: '149787',
    hash: '0433F1A94FA162B20FB8AE576A951D6B',
    interval: '04:19',
    albumName: "What's Going On...? (Remastered 2019)",
    albumId: '976404',
    img: '',
    typeUrl: {},
    types: [
      { type: '128k', size: null, hash: '0433F1A94FA162B20FB8AE576A951D6B' },
      { type: '320k', size: null, hash: '4C2A1E8AB2FA1AA0A55B8C05CFBF7152' },
      { type: 'flac', size: null, hash: '81E57867295FFC99208142B60628167F' },
    ],
    _types: {
      '128k': { size: null, hash: '0433F1A94FA162B20FB8AE576A951D6B' },
      '320k': { size: null, hash: '4C2A1E8AB2FA1AA0A55B8C05CFBF7152' },
      flac: { size: null, hash: '81E57867295FFC99208142B60628167F' },
    },
  },
  tx: {
    name: '晴天',
    singer: '周杰伦',
    source: 'tx',
    songmid: '0039MnYb0qxYhV',
    songId: 97773,
    strMediaMid: '0039MnYb0qxYhV',
    albumMid: '000MkMni19ClKG',
    interval: '04:29',
    albumName: '叶惠美',
    albumId: 8220,
    img: '',
    typeUrl: {},
    ...types([
      ['128k', '4.1M'],
      ['320k', '10.3M'],
      ['flac', '30.2M'],
    ]),
  },
  wy: {
    name: '富士山下',
    singer: '陈奕迅',
    source: 'wy',
    songmid: 65766,
    interval: '04:18',
    albumName: "What's Going On…?",
    albumId: 6451,
    img: '',
    typeUrl: {},
    ...types([
      ['128k', '3.9M'],
      ['320k', '9.8M'],
    ]),
  },
  mg: {
    name: '夜空中最亮的星',
    singer: '逃跑计划',
    source: 'mg',
    songmid: '6005861N9ND',
    copyrightId: '6005861N9ND',
    interval: '04:12',
    albumName: '世界',
    albumId: '1000022226',
    img: '',
    typeUrl: {},
    ...types([
      ['128k', '3.8M'],
      ['320k', '9.6M'],
    ]),
  },
};
