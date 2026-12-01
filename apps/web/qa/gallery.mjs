// 自检（画面）：一样一样地摆出来截图——各种敌人的预警线、天罚的落点、弹反的扇面、核芯熔毁、静默黑匣缩小的视野、
// 三个撤离点、金库、阵亡的结算。看图用（apps/web/qa/out/g-*.png），顺带核对这些状态在真的页面里也能到。
// 用法：node apps/web/qa/gallery.mjs [--headed]
import { open, sleep } from './lib.mjs';

const q = await open();
let crash = null;
try {
  const { run, shot, expect, until, state } = q;
  const pods = `['silence', 'anchor', 'purse', 'gravity', 'prism', 'eye', 'core', 'crown']`;
  const fresh = async (x, y) => {
    await run(`window.__game.start(11, ${pods})`);
    await sleep(300);
    await run(`window.__game.clearEnemies()`);
    if (x !== undefined) await run(`window.__game.teleport(${x}, ${y})`);
    await sleep(250);
  };
  /** 一直满血（摆拍用） */
  const immortal = () => run(`(() => { const g = window.__game; if (g.__imm) clearInterval(g.__imm); g.__imm = setInterval(() => { if (g.raid && !g.raid.over) g.raid.player.hp = 100; }, 50); })()`);
  const mortal = () => run(`(() => { const g = window.__game; if (g.__imm) clearInterval(g.__imm); g.__imm = 0; })()`);

  console.log('预警线：警卫、无人机、狙击手、哨戒炮、典狱长');
  // 中庭（开阔）
  await fresh(80, 44);
  await immortal();
  await run(`(() => { const g = window.__game; const p = g.raid.player; g.spawn('guard', p.x + 8, p.y - 3); g.spawn('drone', p.x - 7, p.y - 4); g.spawn('marksman', p.x + 11, p.y + 5); g.spawn('turret', p.x - 9, p.y + 4); for (const e of g.raid.enemies) e.fireCd = 0.2; })()`);
  await until(`window.__game.raid.enemies.filter((e) => e.state === 'windup').length >= 2`, 6, '两个以上敌人在预警');
  await shot('g-01-telegraphs');
  await until(`window.__game.raid.bullets.filter((b) => !b.fromPlayer).length >= 3`, 6, '敌弹在飞');
  await shot('g-02-bullets');
  await run(`(() => { const g = window.__game; g.clearEnemies(); const p = g.raid.player; const w = g.spawn('warden', p.x + 6, p.y); g.raid.enemies.find((e) => e.id === w).fireCd = 0.3; })()`);
  await until(`window.__game.raid.enemies.some((e) => e.kind === 'warden' && e.state === 'windup' && e.windup < 0.45)`, 6, '典狱长预警');
  await shot('g-03-warden');
  // 打它几枪：血条、伤害数字
  await run(`(() => { const g = window.__game; const e = g.raid.enemies.find((x) => x.kind === 'warden'); if (e) { e.stun = 3; g.hold({ fire: true, aimX: e.x, aimY: e.y }, 1.2); } })()`);
  await sleep(900);
  await shot('g-04-shooting');

  console.log('窥视之眼：隔墙看人、天罚');
  await fresh(80, 44);
  await immortal();
  await run(`(() => { const g = window.__game; g.give('eye'); const p = g.raid.player; g.spawn('guard', 88.75, 21.25); const t = g.spawn('turret', p.x + 9, p.y); g.raid.enemies.find((e) => e.id === t).fireCd = 99; g.raid.player.gaze = 5.2; })()`);
  await until(`window.__game.raid.strikes.length > 0 && window.__game.raid.strikes[0].t < 0.6`, 8, '天罚预警');
  await shot('g-05-strike-warn');
  await until(`window.__game.raid.strikes.length === 0`, 4, '天罚落下');
  await shot('g-06-strike');

  console.log('逆向重力盒：弹反');
  await fresh(80, 44);
  await immortal();
  await run(`(() => { const g = window.__game; g.give('gravity'); const p = g.raid.player; const id = g.spawn('guard', p.x + 8, p.y); g.raid.enemies.find((e) => e.id === id).fireCd = 0.2; g.hold({ aimX: p.x + 8, aimY: p.y }, 6); })()`);
  await until(`window.__game.raid.bullets.some((b) => b.reflected)`, 8, '弹反');
  await shot('g-07-reflect');

  console.log('过载核芯 + 镜像棱镜：电弧、反弹、熔毁');
  await fresh(80, 44);
  await immortal();
  await run(`(() => { const g = window.__game; g.give('core'); g.give('prism'); const p = g.raid.player; for (const [dx, dy] of [[7, -1], [9, 2], [8, 4]]) { const id = g.spawn('guard', p.x + dx, p.y + dy); g.raid.enemies.find((e) => e.id === id).stun = 9; } g.hold({ fire: true, aimX: p.x + 8, aimY: p.y + 1 }, 3); })()`);
  await sleep(500);
  await shot('g-08-arcs');
  let s = await until((x) => (x.raid.penalty.core ?? 0) >= 1, 8, '熔毁');
  await shot('g-09-meltdown');
  expect((s.raid.penalty.core ?? 0) >= 1, '核芯 + 棱镜：打几枪就熔毁');

  console.log('静默黑匣：视野缩小');
  await fresh(80, 44);
  await run(`(() => { const g = window.__game; g.give('silence'); const p = g.raid.player; g.spawn('guard', p.x + 6, p.y - 2); const far = g.spawn('guard', p.x + 12, p.y + 3); for (const e of g.raid.enemies) e.stun = 20; })()`);
  await sleep(1500);
  s = await state();
  expect(s.raid.visibleEnemies === 1, `静默黑匣：两个警卫只看得见近的那个（看得见 ${s.raid.visibleEnemies} 个）`);
  await shot('g-10-silence');

  console.log('场景：直升机坪、电梯、金库、配电室');
  await fresh();
  s = await state();
  const ex = Object.fromEntries(s.raid.exfils.map((e) => [e.id, e]));
  await run(`window.__game.teleport(${ex.heli.x + 3}, ${ex.heli.y + 2})`);
  await sleep(700);
  await shot('g-11-heli');
  await run(`window.__game.teleport(${ex.elevator.x - 3}, ${ex.elevator.y + 3})`);
  await sleep(700);
  await shot('g-12-elevator');
  const altar = s.raid.pods[7];
  await run(`window.__game.teleport(${altar.x - 3}, ${altar.y + 5})`);
  await sleep(700);
  await shot('g-13-vault');
  await run(`window.__game.teleport(${s.raid.powerSwitch.x - 1.2}, ${s.raid.powerSwitch.y})`);
  await sleep(500);
  await run(`window.__game.hold({ interact: true }, 1.6)`);
  await until((x) => x.raid.enemies >= 3, 4, '拉闸 → 警报');
  await sleep(600);
  await shot('g-14-alarm');

  console.log('没走掉：王冠背着被打死，只带回隔离箱');
  await fresh(80, 44);
  await mortal();
  await run(`(() => { const g = window.__game; g.give('frost'); g.give('crown'); g.give('chalice'); g.hold({ seal: 0 }, 0.1); })()`);
  await sleep(300);
  await run(`(() => { const g = window.__game; const p = g.raid.player; p.hp = 30; for (const [dx, dy] of [[6, 0], [-6, 1], [0, 6]]) { const id = g.spawn('guard', p.x + dx, p.y + dy); g.raid.enemies.find((e) => e.id === id).fireCd = 0.1; } })()`);
  await until((x) => x.raid.over !== null, 12, '阵亡');
  await sleep(500);
  await shot('g-15-death');
  s = await until((x) => x.mode === 'hideout', 6, '回到局外');
  await sleep(400);
  await shot('g-16-debrief-kia');
  expect(s.meta.deaths === 1 && s.meta.codex.includes('frost') && !s.meta.codex.includes('crown'), '阵亡：隔离箱里的霜冻心核解封了，背包里的王冠丢了');
} catch (e) {
  crash = e;
}
process.exit(await q.close(crash));
