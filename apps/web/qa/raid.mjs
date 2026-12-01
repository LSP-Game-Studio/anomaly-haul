// 自检：无头 Chrome 打开游戏，照剧本打一局——
//   局外简报 → 潜入 → 开舱拿霜冻心核 → 站定触发"冻结" → 拿尖叫金像触发"尖啸" → 打一个警卫（预警线、曳光、伤害数字）
//   → 机器人接手实打一段 → 直升机撤离 → 结算 → 图鉴 → 军械库
// 每一步截一张图存到 apps/web/qa/out/，并核对内核的状态（不对就以非 0 退出）。
// 用法：node apps/web/qa/raid.mjs [--headed] [--only boot]
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import { createServer } from 'vite';

const here = dirname(fileURLToPath(import.meta.url));
const app = join(here, '..');
const out = join(here, 'out');
mkdirSync(out, { recursive: true });
const headed = process.argv.includes('--headed');
const onlyBoot = process.argv.includes('--only') && process.argv[process.argv.indexOf('--only') + 1] === 'boot';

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

const server = await createServer({ root: app, logLevel: 'error', server: { port: 0, host: '127.0.0.1' } });
await server.listen();
const url = `http://127.0.0.1:${server.httpServer.address().port}/?mute=1&fresh=1&seed=7`;
const browser = await puppeteer.launch({
  executablePath: findBrowser(),
  headless: !headed,
  args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--ignore-gpu-blocklist', '--use-angle=d3d11', '--disable-gpu-sandbox', '--window-size=1600,900'],
  defaultViewport: { width: 1600, height: 900, deviceScaleFactor: 1 },
});

