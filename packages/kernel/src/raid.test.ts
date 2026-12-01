// 内核的测试：地图走得通、模拟是确定的、撤离和结算对，每一条收容规程都真的会咬人。
import { describe, expect, it } from 'vitest';
import { ANOMALIES, ANOMALY_IDS, POOL, RULES } from './anomalies';
import type { AnomalyId } from './anomalies';
import { DT, ENEMIES, GEAR, INTERACT, PLAYER, SIDEARM } from './defs';
import { PathFinder, buildFacility, isSolid, lineOfSight, raycast } from './map';
import { buy, canBuy, loadMeta, newMeta, saveMeta, settle } from './meta';
import { createRaid, emptyInput, exfilList, exfilOpen, has, haulValue, spawnEnemy, step, ziplinePlan } from './raid';
import type { Bullet, Input, Raid } from './raid';

/** 出生点那间屋里一条没有柱子的直线（y 固定），测试都在这上面摆 */
const ROW_Y = 81.25;
const X0 = 10;

function open(seed = 7): Raid {
  const raid = createRaid({ seed, noEnemies: true });
  raid.player.x = X0;
  raid.player.y = ROW_Y;
  return raid;
}

function give(raid: Raid, ...ids: AnomalyId[]): void {
  for (const id of ids) raid.pack.push({ uid: raid.nextUid++, id, fuse: RULES.homing.fuse });
}

function run(raid: Raid, seconds: number, patch: Partial<Input> | ((t: number) => Partial<Input>) = {}): void {
  const n = Math.round(seconds / DT);
  for (let i = 0; i < n && raid.over === null; i++) {
    const p = raid.player;
    const base = { ...emptyInput(), aimX: p.x + 5, aimY: p.y };
    step(raid, { ...base, ...(typeof patch === 'function' ? patch(i * DT) : patch) });
  }
}

/** 一直小步来回走（不算站定，也不离开原地太远） */
const pace = (t: number): Partial<Input> => ({ moveX: Math.floor(t / 0.4) % 2 === 0 ? 1 : -1 });

function enemyBullet(raid: Raid, x: number, y: number, vx: number, vy: number, damage = 10): void {
  const b: Bullet = { x, y, vx, vy, damage, radius: 0.14, range: 30, fromPlayer: false, shooter: 999, shooterKind: 'guard', unseen: false, bounces: 0, wild: false, chain: 0, crit: false, reflected: false };
  raid.bullets.push(b);
}

describe('地图', () => {
  const map = buildFacility();
  const paths = new PathFinder(map);

  it('出生点、收容舱、补给箱、撤离点、电闸、敌人的岗位都不在墙里，而且从出生点走得到', () => {
    const spots = [...map.pods, ...map.crates, ...map.exfils, map.powerSwitch, ...map.enemies, ...map.reinforce];
    expect(isSolid(map, map.spawn.x, map.spawn.y)).toBe(false);
    for (const s of spots) {
      expect(isSolid(map, s.x, s.y), `(${s.x}, ${s.y}) 在墙里`).toBe(false);
      expect(paths.find(map.spawn.x, map.spawn.y, s.x, s.y), `(${s.x}, ${s.y}) 走不到`).not.toBeNull();
    }
  });

  it('八个收容舱：三绿、两琥珀、配电室一个、金库两个（其中一个是祭坛）', () => {
    expect(map.pods.map((p) => p.tier)).toEqual(['stable', 'stable', 'stable', 'variant', 'variant', 'disaster', 'disaster', 'altar']);
  });

  it('视线和射线：墙挡得住，空地挡不住', () => {
    expect(lineOfSight(map, X0, ROW_Y, X0 + 12, ROW_Y)).toBe(true);
    // 出生点和北边的办公室之间隔着南走廊的墙
    expect(lineOfSight(map, X0, ROW_Y, X0, 55)).toBe(false);
    const hit = raycast(map, X0, ROW_Y, -1, 0, 50);
    expect(hit.hit).toBe(true);
    expect(hit.dist).toBeCloseTo(X0 - 5, 5);
    expect(hit.nx).toBe(1);
  });

  it('从出生点到金库祭坛的路有一百多米', () => {
    const altar = map.pods[7]!;
    const path = paths.find(map.spawn.x, map.spawn.y, altar.x, altar.y)!;
    let len = 0;
    let px = map.spawn.x;
    let py = map.spawn.y;
    for (const w of path) {
      len += Math.hypot(w.x - px, w.y - py);
      px = w.x;
      py = w.y;
    }
    expect(len).toBeGreaterThan(150);
  });
});

