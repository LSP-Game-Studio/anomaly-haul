// 自检脚本共用的那一段：起 Vite、无头 Chrome 打开游戏、等 window.__ready，给一组小工具（读状态、等条件、截图、记问题）。
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import { createServer } from 'vite';

const here = dirname(fileURLToPath(import.meta.url));
const app = join(here, '..');
export const outDir = join(here, 'out');

function findBrowser() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ].filter(Boolean);
  const found = candidates.find((p) => existsSync(p));
  if (!found) throw new Error('找不到 Chrome 或 Edge，请设置环境变量 CHROME_PATH');
  return found;
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 打开游戏。query：地址参数（缺省静音、不读存档、固定种子）；命令行 --lang <代码> 可附带语言参数 */
export async function open({ query = 'mute=1&fresh=1&seed=7', width = 1600, height = 900 } = {}) {
  const langIdx = process.argv.indexOf('--lang');
  const cliLang = langIdx >= 0 ? process.argv[langIdx + 1] : undefined;
  const fullQuery = cliLang && !/(^|&)lang=/.test(query) ? `${query}&lang=${encodeURIComponent(cliLang)}` : query;
  mkdirSync(outDir, { recursive: true });
  const server = await createServer({ root: app, logLevel: 'error', server: { port: 0, host: '127.0.0.1' } });
  await server.listen();
  const url = `http://127.0.0.1:${server.httpServer.address().port}/?${fullQuery}`;
  const browser = await puppeteer.launch({
    executablePath: findBrowser(),
    headless: !process.argv.includes('--headed'),
    args: ['--lang=zh-CN', '--enable-unsafe-webgpu', '--enable-features=Vulkan', '--ignore-gpu-blocklist', '--use-angle=d3d11', '--disable-gpu-sandbox', `--window-size=${width},${height}`],
    defaultViewport: { width, height, deviceScaleFactor: 1 },
  });
  const problems = [];
  const logs = [];
  const page = await browser.newPage();
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warn' || m.type() === 'warning') logs.push(`[${m.type()}] ${m.text()}`);
  });
  page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`));
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForFunction('window.__ready === true || typeof window.__error === "string"', { timeout: 60000 });
  const err = await page.evaluate('window.__error ?? null');
  if (err) {
    await browser.close();
    await server.close();
    throw new Error(`页面报错：${err}`);
  }
  const state = () => page.evaluate('window.__game.state()');
  const run = (code) => page.evaluate(code);
  const shot = async (name) => {
    await sleep(100);
    await page.screenshot({ path: join(outDir, `${name}.png`) });
    console.log(`  截图 ${name}.png`);
  };
  const expect = (cond, msg) => {
    if (!cond) problems.push(msg);
    console.log(`  ${cond ? '✓' : '✗'} ${msg}`);
  };
  /** 等页面里的条件成立（表达式或者对状态的判断，最多 seconds 秒） */
  const until = async (fn, seconds, what) => {
    const t0 = Date.now();
    for (;;) {
      const s = typeof fn === 'string' ? await page.evaluate(fn) : await state();
      if (typeof fn === 'string' ? s : fn(s)) return s;
      if (Date.now() - t0 > seconds * 1000) {
        problems.push(`等不到：${what}`);
        console.log(`  ✗ 等不到：${what}`);
        return s;
      }
      await sleep(typeof fn === 'string' ? 16 : 80);
    }
  };
  /** 收尾：关浏览器，打印问题和控制台里的报错，返回退出码 */
  const close = async (crash) => {
    if (crash) problems.push(String(crash.stack ?? crash));
    await browser.close();
    await server.close();
    const bad = logs.filter((l) => !/Automatic fallback to software|GPU stall|powerPreference/.test(l));
    console.log(JSON.stringify({ problems, console: bad.slice(0, 20) }, null, 2));
    return problems.length > 0 || bad.some((l) => l.startsWith('[pageerror]')) ? 1 : 0;
  };
  return { page, state, run, shot, expect, until, close, problems };
}
