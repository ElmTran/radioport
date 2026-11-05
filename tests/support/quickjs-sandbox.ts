/**
 * Node 测试用的音源沙箱：quickjs-emscripten。行为对照 lx 的 QuickJS.java。
 * 脚本只在 QuickJS 里执行，不会进入 Node 的 JS 引擎。
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { newQuickJSWASMModuleFromVariant, type QuickJSContext, type QuickJSHandle, type QuickJSRuntime, type QuickJSWASMModule } from 'quickjs-emscripten-core';

import { getPlatform } from '@/core/platform';
import { createNativeUtils } from '@/core/source/native-utils';
import type { SandboxCallbacks, SandboxStartParams, SourceSandbox } from '@/core/source/sandbox';

/**
 * quickjs-emscripten 默认用动态 import 加载 wasm 变体，在 Jest（CommonJS）里不能用，
 * 这里改成 require 构造同一个 release-sync 变体。
 */
let modulePromise: Promise<QuickJSWASMModule> | null = null;
function loadQuickJS(): Promise<QuickJSWASMModule> {
  modulePromise ??= newQuickJSWASMModuleFromVariant({
    type: 'sync',
    importFFI: async () => require('@jitl/quickjs-wasmfile-release-sync/ffi').QuickJSFFI,
    importModuleLoader: async () => require('@jitl/quickjs-wasmfile-release-sync/emscripten-module'),
  } as Parameters<typeof newQuickJSWASMModuleFromVariant>[0]);
  return modulePromise;
}

export const PRELOAD_PATH = join(__dirname, '../../modules/lx-native/android/src/main/assets/script/user-api-preload.js');

export class QuickJSSandbox implements SourceSandbox {
  private rt: QuickJSRuntime | null = null;
  private vm: QuickJSContext | null = null;
  private key = '';
  private timers = new Set<ReturnType<typeof setTimeout>>();

  async start(p: SandboxStartParams, cb: SandboxCallbacks): Promise<string> {
    const QuickJS = await loadQuickJS();
    const rt = QuickJS.newRuntime();
    rt.setMemoryLimit(64 * 1024 * 1024);
    rt.setMaxStackSize(1024 * 1024);
    const vm = rt.newContext();
    this.rt = rt;
    this.vm = vm;
    this.key = p.key;

    const utils = createNativeUtils(getPlatform().crypto, (m) => cb.onLog('error', m));
    const str = (h: QuickJSHandle | undefined) => (h ? vm.getString(h) : '');
    const fn = (name: string, impl: (...args: QuickJSHandle[]) => QuickJSHandle | undefined) => {
      const h = vm.newFunction(name, impl);
      vm.setProp(vm.global, name, h);
      h.dispose();
    };

    // console（lx 的 Console.java 转发到日志）
    const consoleObj = vm.newObject();
    for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
      const h = vm.newFunction(level, (...args) => {
        cb.onLog(level === 'debug' ? 'log' : level, args.map((a) => stringify(vm.dump(a))).join(' '));
        return undefined;
      });
      vm.setProp(consoleObj, level, h);
      h.dispose();
    }
    vm.setProp(vm.global, 'console', consoleObj);
    consoleObj.dispose();

    fn('__lx_native_call__', (k, action, data) => {
      if (str(k) === this.key) {
        const a = str(action);
        const d = data && vm.typeof(data) === 'string' ? vm.getString(data) : '';
        // 异步回调，避免宿主在脚本调用栈里重入 VM（Java 版通过 Handler 投递）
        setImmediate(() => this.vm && cb.onCall(a, d));
      }
      return undefined;
    });
    fn('__lx_native_call__set_timeout', (id, ms) => {
      const idv = vm.getNumber(id!);
      const t = setTimeout(() => {
        this.timers.delete(t);
        this.send('__set_timeout__', String(idv));
      }, Math.max(0, vm.getNumber(ms!) | 0));
      this.timers.add(t);
      return undefined;
    });
    fn('__lx_native_call__utils_str2b64', (a) => vm.newString(utils.str2b64(str(a))));
    fn('__lx_native_call__utils_b642buf', (a) => vm.newString(utils.b642buf(str(a))));
    fn('__lx_native_call__utils_str2md5', (a) => vm.newString(utils.str2md5(str(a))));
    fn('__lx_native_call__utils_aes_encrypt', (d, k, iv, m) => vm.newString(utils.aesEncrypt(str(d), str(k), str(iv), str(m))));
    fn('__lx_native_call__utils_rsa_encrypt', (d, k, pad) => vm.newString(utils.rsaEncrypt(str(d), str(k), str(pad))));

    const preload = readFileSync(PRELOAD_PATH, 'utf8');
    const pre = this.eval(preload, 'user-api-preload.js');
    if (pre) return `preload 执行失败：${pre}`;

    const setup = vm.getProp(vm.global, 'lx_setup');
    const args = [p.key, p.id, p.name, p.description, p.version, p.author, p.homepage, p.script].map((s) => vm.newString(s));
    const r = vm.callFunction(setup, vm.undefined, ...args);
    args.forEach((a) => a.dispose());
    setup.dispose();
    if (r.error) {
      const msg = errorMessage(vm.dump(r.error));
      r.error.dispose();
      return `lx_setup 失败：${msg}`;
    }
    r.value.dispose();
    this.pump();

    const err = this.eval(p.script, 'user-script.js');
    if (err) {
      this.send('__run_error__');
      return err;
    }
    return '';
  }

  send(action: string, data?: string): void {
    const vm = this.vm;
    if (!vm) return;
    const f = vm.getProp(vm.global, '__lx_native__');
    const args = [vm.newString(this.key), vm.newString(action)];
    if (data !== undefined) args.push(vm.newString(data));
    const r = vm.callFunction(f, vm.undefined, ...args);
    args.forEach((a) => a.dispose());
    f.dispose();
    if (r.error) r.error.dispose();
    else r.value.dispose();
    this.pump();
  }

  destroy(): void {
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
    const vm = this.vm;
    const rt = this.rt;
    this.vm = null;
    this.rt = null;
    try {
      vm?.dispose();
      rt?.dispose();
    } catch {
      // 上下文里还有没释放的对象时 quickjs-emscripten 会断言失败；测试里忽略
    }
  }

  /** 执行一段代码并跑完 Promise 任务队列。出错时返回错误信息 */
  private eval(code: string, filename: string): string {
    const vm = this.vm!;
    const r = vm.evalCode(code, filename);
    if (r.error) {
      const msg = errorMessage(vm.dump(r.error));
      r.error.dispose();
      return msg;
    }
    r.value.dispose();
    this.pump();
    return '';
  }

  private pump(): void {
    const rt = this.rt;
    if (!rt) return;
    for (;;) {
      const r = rt.executePendingJobs();
      if (r.error) {
        r.error.dispose();
        continue;
      }
      if (r.value === 0) break;
    }
  }
}

function errorMessage(e: unknown): string {
  if (e && typeof e === 'object' && 'message' in e) return String((e as { message: unknown }).message);
  return String(e);
}

function stringify(v: unknown): string {
  if (typeof v === 'string') return v;
  try {
    return JSON.stringify(v);
  } catch {
    return String(v);
  }
}
