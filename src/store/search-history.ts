/** 搜索历史（PRD F2）：最近 20 条，存在本机（MMKV） */
import { create } from 'zustand';

import { getPlatform } from '@/core/platform';
import { ensurePlatform } from '@/platform';

const KEY = 'search.history';
const LIMIT = 20;

function read(): string[] {
  ensurePlatform();
  try {
    const v = JSON.parse(getPlatform().storage.get(KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function write(list: string[]) {
  getPlatform().storage.set(KEY, JSON.stringify(list));
}

type History = { list: string[]; add(term: string): void; clear(): void };

export const useSearchHistory = create<History>((set, get) => ({
  list: read(),
  add(term) {
    const list = [term, ...get().list.filter((x) => x !== term)].slice(0, LIMIT);
    write(list);
    set({ list });
  },
  clear() {
    write([]);
    set({ list: [] });
  },
}));
