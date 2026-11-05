import { describe, expect, it } from '@jest/globals';

import { matchInfo, newSourceInfo, parseScriptInfo, ScriptInfoError } from '@/core/source/script-info';

import cases from '../fixtures/script-info.json';

describe('matchInfo（对照 lx）', () => {
  cases.forEach((c, i) => {
    it(`用例 ${i + 1}`, () => {
      expect(matchInfo(c.input)).toEqual(c.expected);
    });
  });
});

describe('parseScriptInfo', () => {
  it('没有开头注释时拒绝导入', () => {
    expect(() => parseScriptInfo('const a = 1')).toThrow(ScriptInfoError);
    expect(() => parseScriptInfo('// @name x\nconst a = 1')).toThrow(ScriptInfoError);
  });

  it('只读第一个块注释', () => {
    const s = '/*\n * @name 甲\n */\n/*\n * @name 乙\n */';
    expect(parseScriptInfo(s).name).toBe('甲');
  });
});

describe('newSourceInfo', () => {
  it('没有名字时用 user_api_ 加导入时间', () => {
    const info = newSourceInfo('/*\n * @version 1\n */', new Date(2026, 10, 5, 9, 3));
    expect(info.name).toBe('user_api_2026-11-05 09:03');
    expect(info.id).toMatch(/^user_api_\d{1,3}_\d+$/);
  });
});
