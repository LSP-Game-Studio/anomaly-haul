// 自检（一整局）：无头 Chrome 打开游戏，照剧本打——
//   局外简报 → 潜入 → 暂停 / 继续 → 开舱拿霜冻心核 → 站定触发"冻结" → 封进隔离箱 → 尖叫金像站定触发"尖啸" → 和警卫交火
//   → 机器人接手实打一段 → 直升机撤离 → 结算 → 图鉴 → 军械库买东西 → 第二局
// 每一步截一张图存到 apps/web/qa/out/，并核对内核的状态；有一条不对就以非 0 退出。
// 用法：node apps/web/qa/raid.mjs [--headed]
import { open, sleep } from './lib.mjs';

const q = await open();
let crash = null;
try {
  const { page, run, shot, expect, until, state } = q;

  console.log('局外：简报');
  let s = await state();
  expect(s.mode === 'hideout', '开在局外');
  await shot('01-briefing');

  console.log('潜入');
  // 收容舱：0 霜冻心核、1 铅锚、2 钱袋、3 重力盒、4 棱镜、5 金像、6 圣杯、7 王冠
  await run(`window.__game.start(7, ['frost', 'anchor', 'purse', 'gravity', 'prism', 'idol', 'chalice', 'crown'])`);
  await sleep(600);
  s = await state();
  expect(s.mode === 'raid' && s.raid.pack.length === 0, '开局背包是空的');
  await shot('02-spawn');

  console.log('暂停 / 继续');
  await page.keyboard.press('Escape');
  await sleep(300);
  s = await state();
  expect(s.paused === true, 'Esc 暂停');
  const t0 = s.raid.time;
  await shot('02b-paused');
  await sleep(400);
  expect((await state()).raid.time === t0, '暂停时内核不走');
  await run(`window.__game.tap('pause-resume')`);
  await sleep(300);
  expect((await state()).paused === false, '点"继续"回到局里');

  console.log('真的键鼠：D 往右走、鼠标瞄右边、左键开火、空格冲刺、R 换弹');
  await run(`window.__game.clearEnemies()`);
  s = await state();
  const x0 = s.raid.player.x;
  await page.mouse.move(1150, 430);
  await page.keyboard.down('KeyD');
  await sleep(500);
  await page.keyboard.up('KeyD');
  s = await state();
  expect(s.raid.player.x > x0 + 1, `按 D 往右走了（${(s.raid.player.x - x0).toFixed(1)} 米）`);
  expect(Math.abs(s.raid.player.aim) < 0.5, `朝着鼠标的方向（朝向 ${s.raid.player.aim.toFixed(2)} 弧度）`);
  await page.mouse.down();
  await sleep(600);
  await page.mouse.up();
  s = await state();
  expect(s.raid.shots >= 2, `按住左键开了枪（${s.raid.shots} 枪）`);
  const x1 = s.raid.player.x;
  await page.keyboard.down('KeyD');
  await page.keyboard.press('Space');
  await sleep(350);
  await page.keyboard.up('KeyD');
  s = await state();
  expect(s.raid.player.x > x1 + 2.5, `空格冲刺（0.35 秒走了 ${(s.raid.player.x - x1).toFixed(1)} 米）`);
  await page.keyboard.press('KeyR');
  await sleep(200);
  s = await state();
  expect(s.raid.player.reloading > 0, 'R 换弹');
  await sleep(1500);
  s = await state();
  // 准星压在右边的读数面板 / 小地图上也打得出去
  const before2 = s.raid.shots;
  await page.mouse.move(1450, 420);
  await page.mouse.down();
  await sleep(400);
  await page.mouse.up();
  s = await state();
  expect(s.raid.shots > before2, '准星压在小地图上照样开火');

  console.log('开舱：霜冻心核');
  const pod0 = s.raid.pods[0];
  await run(`window.__game.clearEnemies(); window.__game.teleport(${pod0.x + 1.1}, ${pod0.y + 0.3})`);
  await sleep(300);
  await shot('03-pod');
  await run(`window.__game.hold({ interact: true, moveX: 0, moveY: 0 }, 1.0)`);
  await sleep(700);
  await shot('04-opening');
  await run(`window.__game.hold({ interact: true, moveX: 0, moveY: 0 }, 2.2)`);
  s = await until((x) => x.raid.pack.includes('frost'), 4, '拿到霜冻心核');
  expect(s.raid.pack.includes('frost'), '霜冻心核进了背包（规程未解封）');
  await shot('05-picked');

  console.log('规程：站定 → 冻结');
  s = await until((x) => x.raid.player.frozen > 0, 5, '站定被冻住');
  expect((s.raid.penalty.frost ?? 0) >= 1, '霜冻心核的规程咬人了（冻结）');
  await shot('06-frozen');
  await run(`window.__game.hold({ moveX: 1 }, 4)`);
  await until((x) => x.raid.player.frozen <= 0, 5, '解冻');

  console.log('封箱：霜冻心核放进隔离箱');
  await run(`window.__game.hold({ seal: 0, moveX: 1 }, 0.1)`);
  s = await until((x) => x.raid.sealed.includes('frost'), 3, '封箱');
  expect(s.raid.sealed.includes('frost') && s.raid.pack.length === 0, '隔离箱里是霜冻心核');

  console.log('规程：尖叫金像，站定 → 尖啸；和警卫交火');
  await run(`(() => { const g = window.__game; const p = g.raid.player; g.give('idol'); g.spawn('guard', p.x + 7, p.y + 1); g.spawn('drone', p.x + 9, p.y - 2); })()`);
  s = await until((x) => (x.raid.penalty.idol ?? 0) >= 1, 5, '尖啸');
  expect((s.raid.penalty.idol ?? 0) >= 1, '尖叫金像的规程咬人了（尖啸）');
  await shot('07-scream');
  await run(`(() => { const g = window.__game; const p = g.raid.player; const e = g.raid.enemies[0]; g.hold({ fire: true, aimX: e ? e.x : p.x + 5, aimY: e ? e.y : p.y, moveY: 1 }, 0.7); })()`);
  await sleep(450);
  await shot('08-firefight');
  await run(`(() => { const g = window.__game; const p = g.raid.player; const e = g.raid.enemies[0]; g.hold({ fire: true, aimX: e ? e.x : p.x + 5, aimY: e ? e.y : p.y, moveY: -1 }, 0.9); })()`);
  await sleep(700);
  await shot('09-firefight2');

  console.log('机器人接手：实打一段（去甲号实验室的舱）');
  await run(`window.__game.bot({ pods: [3], exfil: 'heli', seal: [] })`);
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
    await run(`(() => { const g = window.__game; g.bot(null); g.clearEnemies(); g.raid.player.hp = 100; g.teleport(${heli.x}, ${heli.y}); g.hold({ moveX: 0 }, 0.1); })()`);
    await sleep(1500);
    await shot('11-exfil');
    // 圈里兜圈子（背着金像，不能停）；追兵来了清掉
    for (let i = 0; i < 40; i++) {
      await run(`(() => { const g = window.__game; g.clearEnemies(); const t = g.raid.time; g.hold({ moveX: Math.cos(t * 2.5), moveY: Math.sin(t * 2.5) }, 0.5); })()`);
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
  await run(`window.__game.tap('tab-codex')`);
  await sleep(500);
  s = await state();
  expect(s.tab === 'codex', '切到图鉴');
  await shot('13-codex');
  await run(`window.__game.grant(30000, ['silence', 'anchor', 'purse']); window.__game.tap('tab-armory')`);
  await sleep(500);
  await shot('14-armory');
  const before = (await state()).meta.gear.length;
  await run(`window.__game.tap('buy-medkit')`);
  await sleep(300);
  s = await state();
  expect(s.meta.gear.length === before + 1, '军械库能买东西');
  await shot('15-armory-bought');

  console.log('第二局：带着装备开局');
  await run(`window.__game.tap('start-raid')`);
  await sleep(1200);
  s = await state();
  expect(s.mode === 'raid', '按钮开了第二局');
  await shot('16-raid2');
  expect(s.sounds > 10, `音效接上了（放过 ${s.sounds} 个）`);
} catch (e) {
  crash = e;
}
process.exit(await q.close(crash));
