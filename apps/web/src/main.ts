// 异常回收局的入口（index.html）。一张画布，界面全部由显卡画。
// 启动：WebGPU 在不在 → 渲染器 → @haul/game 的 Game（局外 → 潜入 → 结算……）→ 前几帧画完 → window.__ready。
// 起不来（没有 WebGPU、渲染器报错）时显示 index.html 里那一页 DOM——这是唯一允许的 DOM 回退。
// 存档：localStorage（anomaly-haul.meta）；读不了就放内存里。调试：window.__game（见 packages/game/src/game.ts 的 GameApi）。
// 语言：?lang= → localStorage 的 lsp-lang → 浏览器偏好 → en。局外右下的换语言按钮存下选择、换掉地址里的 lang 重新载入。
// 定格截图：?t=秒（固定步长走到 t 停住）；配 ?raid=1 / ?stress=N（见 game.ts 文件头）截局内画面。
// 画质档：桌面不动；手机、平板自动降档。?q=low|mid|high 强制某一档（还有 sr= rt= dr=0，见引擎的 quality.ts）；当前档在 __game.state().quality。
import type { BuildInfo } from '@dream/buildinfo';
import { mountBuildBadge } from '@dream/buildinfo/badge';
import { Renderer, WebGpuUnavailableError, createClock, createFrameLoop, createGpuContext } from '@dream/engine';
import { language, languageUrl, missing, pickLanguage, setLanguage, t } from '@dream/i18n';
import { Game, otherLanguage } from '@haul/game';
import type { GameApi, KeyValue } from '@haul/game';
import en from '../../../locales/en.json';

declare global {
  interface Window {
    __ready?: boolean;
    __error?: string;
    __game?: GameApi;
    __i18n?: { language: () => string; missing: () => string[] };
  }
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

const kv = browserKv();
const params = new URLSearchParams(location.search);
const LANGUAGES = ['zh', 'en'];
const lang = pickLanguage({
  search: location.search,
  stored: kv.getItem('lsp-lang'),
  preferred: navigator.languages,
  supported: LANGUAGES,
  fallback: 'en',
});
if (params.has('lang')) {
  try {
    kv.setItem('lsp-lang', lang);
  } catch {
    // 存不了就不存
  }
}
setLanguage(lang, { en });
window.__i18n = { language, missing };
document.documentElement.lang = lang === 'zh' ? 'zh-Hans' : 'en';
document.title = t('异常回收局 · Anomaly Haul');

/** 构建时注入（vite.config.ts 的 buildInfo 插件）：这一版的版本号 */
declare const __BUILD__: BuildInfo;
// 角上的版本号（点一下复制完整的版本号）；同时挂到 window.__BUILD__。?bare=1 时不显示
const badge = mountBuildBadge(__BUILD__, { corner: 'br', copiedText: t('已复制') });
// 点过之后焦点交还画布：角标是个按钮，焦点留在它上面的话，之后按回车 / 空格会再点它一次
badge?.addEventListener('click', () => document.getElementById('view')?.focus());

function fail(title: string, text: string, detail = ''): void {
  const box = document.getElementById('fallback')!;
  document.getElementById('fallback-title')!.textContent = title;
  document.getElementById('fallback-text')!.textContent = text;
  document.getElementById('fallback-detail')!.textContent = detail;
  box.classList.add('on');
  (document.getElementById('view') as HTMLCanvasElement).style.display = 'none';
  window.__error = `${t('{title}：{text}', { title, text })}${detail ? `\n${detail}` : ''}`;
}

async function boot(): Promise<void> {
  const canvas = document.getElementById('view') as HTMLCanvasElement;
  let renderer: Renderer;
  try {
    const gpu = await createGpuContext(canvas);
    // 画质档（引擎的 quality.ts）：桌面自动选 high，什么都不动；手机 low、平板 mid。?q=low|mid|high 强制某一档
    renderer = await Renderer.create(gpu, {
      autoResize: true,
      quality: 'auto',
      qualityParams: params,
      onError: (m) => {
        console.error(m);
        window.__error ??= m;
      },
    });
  } catch (e) {
    if (e instanceof WebGpuUnavailableError) fail(t('这个浏览器没有 WebGPU'), t('请用新版的 Chrome / Edge（桌面）打开。'), String(e.message));
    else fail(t('渲染器起不来'), t('显卡或驱动可能不支持。'), String(e));
    return;
  }
  // 局外的换语言按钮：存下选择（各游戏和门户共用 lsp-lang），把地址里的 lang 换掉再重新载入（?lang= 排在存下的选择前面）
  const switchLanguage = (next: string): void => {
    try {
      kv.setItem('lsp-lang', next);
    } catch {
      // 存不了就只换地址
    }
    location.replace(languageUrl(location.href, next));
  };
  const game = await Game.create({ renderer, canvas, kv, params, language: { next: otherLanguage(lang, LANGUAGES), go: switchLanguage } });
  window.__game = game.api();
  // ?t=秒：定格截图。不按真实时间走，每帧正好走 1/60 秒（内核一个 tick），走满 t 秒后时钟停住，再画几帧才置 __ready
  const freezeTicks = params.has('t') ? Math.max(0, Math.round(Number(params.get('t')) * 60) || 0) : -1;
  const fixed = freezeTicks >= 0 ? createClock() : null;
  let ticks = 0;
  const loop = createFrameLoop((clock) => {
    if (fixed === null) return game.frame(clock);
    fixed.advance(ticks < freezeTicks ? 1 / 60 : 0);
    if (ticks < freezeTicks) ticks++;
    game.frame(fixed);
  });
  loop.start();
  canvas.focus();
  // 画完头几帧才算准备好（截图自检等这个标志）
  const wait = (): void => {
    if (game.framesDrawn >= Math.max(3, freezeTicks + 3)) window.__ready = true;
    else requestAnimationFrame(wait);
  };
  wait();
}

boot().catch((e) => fail(t('启动失败'), t('打开控制台看详细的报错。'), String(e instanceof Error ? (e.stack ?? e.message) : e)));