const problems = [];
const logs = [];
let code = 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
try {
  const page = await browser.newPage();
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warn' || m.type() === 'warning') logs.push(`[${m.type()}] ${m.text()}`);
  });
  page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`));
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForFunction('window.__ready === true || typeof window.__error === "string"', { timeout: 60000 });
  const err = await page.evaluate('window.__error ?? null');
  if (err) throw new Error(`页面报错：${err}`);

  const state = () => page.evaluate('window.__game.state()');
  const shot = async (name) => {
    await sleep(120);
    await page.screenshot({ path: join(out, `${name}.png`) });
    console.log(`  截图 ${name}.png`);
  };
  const expect = (cond, msg) => {
    if (!cond) {
      problems.push(msg);
      console.log(`  ✗ ${msg}`);
    } else console.log(`  ✓ ${msg}`);
  };
  /** 等内核的状态满足条件（最多 seconds 秒） */
  const until = async (fn, seconds, what) => {
    const t0 = Date.now();
    for (;;) {
      const s = await state();
      if (fn(s)) return s;
      if (Date.now() - t0 > seconds * 1000) {
        problems.push(`等不到：${what}`);
        console.log(`  ✗ 等不到：${what}`);
        return s;
      }
      await sleep(80);
    }
  };

  console.log('局外：简报');
  let s = await state();
  expect(s.mode === 'hideout', '开在局外');
  await shot('01-briefing');
  if (onlyBoot) throw new Error('__only_boot__');

  console.log('潜入');
  // 收容舱：0 霜冻心核、1 铅锚、2 钱袋、3 重力盒、4 棱镜、5 金像、6 圣杯、7 王冠
  await page.evaluate(`window.__game.start(7, ['frost', 'anchor', 'purse', 'gravity', 'prism', 'idol', 'chalice', 'crown'])`);
  await sleep(600);
  s = await state();
  expect(s.mode === 'raid' && s.raid.pack.length === 0, '开局背包是空的');
  await shot('02-spawn');

  console.log('开舱：霜冻心核');
  const pod0 = s.raid.pods[0];
  await page.evaluate(`window.__game.clearEnemies(); window.__game.teleport(${pod0.x + 1.1}, ${pod0.y + 0.3})`);
  await sleep(300);
  await shot('03-pod');
  await page.evaluate(`window.__game.hold({ interact: true, moveX: 0, moveY: 0 }, 1.0)`);
  await sleep(700);
  await shot('04-opening');
  await page.evaluate(`window.__game.hold({ interact: true, moveX: 0, moveY: 0 }, 2.2)`);
  s = await until((x) => x.raid.pack.includes('frost'), 4, '拿到霜冻心核');
  expect(s.raid.pack.includes('frost'), '霜冻心核进了背包（规程未解封）');
  await shot('05-picked');

  console.log('规程：站定 → 冻结');
  s = await until((x) => x.raid.player.frozen > 0, 5, '站定被冻住');
  expect((s.raid.penalty.frost ?? 0) >= 1, '霜冻心核的规程咬人了（冻结）');
  await shot('06-frozen');
  await page.evaluate(`window.__game.hold({ moveX: 1 }, 4)`);
  await until((x) => x.raid.player.frozen <= 0, 5, '解冻');

  console.log('封箱：霜冻心核放进隔离箱');
  await page.evaluate(`window.__game.hold({ seal: 0, moveX: 1 }, 0.1)`);
  s = await until((x) => x.raid.sealed.includes('frost'), 3, '封箱');
  expect(s.raid.sealed.includes('frost') && s.raid.pack.length === 0, '隔离箱里是霜冻心核');

  console.log('规程：尖叫金像，站定 → 尖啸；打一个警卫');
  await page.evaluate(`(() => { const g = window.__game; const p = g.raid.player; g.give('idol'); g.spawn('guard', p.x + 7, p.y + 1); g.spawn('drone', p.x + 9, p.y - 2); })()`);
  s = await until((x) => (x.raid.penalty.idol ?? 0) >= 1, 5, '尖啸');
  expect((s.raid.penalty.idol ?? 0) >= 1, '尖叫金像的规程咬人了（尖啸）');
  await shot('07-scream');
  // 朝警卫开火
  await page.evaluate(`(() => { const g = window.__game; const p = g.raid.player; const e = g.raid.enemies[0]; g.hold({ fire: true, aimX: e ? e.x : p.x + 5, aimY: e ? e.y : p.y, moveY: 1 }, 0.7); })()`);
  await sleep(450);
  await shot('08-firefight');
  await page.evaluate(`(() => { const g = window.__game; const p = g.raid.player; const e = g.raid.enemies[0]; g.hold({ fire: true, aimX: e ? e.x : p.x + 5, aimY: e ? e.y : p.y, moveY: -1 }, 0.9); })()`);
  await sleep(700);
  await shot('09-firefight2');

  console.log('机器人接手：实打一段（去甲号实验室的舱）');
  await page.evaluate(`window.__game.bot({ pods: [3], exfil: 'heli', seal: [] })`);
  for (let i = 0; i < 4; i++) {
    await sleep(2500);
    s = await state();
    if (s.raid.over) break;
    await shot(`10-bot-${i + 1}`);
  }
  s = await state();
  expect(s.raid.kills >= 1 || s.raid.over !== null, '机器人打起来了（有击杀或者已经分出结果）');

  console.log('撤离：直升机');
  if (!s.raid.over) {
    const heli = s.raid.exfils.find((e) => e.id === 'heli');
    await page.evaluate(`(() => { const g = window.__game; g.bot(null); g.clearEnemies(); g.raid.player.hp = 100; g.teleport(${heli.x}, ${heli.y}); g.hold({ moveX: 0 }, 0.1); })()`);
    await sleep(1500);
    await shot('11-exfil');
    // 圈里兜圈子（背着金像，不能停）；追兵来了清掉
    for (let i = 0; i < 40; i++) {
      await page.evaluate(`(() => { const g = window.__game; g.clearEnemies(); const t = g.raid.time; g.hold({ moveX: Math.cos(t * 2.5), moveY: Math.sin(t * 2.5) }, 0.5); })()`);
      await sleep(400);
      s = await state();
      if (s.raid.over) break;
    }
  }
  s = await until((x) => x.mode === 'hideout', 8, '回到局外');
  await sleep(400);
  await shot('12-debrief');
  expect(s.mode === 'hideout', '回到局外，看到结算');
  expect(s.meta.raids === 1, '这一局记进了存档');
  if (s.meta.extractions === 1) {
    expect(s.meta.codex.includes('frost'), '带出来的霜冻心核解封了图鉴');
    expect(s.meta.cash > 0, '有经费入账');
  } else console.log('  （这一局机器人阵亡了：只带回隔离箱）');

  console.log('图鉴、军械库');
  await page.evaluate(`window.__game.tap('tab-codex')`);
  await sleep(500);
  s = await state();
  expect(s.tab === 'codex', '切到图鉴');
  await shot('13-codex');
  await page.evaluate(`window.__game.grant(30000, ['silence', 'anchor', 'purse']); window.__game.tap('tab-armory')`);
  await sleep(500);
  await shot('14-armory');
  const before = (await state()).meta.gear.length;
  await page.evaluate(`window.__game.tap('buy-medkit')`);
  await sleep(300);
  s = await state();
  expect(s.meta.gear.length === before + 1, '军械库能买东西');
  await shot('15-armory-bought');

  console.log('第二局：带着装备开局');
  await page.evaluate(`window.__game.tap('start-raid')`);
  await sleep(1200);
  s = await state();
  expect(s.mode === 'raid', '按钮开了第二局');
  await shot('16-raid2');
  expect(s.sounds > 10, `音效接上了（放过 ${s.sounds} 个）`);
} catch (e) {
  if (String(e.message) !== '__only_boot__') {
    problems.push(String(e.stack ?? e));
    code = 1;
  }
} finally {
  await browser.close();
  await server.close();
}
const bad = logs.filter((l) => !/Automatic fallback to software|GPU stall|powerPreference/.test(l));
console.log(JSON.stringify({ problems, console: bad.slice(0, 20) }, null, 2));
process.exit(problems.length > 0 || code !== 0 ? 1 : 0);
