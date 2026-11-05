/**
 * 音源脚本信息解析（PRD §4.1）。行为和 lx `src/utils/data.ts` 的 matchInfo / addUserApi 一致。
 *
 * 脚本开头必须是 `/* *\/` 块注释，里面用 `@字段 值` 声明信息；超长截断并加 `...`。
 */

export const INFO_LIMITS = {
  name: 24,
  description: 36,
  author: 56,
  homepage: 1024,
  version: 36,
} as const;

export type ScriptInfo = Record<keyof typeof INFO_LIMITS, string>;

export class ScriptInfoError extends Error {
  constructor(message = '无效的音源脚本：开头缺少 /* */ 注释') {
    super(message);
    this.name = 'ScriptInfoError';
  }
}

const HEADER = /^\/\*[\S\s]+?\*\//;
const FIELD = /^\s?\*\s?@(\w+)\s(.+)$/;

/** 解析开头注释里的字段。没有开头注释时抛 ScriptInfoError */
export function parseScriptInfo(script: string): ScriptInfo {
  const header = HEADER.exec(script);
  if (!header) throw new ScriptInfoError();
  return matchInfo(header[0]);
}

export function matchInfo(comment: string): ScriptInfo {
  const found: Partial<Record<string, string>> = {};
  for (const line of comment.split(/\r?\n/)) {
    const m = FIELD.exec(line);
    if (!m) continue;
    const key = m[1] as string;
    if (!(key in INFO_LIMITS)) continue;
    found[key] = (m[2] ?? '').trim();
  }
  const out = {} as ScriptInfo;
  for (const [key, len] of Object.entries(INFO_LIMITS) as [keyof typeof INFO_LIMITS, number][]) {
    const v = found[key] ?? '';
    out[key] = v.length > len ? `${v.substring(0, len)}...` : v;
  }
  return out;
}

/** 导入时补全：没有名字时用 user_api_ 加导入时间；id 随机 */
export function newSourceInfo(script: string, now: Date = new Date()): ScriptInfo & { id: string } {
  const info = parseScriptInfo(script);
  return {
    ...info,
    name: info.name || `user_api_${formatTime(now)}`,
    id: `user_api_${Math.random().toString().substring(2, 5)}_${now.getTime()}`,
  };
}

function formatTime(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