describe('一局', () => {
  it('同种子同输入，结果一模一样', () => {
    const play = (): string => {
      const raid = createRaid({ seed: 42 });
      for (let i = 0; i < 1800; i++) {
        const p = raid.player;
        step(raid, { ...emptyInput(), moveX: 1, moveY: i % 240 < 120 ? -0.4 : 0.4, aimX: p.x + 6, aimY: p.y - 2, fire: i % 3 === 0 });
      }
      return JSON.stringify([raid.player.x, raid.player.y, raid.player.hp, raid.enemies.map((e) => [e.x, e.y, e.hp]), raid.bullets.length, raid.pods.map((p) => p.anomaly)]);
    };
    expect(play()).toBe(play());
  });

  it('每局抽八件：三档各从池子里抽，祭坛永远是王冠；不同种子抽得不一样', () => {
    const a = createRaid({ seed: 1 }).pods.map((p) => p.anomaly);
    expect(a[7]).toBe('crown');
    for (let i = 0; i < 3; i++) expect(POOL.stable).toContain(a[i]);
    for (let i = 3; i < 5; i++) expect(POOL.variant).toContain(a[i]);
    for (let i = 5; i < 7; i++) expect(POOL.disaster).toContain(a[i]);
    expect(new Set(a).size).toBe(8);
    const seen = new Set<string>();
    for (let s = 1; s <= 12; s++) seen.add(createRaid({ seed: s }).pods.map((p) => p.anomaly).join());
    expect(seen.size).toBeGreaterThan(6);
    expect(ANOMALY_IDS.length).toBeGreaterThanOrEqual(12);
  });

  it('开舱要站定按住；背包满了进隔离箱，都满了就拿不了', () => {
    const raid = open();
    const pod = raid.pods[0]!;
    raid.player.x = pod.x + 1;
    raid.player.y = pod.y;
    run(raid, INTERACT.podSeconds - 0.2, { interact: true });
    expect(pod.opened).toBe(false);
    run(raid, 0.4, { interact: true });
    expect(pod.opened).toBe(true);
    expect(raid.pack.map((i) => i.id)).toEqual([pod.anomaly]);
    // 走着开不了
    const pod2 = raid.pods[1]!;
    raid.player.x = pod2.x + 1.2;
    raid.player.y = pod2.y;
    run(raid, 3, (t) => ({ interact: true, ...pace(t) }));
    expect(pod2.opened).toBe(false);
    // 塞满
    give(raid, 'gravity', 'anchor');
    expect(raid.pack.length).toBe(PLAYER.packSlots);
    run(raid, 0.1);
    raid.player.x = pod2.x + 1;
    run(raid, 0.2);
    run(raid, 2, { interact: true });
    expect(pod2.opened).toBe(true);
    expect(raid.sealed.length).toBe(1);
    const pod3 = raid.pods[2]!;
    raid.player.x = pod3.x + 1;
    raid.player.y = pod3.y;
    run(raid, 0.2);
    run(raid, 2, { interact: true });
    expect(pod3.opened).toBe(false);
  });

  it('开灾级以上的舱会招来回收队', () => {
    const raid = open();
    const pod = raid.pods[5]!;
    raid.player.x = pod.x + 1;
    raid.player.y = pod.y;
    run(raid, 2, { interact: true });
    expect(pod.opened).toBe(true);
    expect(raid.enemies.length).toBe(3);
    expect(raid.enemies.every((e) => e.hunt > 0)).toBe(true);
  });

  it('隔离箱里的奇物增益和规程都停；阵亡只带得回隔离箱', () => {
    const raid = open();
    give(raid, 'chalice', 'frost');
    run(raid, 0.1, { seal: 0 });
    expect(raid.sealed.map((i) => i.id)).toEqual(['chalice']);
    expect(has(raid, 'chalice')).toBe(false);
    const hp = raid.player.hp;
    run(raid, 1, pace);
    expect(raid.player.hp).toBe(hp);
    raid.player.hp = 0.001;
    enemyBullet(raid, raid.player.x - 1, raid.player.y, 15, 0);
    run(raid, 0.5, pace);
    expect(raid.over?.extracted).toBe(false);
    expect(raid.over!.kept.map((i) => i.id)).toEqual(['chalice']);
    expect(raid.over!.lost.map((i) => i.id)).toEqual(['frost']);
    expect(raid.over!.cause).toBe('guard');
  });

  it('王冠不肯进隔离箱', () => {
    const raid = open();
    give(raid, 'crown');
    run(raid, 0.1, { seal: 0 });
    expect(raid.sealed.length).toBe(0);
    expect(raid.pack.length).toBe(1);
  });

  it('丢在地上的奇物可以再捡回来', () => {
    const raid = open();
    give(raid, 'anchor');
    run(raid, 0.05, { drop: 0 });
    expect(raid.pack.length).toBe(0);
    expect(raid.drops.length).toBe(1);
    run(raid, 0.1, { interact: true });
    expect(raid.pack.map((i) => i.id)).toEqual(['anchor']);
  });

  it('直升机：圈里待够时间就走，走动不打断；进度到三成来一队追兵', () => {
    const raid = open();
    const heli = raid.map.exfils.find((e) => e.id === 'heli')!;
    raid.player.x = heli.x;
    raid.player.y = heli.y;
    give(raid, 'anchor');
    run(raid, heli.time * 0.5, pace);
    expect(raid.over).toBeNull();
    expect(raid.enemies.length).toBe(3);
    raid.enemies.length = 0;
    run(raid, heli.time * 0.5 + 0.2, pace);
    expect(raid.over?.extracted).toBe(true);
    expect(raid.over!.exfil).toBe('heli');
    expect(raid.over!.kept.map((i) => i.id)).toEqual(['anchor']);
  });

  it('电梯要先拉闸；拉闸 = 全区警报 + 一队人', () => {
    const raid = createRaid({ seed: 3 });
    const elevator = raid.map.exfils.find((e) => e.id === 'elevator')!;
    expect(exfilOpen(raid, 'elevator')).toBe(false);
    raid.enemies.length = 0;
    spawnEnemy(raid, 'guard', 20, 20);
    const sw = raid.map.powerSwitch;
    raid.player.x = sw.x - 1;
    raid.player.y = sw.y;
    run(raid, INTERACT.switchSeconds + 0.2, { interact: true });
    expect(raid.powerOn).toBe(true);
    expect(raid.alarm).toBe(true);
    expect(raid.enemies.length).toBe(4);
    expect(raid.enemies.every((e) => e.hunt > 0)).toBe(true);
    raid.enemies.length = 0;
    raid.player.x = elevator.x;
    raid.player.y = elevator.y;
    run(raid, elevator.time + 0.2);
    expect(raid.over?.exfil).toBe('elevator');
  });

  it('滑索要站定按住，只带得走隔离箱和背包里最值钱的两件', () => {
    const raid = open();
    give(raid, 'anchor', 'chalice', 'gravity');
    raid.sealed.push({ uid: 99, id: 'frost', fuse: 0 });
    const plan = ziplinePlan(raid);
    expect(plan.kept.map((i) => i.id).sort()).toEqual(['chalice', 'frost', 'gravity']);
    expect(plan.lost.map((i) => i.id)).toEqual(['anchor']);
    const zip = raid.map.exfils.find((e) => e.id === 'zipline')!;
    raid.player.x = zip.x;
    raid.player.y = zip.y;
    raid.pack = raid.pack.filter((i) => i.id !== 'chalice');
    run(raid, zip.time + 0.5, (t) => ({ interact: true, ...pace(t) }));
    expect(raid.over).toBeNull();
    run(raid, zip.time + 0.2, { interact: true });
    expect(raid.over?.exfil).toBe('zipline');
  });

  it('货运侧门：要钥匙卡，警报一响就封', () => {
    const none = createRaid({ seed: 1, noEnemies: true });
    expect(exfilList(none).some((e) => e.id === 'freight')).toBe(false);
    const raid = createRaid({ seed: 1, noEnemies: true, gear: ['keycard'] });
    expect(exfilOpen(raid, 'freight')).toBe(true);
    raid.alarm = true;
    expect(exfilOpen(raid, 'freight')).toBe(false);
  });

  it('军械库的装备只多给选择：背包位、隔离箱、急救针、诱饵', () => {
    const raid = createRaid({ seed: 1, noEnemies: true, gear: ['slot4', 'case2', 'medkit', 'decoy'] });
    expect(raid.packSlots).toBe(PLAYER.packSlots + 1);
    expect(raid.caseSlots).toBe(PLAYER.caseSlots + 1);
    expect(raid.player.medkits).toBe(PLAYER.medkits + 1);
    expect(raid.player.decoys).toBeGreaterThan(0);
    // 诱饵：附近的敌人盯着它，不盯人
    raid.player.x = X0;
    raid.player.y = ROW_Y;
    const e = spawnEnemy(raid, 'guard', X0 + 8, ROW_Y);
    e.angle = Math.PI;
    run(raid, 0.05, { decoy: true });
    raid.player.x = X0 + 2;
    raid.player.y = ROW_Y + 6;
    run(raid, 1);
    expect(e.aimDecoy).toBe(true);
  });
});

