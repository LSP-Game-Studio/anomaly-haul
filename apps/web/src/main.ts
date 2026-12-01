// 异常回收局的入口（index.html）。一张画布，界面全部由显卡画。
// 启动：WebGPU 在不在 → 渲染器 → @haul/game 的 Game（局外 → 潜入 → 结算……）→ 前几帧画完 → window.__ready。
// 起不来（没有 WebGPU、渲染器报错）时显示 index.html 里那一页 DOM——这是唯一允许的 DOM 回退。
// 存档：localStorage（anomaly-haul.meta）；读不了就放内存里。调试：window.__game（见 packages/game/src/game.ts 的 GameApi）。
import { Renderer, WebGpuUnavailableError, createFrameLoop, createGpuContext } from '@dream/engine';
import { Game } from '@haul/game';
import type { GameApi, KeyValue } from '@haul/game';

declare global {
  interface Window {
    __ready?: boolean;
    __error?: string;
    __game?: GameApi;
  }
}

function fail(title: string, text: string, detail = ''): void {
  const box = document.getElementById('fallback')!;
  document.getElementById('fallback-title')!.textContent = title;
  document.getElementById('fallback-text')!.textContent = text;
  document.getElementById('fallback-detail')!.textContent = detail;
  box.classList.add('on');
  (document.getElementById('view') as HTMLCanvasElement).style.display = 'none';
  window.__error = `${title}：${text}${detail ? `\n${detail}` : ''}`;
}

/** localStorage；用不了（隐私模式、被禁）就放在内存里 */
function browserKv(): KeyValue {
  try {
    const k = '__haul_probe';
    window.localStorage.setItem(k, '1');
    window.localStorage.removeItem(k);
    return window.localStorage;
  } catch {
    const m = new Map<string, string>();
    return { getItem: (key) => m.get(key) ?? null, setItem: (key, v) => void m.set(key, v) };
  }
}

async function boot(): Promise<void> {
  const canvas = document.getElementById('view') as HTMLCanvasElement;
  let renderer: Renderer;
  try {
    const gpu = await createGpuContext(canvas);
    renderer = await Renderer.create(gpu, {
      autoResize: true,
      onError: (m) => {
        console.error(m);
        window.__error ??= m;
      },
    });
  } catch (e) {
    if (e instanceof WebGpuUnavailableError) fail('这个浏览器没有 WebGPU', '请用新版的 Chrome / Edge（桌面）打开。', String(e.message));
    else fail('渲染器起不来', '显卡或驱动可能不支持。', String(e));
    return;
  }
  const game = await Game.create({ renderer, canvas, kv: browserKv(), params: new URLSearchParams(location.search) });
  window.__game = game.api();
  const loop = createFrameLoop((clock) => game.frame(clock));
  loop.start();
  canvas.focus();
  // 画完头几帧才算准备好（截图自检等这个标志）
  const wait = (): void => {
    if (game.framesDrawn >= 3) window.__ready = true;
    else requestAnimationFrame(wait);
  };
  wait();
}

boot().catch((e) => fail('启动失败', '打开控制台看详细的报错。', String(e instanceof Error ? (e.stack ?? e.message) : e)));
