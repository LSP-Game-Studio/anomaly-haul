// 版本号的自检（引擎的 tools/buildinfo）：页面上有 window.__BUILD__、角上有版本角标、点一下复制的是完整的版本号、
// 点角标不会点到游戏里的东西（局外不会开局，局里不会开火）、?bare=1 时角标不显示；/build.json 取得到，和页面里的是同一版。
// 局外的三个页签和局里各截一张图（apps/web/qa/out/version-*.png），看角标压没压到界面。
// 用法：node apps/web/qa/version.mjs [--headed]
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { open, sleep } from './lib.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const round = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).round;

let q = await open();
let crash = null;
let code = 0;
try {
  const { page, run, shot, expect, state } = q;
  await page.browser().defaultBrowserContext().overridePermissions(new URL(page.url()).origin, ['clipboard-read', 'clipboard-write']);

  console.log('版本号');
  const b = await run('window.__BUILD__ ?? null');
  expect(b !== null && b.round === round, `window.__BUILD__ 在，轮次是 package.json 里的 ${round}（${b?.id}）`);
  const json = await page.evaluate(async () => {
    const r = await fetch(`build.json?t=${Date.now()}`, { cache: 'no-store' });
    return r.ok ? r.json() : null;
  });
  expect(json !== null && json.id === b?.id, `/build.json 取得到，和页面里的是同一版（${json?.id}）`);

  console.log('角标');
  const badge = () =>
    page.evaluate(() => {
      const el = document.querySelector('[data-build-badge]');
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { text: el.textContent, id: el.dataset.buildBadge, x: r.x, y: r.y, w: r.width, h: r.height };
    });
  const bd = await badge();
  expect(bd !== null && bd.text === b.label && bd.id === b.id, `角上有版本角标「${bd?.text}」`);
  await shot('version-brief');
  for (const t of ['codex', 'armory']) {
    await run(`window.__game.tab('${t}')`);
    await sleep(300);
    await shot(`version-${t}`);
  }
  await run(`window.__game.tab('brief')`);
  await sleep(200);

  console.log('点角标：局外');
  const click = async () => {
    await page.mouse.click(bd.x + bd.w / 2, bd.y + bd.h / 2);
    await sleep(300);
  };
  await click();
  const clip = await page.evaluate(() => navigator.clipboard.readText().catch((e) => `读不了剪贴板：${e.message}`));
  expect(clip === b.id, `剪贴板里是完整的版本号（${clip}）`);
  expect(((await badge())?.text ?? '').includes('已复制'), '角标上显示「已复制」');
  expect((await state()).mode === 'hideout', '点角标没有开局');
  expect((await run('document.activeElement?.hasAttribute("data-build-badge") ?? false')) === false, '点完焦点不留在角标上（之后按回车 / 空格不会再点到它）');

  console.log('点角标：局里');
  await run(`window.__game.start(7)`);
  await sleep(600);
  await run(`window.__game.clearEnemies()`);
  await sleep(200);
  const s0 = await state();
  await page.mouse.move(bd.x + bd.w / 2, bd.y + bd.h / 2);
  await page.mouse.down();
  await sleep(400);
  await page.mouse.up();
  await sleep(200);
  const s1 = await state();
  expect(s1.mode === 'raid' && s1.raid.shots === s0.raid.shots && s1.paused === s0.paused, `按住角标没有开火（${s0.raid.shots} → ${s1.raid.shots} 枪）`);
  await shot('version-raid');
  code = await q.close();
  q = null;

  console.log('?bare=1');
  q = await open({ query: 'mute=1&fresh=1&seed=7&bare=1' });
  const bare = await q.page.evaluate(() => ({ badge: document.querySelector('[data-build-badge]') !== null, id: window.__BUILD__?.id ?? null }));
  q.expect(!bare.badge && bare.id === b.id, '?bare=1：角标不显示，window.__BUILD__ 照样在');
  await q.shot('version-bare');
} catch (e) {
  crash = e;
} finally {
  if (q !== null) code = Math.max(code, await q.close(crash));
  else if (crash) {
    console.error(crash);
    code = 1;
  }
}
process.exit(code);