describe('敌人', () => {
  it('看见人 → 预警 → 开火；预警期间地上的线跟着人，最后一小段锁死', () => {
    const raid = open();
    const e = spawnEnemy(raid, 'guard', X0 + 9, ROW_Y);
    e.angle = Math.PI;
    let sawWindup = false;
    let shots = 0;
    for (let i = 0; i < 240; i++) {
      step(raid, { ...emptyInput(), aimX: e.x, aimY: e.y });
      if (e.state === 'windup') sawWindup = true;
      shots += raid.events.filter((ev) => ev.type === 'shot' && !ev.byPlayer).length;
    }
    expect(sawWindup).toBe(true);
    expect(shots).toBeGreaterThanOrEqual(ENEMIES.guard.burst);
    expect(raid.player.hp).toBeLessThan(PLAYER.hp);
  });

  it('背对着你的闲逛守卫看不见你；枪声会把它引过来', () => {
    const raid = open();
    const e = spawnEnemy(raid, 'guard', X0 + 9, ROW_Y);
    e.angle = 0;
    e.wanderT = 99;
    run(raid, 0.5);
    expect(e.state).toBe('idle');
    run(raid, 0.1, { fire: true, aimX: X0, aimY: ROW_Y - 5 });
    expect(e.state).not.toBe('idle');
  });

  it('子弹打得死人，掉悬赏金，走近了自己吸过来', () => {
    const raid = open();
    const e = spawnEnemy(raid, 'drone', X0 + 5, ROW_Y);
    e.stun = 99;
    run(raid, 6, { fire: true });
    expect(raid.stats.kills).toBe(1);
    expect(raid.cashDrops.length).toBe(1);
    raid.player.x = X0 + 4.6;
    run(raid, 1);
    expect(raid.cash).toBe(ENEMIES.drone.bounty);
  });
});

describe('收容规程', () => {
  it('静默黑匣：守卫发现你的距离减半；你自己只看得见八米', () => {
    const far = X0 + ENEMIES.guard.range * 0.75;
    const a = open();
    const ea = spawnEnemy(a, 'guard', far, ROW_Y);
    ea.angle = Math.PI;
    run(a, 0.5, pace);
    expect(ea.state).not.toBe('idle');
    expect(ea.visible).toBe(true);
    const b = open();
    give(b, 'silence');
    const eb = spawnEnemy(b, 'guard', far, ROW_Y);
    eb.angle = Math.PI;
    eb.wanderT = 99;
    run(b, 0.5, pace);
    expect(eb.state).toBe('idle');
    expect(eb.visible).toBe(false);
    // 枪声也被吞掉
    run(b, 0.2, { fire: true, aimX: X0, aimY: ROW_Y - 5 });
    expect(eb.state).toBe('idle');
  });

  it('霜冻心核：附近的敌人慢一半；站定 1.6 秒自己冻住，冻住时动不了、读条全断', () => {
    const raid = open();
    give(raid, 'frost');
    const e = spawnEnemy(raid, 'guard', X0 + 4, ROW_Y);
    e.stun = 99;
    run(raid, RULES.frost.stillSeconds - 0.2, pace);
    expect(e.slowed).toBe(true);
    expect(raid.player.frozen).toBe(0);
    run(raid, RULES.frost.stillSeconds + 0.1);
    expect(raid.player.frozen).toBeGreaterThan(0);
    expect(raid.stats.penalty.frost).toBe(1);
    const x = raid.player.x;
    run(raid, 0.5, { moveX: 1, fire: true });
    expect(raid.player.x).toBe(x);
    expect(raid.stats.shots).toBe(0);
    run(raid, RULES.frost.frozenSeconds, pace);
    expect(raid.player.frozen).toBe(0);
  });

  it('霜冻心核背着走不了滑索：三秒的站定读条撑不过 1.6 秒', () => {
    const raid = open();
    give(raid, 'frost');
    const zip = raid.map.exfils.find((e) => e.id === 'zipline')!;
    raid.player.x = zip.x;
    raid.player.y = zip.y;
    run(raid, 12, { interact: true });
    expect(raid.over).toBeNull();
    expect(raid.stats.penalty.frost).toBeGreaterThan(1);
  });

  it('铅锚：伤害只吃六成；冲刺按了没用', () => {
    const raid = open();
    give(raid, 'anchor');
    enemyBullet(raid, X0 - 2, ROW_Y, 15, 0, 20);
    run(raid, 0.4, pace);
    expect(PLAYER.hp - raid.player.hp).toBeCloseTo(20 * RULES.anchor.damageMult, 5);
    const x = raid.player.x;
    run(raid, 0.3, { dash: true, moveX: 1 });
    expect(raid.player.x - x).toBeLessThan(PLAYER.speed * 0.3 + 0.2);
    expect(raid.stats.penalty.anchor).toBeGreaterThan(0);
  });

  it('饥饿钱袋：悬赏金三倍；每秒吃钱，钱吃光了吃血', () => {
    const raid = open();
    give(raid, 'purse');
    raid.cash = 100;
    run(raid, 1, pace);
    expect(raid.cash).toBeCloseTo(100 - RULES.purse.eatPerSecond, 0);
    expect(raid.player.hp).toBe(PLAYER.hp);
    run(raid, 3, pace);
    expect(raid.cash).toBe(0);
    expect(raid.player.hp).toBeLessThan(PLAYER.hp - 1);
    const e = spawnEnemy(raid, 'drone', raid.player.x + 4, ROW_Y);
    e.hp = 1;
    e.stun = 99;
    run(raid, 0.5, { fire: true });
    expect(raid.cashDrops[0]?.amount ?? raid.cash).toBeGreaterThanOrEqual(ENEMIES.drone.bounty * RULES.purse.cashMult - RULES.purse.eatPerSecond);
  });

  it('归巢信标：撤离时间减半；倒计时到了就炸，放进隔离箱暂停', () => {
    const raid = open();
    give(raid, 'homing');
    const heli = raid.map.exfils.find((e) => e.id === 'heli')!;
    raid.player.x = heli.x;
    raid.player.y = heli.y;
    run(raid, 0.1);
    expect(raid.exfil!.need).toBeCloseTo(heli.time * RULES.homing.exfilMult, 5);

    const b = open();
    give(b, 'homing');
    b.pack[0]!.fuse = 1;
    run(b, 0.05, { seal: 0 });
    run(b, 3, pace);
    expect(b.sealed.length).toBe(1);
    run(b, 0.05, { unseal: 0 });
    run(b, 1.2, pace);
    expect(b.pack.length).toBe(0);
    expect(b.player.hp).toBeCloseTo(PLAYER.hp - RULES.homing.blast, 5);
    expect(b.stats.penalty.homing).toBe(1);
  });

  it('逆向重力盒：正面的子弹弹回去打死开枪的人；背后的吃双倍', () => {
    const raid = open();
    give(raid, 'gravity');
    const e = spawnEnemy(raid, 'drone', X0 + 8, ROW_Y);
    e.stun = 99;
    e.hp = 5;
    const b: Bullet = { x: X0 + 4, y: ROW_Y, vx: -15, vy: 0, damage: 10, radius: 0.14, range: 30, fromPlayer: false, shooter: e.id, shooterKind: 'drone', unseen: false, bounces: 0, wild: false, chain: 0, crit: false, reflected: false };
    raid.bullets.push(b);
    run(raid, 1, pace);
    expect(raid.player.hp).toBe(PLAYER.hp);
    expect(raid.stats.kills).toBe(1);
    // 背后来的
    enemyBullet(raid, raid.player.x - 3, ROW_Y, 15, 0, 10);
    run(raid, 0.5, pace);
    expect(PLAYER.hp - raid.player.hp).toBeCloseTo(10 * RULES.gravity.backMult, 5);
    expect(raid.stats.penalty.gravity).toBe(1);
  });

  it('贪婪怀表：别的奇物加价；敌人也快；到点叫来增援', () => {
    expect(haulValue([{ uid: 1, id: 'watch', fuse: 0 }, { uid: 2, id: 'crown', fuse: 0 }])).toBe(ANOMALIES.watch.value + Math.round(ANOMALIES.crown.value * (1 + RULES.watch.valueBonus)));
    const raid = open();
    give(raid, 'watch');
    run(raid, RULES.watch.waveEvery + 0.5, pace);
    expect(raid.enemies.length).toBe(2);
    expect(raid.stats.penalty.watch).toBe(1);
  });

  it('镜像棱镜：一枪三发；子弹撞墙弹回来打自己', () => {
    const raid = open();
    give(raid, 'prism');
    // 贴着西墙朝墙开枪
    raid.player.x = 6.2;
    run(raid, DT, { fire: true, aimX: 0, aimY: ROW_Y });
    expect(raid.bullets.length).toBe(3);
    run(raid, 0.5, { aimX: 0, aimY: ROW_Y });
    expect(raid.player.hp).toBeLessThan(PLAYER.hp);
    expect(raid.stats.penalty.prism).toBeGreaterThan(0);
  });

  it('回声石：每一枪半秒后原地再响一次；每次受伤一秒后再疼一半', () => {
    const raid = open();
    give(raid, 'echo');
    run(raid, 0.02, { fire: true });
    expect(raid.stats.shots).toBe(1);
    run(raid, RULES.echo.delay + 0.1, pace);
    expect(raid.stats.shots).toBe(2);
    enemyBullet(raid, raid.player.x - 2, ROW_Y, 15, 0, 20);
    run(raid, 0.5, pace);
    expect(raid.player.hp).toBeCloseTo(PLAYER.hp - 20, 5);
    run(raid, RULES.echo.hurtDelay, pace);
    expect(raid.player.hp).toBeCloseTo(PLAYER.hp - 20 - 20 * RULES.echo.repeatHurt, 5);
    expect(raid.stats.penalty.echo).toBe(1);
  });

  it('尖叫金像：站定就尖啸——远处的守卫全朝你来，近处的被震晕；一直走就不叫', () => {
    const raid = open();
    give(raid, 'idol');
    const near = spawnEnemy(raid, 'guard', X0 + 3, ROW_Y + 2);
    near.angle = 0;
    near.wanderT = 99;
    // 隔着墙、三十米内
    const far = spawnEnemy(raid, 'guard', 26.25, 53.75);
    far.wanderT = 99;
    raid.player.aim = Math.PI;
    near.stun = RULES.idol.stillSeconds + 0.3;
    run(raid, RULES.idol.stillSeconds - 0.1, pace);
    expect(raid.stats.penalty.idol ?? 0).toBe(0);
    run(raid, RULES.idol.stillSeconds + 0.1);
    expect(raid.stats.penalty.idol).toBe(1);
    expect(far.hunt).toBeGreaterThan(0);
    expect(far.state).toBe('alert');
    expect(near.stun).toBeGreaterThan(0);
  });

  it('过载核芯：跑得快、电弧弹射；每枪堆热，打满就地熔毁；停火一阵才散热', () => {
    const raid = open();
    give(raid, 'core');
    const x = raid.player.x;
    run(raid, 1, { moveX: 1 });
    expect(raid.player.x - x).toBeCloseTo(PLAYER.speed * RULES.core.speedMult, 1);
    // 电弧
    const a = spawnEnemy(raid, 'guard', raid.player.x + 4, ROW_Y);
    const b = spawnEnemy(raid, 'guard', raid.player.x + 6, ROW_Y + 2);
    a.stun = 99;
    b.stun = 99;
    run(raid, 0.4, { fire: true });
    expect(b.hp).toBeLessThan(b.maxHp);
    expect(raid.player.heat).toBeGreaterThan(0);
    // 散热：停火一阵之后才降
    const h = raid.player.heat;
    raid.player.sinceFire = 0;
    run(raid, RULES.core.coolDelay - 0.1, pace);
    expect(raid.player.heat).toBe(h);
    run(raid, 0.5, pace);
    expect(raid.player.heat).toBeLessThan(h);
    // 打满
    raid.enemies.length = 0;
    run(raid, 12, { fire: true });
    expect(raid.stats.penalty.core).toBeGreaterThan(0);
    expect(raid.player.hp).toBeLessThanOrEqual(PLAYER.hp - RULES.core.blast);
  });

  it('嗜血圣杯：一直流血，能流死；击杀回血并爆一圈', () => {
    const raid = open();
    give(raid, 'chalice');
    run(raid, 5, pace);
    expect(raid.player.hp).toBeCloseTo(PLAYER.hp - 5 * RULES.chalice.drain, 1);
    const e = spawnEnemy(raid, 'drone', raid.player.x + 4, ROW_Y);
    const bystander = spawnEnemy(raid, 'guard', raid.player.x + 2, ROW_Y + 2);
    e.hp = 1;
    e.stun = 99;
    bystander.stun = 99;
    raid.player.hp = 50;
    const hp = raid.player.hp;
    run(raid, 0.4, { fire: true });
    expect(raid.player.hp).toBeGreaterThan(hp + RULES.chalice.heal - 2);
    expect(bystander.hp).toBe(bystander.maxHp - RULES.chalice.nova);
    raid.enemies.length = 0;
    run(raid, 80, pace);
    expect(raid.over?.extracted).toBe(false);
    expect(raid.over?.cause).toBe('chalice');
  });

  it('窥视之眼：隔墙看得见人；被直视够久，脚下落天罚，走开就躲得掉', () => {
    const raid = open();
    give(raid, 'eye');
    const hidden = spawnEnemy(raid, 'guard', 26.25, 53.75);
    const watcher = spawnEnemy(raid, 'turret', X0 + 9, ROW_Y);
    watcher.angle = Math.PI;
    watcher.fireCd = 999;
    run(raid, 0.3, pace);
    expect(hidden.visible).toBe(true);
    run(raid, RULES.eye.gazeSeconds + 0.3, pace);
    expect(raid.strikes.length).toBe(1);
    expect(raid.stats.penalty.eye).toBe(1);
    // 站着不走：挨上
    const hp = raid.player.hp;
    watcher.hp = 0;
    run(raid, RULES.eye.strikeDelay + 0.1, pace);
    expect(hp - raid.player.hp).toBeCloseTo(RULES.eye.strikeDamage, 5);
  });

  it('猩红王冠：打人双倍，挨打一倍七五', () => {
    const raid = open();
    give(raid, 'crown');
    const e = spawnEnemy(raid, 'guard', X0 + 4, ROW_Y);
    e.stun = 99;
    run(raid, 0.3, { fire: true });
    expect((e.maxHp - e.hp) % (SIDEARM.damage * RULES.crown.damageMult)).toBe(0);
    expect(e.hp).toBeLessThan(e.maxHp);
    e.hp = 0;
    enemyBullet(raid, raid.player.x - 2, ROW_Y, 15, 0, 20);
    run(raid, 0.5, pace);
    expect(PLAYER.hp - raid.player.hp).toBeCloseTo(20 * RULES.crown.hurtMult, 5);
  });
});

describe('局外', () => {
  it('带出去的变现、第一次带出的解封图鉴并发奖金；阵亡只算隔离箱', () => {
    const meta = newMeta();
    const d = settle(meta, { extracted: true, exfil: 'heli', cause: null, kept: [{ uid: 1, id: 'crown', fuse: 0 }, { uid: 2, id: 'frost', fuse: 0 }], lost: [], cash: 900, time: 200 });
    expect(d.unlocked).toEqual(['crown', 'frost']);
    expect(d.total).toBe(ANOMALIES.crown.value + ANOMALIES.frost.value + 900 + 2 * 1500);
    expect(meta.cash).toBe(d.total);
    const d2 = settle(meta, { extracted: false, exfil: null, cause: 'guard', kept: [{ uid: 3, id: 'frost', fuse: 0 }], lost: [{ uid: 4, id: 'idol', fuse: 0 }], cash: 0, time: 90 });
    expect(d2.unlocked).toEqual([]);
    expect(d2.total).toBe(ANOMALIES.frost.value);
    expect(meta.deaths).toBe(1);
    expect(meta.codex).toEqual(['crown', 'frost']);
  });

  it('军械库：图鉴不够不卖、钱不够不卖、买过不再卖；存档读得回来', () => {
    const meta = newMeta();
    meta.cash = 1e6;
    expect(canBuy(meta, 'case2')).toBe('codex');
    expect(canBuy(meta, 'medkit')).toBe('ok');
    expect(buy(meta, 'medkit')).toBe(true);
    expect(canBuy(meta, 'medkit')).toBe('owned');
    meta.cash = 0;
    meta.codex = [...ANOMALY_IDS];
    expect(canBuy(meta, 'case2')).toBe('cash');
    expect(loadMeta(saveMeta(meta))).toEqual(meta);
    expect(loadMeta('不是 JSON')).toEqual(newMeta());
    expect(GEAR.every((g) => !/减半|减少.*诅咒/.test(g.desc))).toBe(true);
  });
});
