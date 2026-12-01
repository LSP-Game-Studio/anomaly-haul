// 一局潜入的模拟：固定步长（60 Hz）、确定（同种子同输入同结果）、不碰 DOM。
// 画面和声音只读这里的状态和每个 tick 吐出来的事件（raid.events）；机器人（tools/sim）和真人走的是同一个 step()。
//
// 一个 tick 的顺序：主角（背包操作 → 移动 → 开枪 → 交互）→ 奇物的规程 → 敌人 → 子弹 → 延时的事（天罚、回声、诱饵）→ 捡钱 → 撤离。
import { ANOMALIES, POOL, RULES } from './anomalies';
import type { AnomalyId } from './anomalies';
import { ALARM, DECOY, DT, ENEMIES, ENEMY_AI, INTERACT, PLAYER, SIDEARM, ZIPLINE_CARRY } from './defs';
import type { EnemyKind, EnemySpec, GearId } from './defs';
import { CELL, PathFinder, buildFacility, isSolid, lineOfSight, resolveCircle } from './map';
import type { ExfilId, ExfilSpec, FacilityMap, PodSlot, Zone } from './map';
import { Rng } from './rng';

export interface Input {
  /** 移动方向（不必归一化，长度超过 1 按 1 算） */
  moveX: number;
  moveY: number;
  /** 准星指着的地面点 */
  aimX: number;
  aimY: number;
  fire: boolean;
  /** 下面几个是"按下的那一下"：置 true 的那个 tick 生效 */
  dash: boolean;
  reload: boolean;
  medkit: boolean;
  decoy: boolean;
  /** 按住 */
  interact: boolean;
  /** 丢掉背包第几格（-1 = 不丢） */
  drop: number;
  /** 把背包第几格放进隔离箱（-1 = 不放） */
  seal: number;
  /** 把隔离箱第几格取回背包（-1 = 不取） */
  unseal: number;
}

export function emptyInput(): Input {
  return { moveX: 0, moveY: 0, aimX: 0, aimY: 0, fire: false, dash: false, reload: false, medkit: false, decoy: false, interact: false, drop: -1, seal: -1, unseal: -1 };
}

export interface PackItem {
  uid: number;
  id: AnomalyId;
  /** 归巢信标的倒计时（秒）；别的奇物不用 */
  fuse: number;
}

export interface Player {
  x: number;
  y: number;
  /** 朝向（弧度，atan2(y, x)） */
  aim: number;
  hp: number;
  maxHp: number;
  ammo: number;
  reloading: number;
  fireCd: number;
  dashCd: number;
  dashTime: number;
  dashDx: number;
  dashDy: number;
  invuln: number;
  medkits: number;
  medkitCd: number;
  decoys: number;
  /** 这一个 tick 实际走得多快（米/秒） */
  speed: number;
  /** 站着不动多久了 */
  still: number;
  /** 冻住还剩多久 */
  frozen: number;
  /** 过载核芯的热量 0–1、离上一枪多久 */
  heat: number;
  sinceFire: number;
  /** 窥视之眼：被直视累计多久 */
  gaze: number;
  /** 逆向重力盒：离下一次能弹还有多久 */
  reflectCd: number;
  /** 这一局刚受过伤（画面闪红用） */
  hurtFlash: number;
}

export type EnemyState = 'idle' | 'alert' | 'windup' | 'burst' | 'return';

export interface Enemy {
  id: number;
  kind: EnemyKind;
  spec: EnemySpec;
  zone: Zone;
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  angle: number;
  state: EnemyState;
  homeX: number;
  homeY: number;
  /** 巡逻：下一个去处和歇多久 */
  wanderX: number;
  wanderY: number;
  wanderT: number;
  lastSeenX: number;
  lastSeenY: number;
  alertT: number;
  /** 这段时间里一直知道你在哪（尖啸、警报、增援） */
  hunt: number;
  windup: number;
  burstLeft: number;
  burstT: number;
  fireCd: number;
  path: { x: number; y: number }[] | null;
  pathI: number;
  repathT: number;
  pathGoalX: number;
  pathGoalY: number;
  stun: number;
  /** 上一次感知的结果：它看不看得见目标、你看不看得见它 */
  sees: boolean;
  visible: boolean;
  /** 在霜冻力场里 */
  slowed: boolean;
  strafeDir: number;
  strafeT: number;
  /** 这一下瞄的是诱饵 */
  aimDecoy: boolean;
  moving: boolean;
  hitFlash: number;
}

export interface Bullet {
  x: number;
  y: number;
  vx: number;
  vy: number;
  damage: number;
  radius: number;
  /** 还能飞多远 */
  range: number;
  fromPlayer: boolean;
  /** 谁开的（敌人的 id；主角 = -1） */
  shooter: number;
  shooterKind: EnemyKind | null;
  /** 开枪时主角看不看得见那个敌人（静默黑匣的规程记账用） */
  unseen: boolean;
  /** 还能在墙上弹几次 */
  bounces: number;
  /** 弹过了：照样打主角 */
  wild: boolean;
  /** 命中后还能弹射几道电弧 */
  chain: number;
  crit: boolean;
  reflected: boolean;
}

export interface Pod extends PodSlot {
  anomaly: AnomalyId;
  opened: boolean;
}

export interface Drop {
  uid: number;
  id: AnomalyId;
  x: number;
  y: number;
  fuse: number;
}

export interface CashDrop {
  x: number;
  y: number;
  amount: number;
}

export interface Strike {
  x: number;
  y: number;
  t: number;
  total: number;
  radius: number;
  damage: number;
}

export interface Decoy {
  x: number;
  y: number;
  t: number;
}

export type InteractKind = 'pod' | 'crate' | 'switch' | 'drop';

export type DeathCause = EnemyKind | AnomalyId | 'unknown';

export type RaidEvent =
  | { type: 'shot'; x: number; y: number; angle: number; byPlayer: boolean; kind: EnemyKind | null; silent: boolean; echo: boolean }
  | { type: 'hit'; x: number; y: number; damage: number; crit: boolean; enemy: number }
  | { type: 'arc'; x0: number; y0: number; x1: number; y1: number }
  | { type: 'kill'; x: number; y: number; kind: EnemyKind; boss: boolean }
  | { type: 'hurt'; damage: number; cause: DeathCause; back: boolean; echo: boolean }
  | { type: 'wall'; x: number; y: number; ricochet: boolean }
  | { type: 'reflect'; x: number; y: number }
  | { type: 'pickup'; id: AnomalyId; sealed: boolean; x: number; y: number }
  | { type: 'drop'; id: AnomalyId }
  | { type: 'seal'; id: AnomalyId; sealed: boolean }
  | { type: 'crate'; x: number; y: number; cash: number }
  | { type: 'cash'; amount: number }
  | { type: 'scream'; x: number; y: number; pulled: number }
  | { type: 'freeze' }
  | { type: 'thaw' }
  | { type: 'meltdown'; x: number; y: number }
  | { type: 'nova'; x: number; y: number }
  | { type: 'strikeWarn'; x: number; y: number; radius: number; delay: number }
  | { type: 'strike'; x: number; y: number; radius: number }
  | { type: 'homingBlast'; x: number; y: number }
  | { type: 'wave'; reason: 'watch' | 'heli' | 'switch' | 'breach'; count: number }
  | { type: 'alarm' }
  | { type: 'spotted'; enemy: number }
  | { type: 'dash' }
  | { type: 'dashDenied' }
  | { type: 'reload' }
  | { type: 'reloaded' }
  | { type: 'empty' }
  | { type: 'medkit'; heal: number }
  | { type: 'decoy'; x: number; y: number }
  | { type: 'deny'; reason: 'packFull' | 'caseFull' | 'unsealable' | 'elevatorLocked' | 'freightLocked' }
  | { type: 'exfilStart'; id: ExfilId }
  | { type: 'over'; extracted: boolean };

export interface RaidOptions {
  seed: number;
  /** 带进来的军械库装备 */
  gear?: readonly GearId[];
  /** 指定各个收容舱放什么（测试、模拟用）；不写按种子抽 */
  podAnomalies?: readonly AnomalyId[];
  /** 不放敌人（测试用） */
  noEnemies?: boolean;
}

export interface RaidStats {
  kills: number;
  shots: number;
  damageTaken: number;
  /** 各条规程咬了几次、咬掉多少血 */
  penalty: Partial<Record<AnomalyId, number>>;
  penaltyHp: Partial<Record<AnomalyId, number>>;
  /** 背过哪些奇物（没封箱地带着走过） */
  carried: Partial<Record<AnomalyId, number>>;
}

export interface RaidResult {
  extracted: boolean;
  exfil: ExfilId | null;
  cause: DeathCause | null;
  /** 带出去的（撤离：背包 + 箱；阵亡：只有箱；滑索：箱 + 最值钱的两件） */
  kept: PackItem[];
  lost: PackItem[];
  cash: number;
  time: number;
}

export interface Raid {
  seed: number;
  tick: number;
  time: number;
  rng: Rng;
  map: FacilityMap;
  paths: PathFinder;
  gear: ReadonlySet<GearId>;
  player: Player;
  pack: PackItem[];
  sealed: PackItem[];
  packSlots: number;
  caseSlots: number;
  enemies: Enemy[];
  bullets: Bullet[];
  pods: Pod[];
  crates: { x: number; y: number; opened: boolean }[];
  drops: Drop[];
  cashDrops: CashDrop[];
  strikes: Strike[];
  decoys: Decoy[];
  /** 回声石：排着队的回声枪和回声伤害 */
  echoShots: { t: number; x: number; y: number; angle: number }[];
  echoHurts: { t: number; damage: number }[];
  /** 局里捡到的现金（撤离才算数） */
  cash: number;
  powerOn: boolean;
  alarm: boolean;
  heliSquad: boolean;
  watchT: number;
  /** 正在读条的交互 */
  interact: { kind: InteractKind; index: number; progress: number; need: number } | null;
  /** 做完一件事之后要松开交互键才接着做 */
  interactLatch: boolean;
  /** 离得最近、够得着的交互对象（界面提示用） */
  nearby: { kind: InteractKind; index: number } | null;
  exfil: { id: ExfilId; progress: number; need: number } | null;
  /** 站在哪个撤离点里（包括没开的：界面提示"先拉闸"） */
  exfilAt: ExfilId | null;
  events: RaidEvent[];
  stats: RaidStats;
  lastHurt: DeathCause;
  over: RaidResult | null;
  nextUid: number;
}

const TAU = Math.PI * 2;

/** 奇物在不在背包里（生效中；隔离箱里的不算） */
export function has(raid: Raid, id: AnomalyId): boolean {
  for (const it of raid.pack) if (it.id === id) return true;
  return false;
}

function note(raid: Raid, id: AnomalyId, hp = 0): void {
  raid.stats.penalty[id] = (raid.stats.penalty[id] ?? 0) + 1;
  if (hp > 0) raid.stats.penaltyHp[id] = (raid.stats.penaltyHp[id] ?? 0) + hp;
}

/** 这一堆奇物值多少（贪婪怀表给别的加价） */
export function haulValue(items: readonly PackItem[]): number {
  const watch = items.some((i) => i.id === 'watch');
  let v = 0;
  for (const it of items) {
    const base = ANOMALIES[it.id].value;
    v += it.id !== 'watch' && watch ? Math.round(base * (1 + RULES.watch.valueBonus)) : base;
  }
  return v;
}

/** 滑索带得走哪些：隔离箱 + 背包里最值钱的几件 */
export function ziplinePlan(raid: Raid): { kept: PackItem[]; lost: PackItem[] } {
  const sorted = [...raid.pack].sort((a, b) => ANOMALIES[b.id].value - ANOMALIES[a.id].value);
  return { kept: [...raid.sealed, ...sorted.slice(0, ZIPLINE_CARRY)], lost: sorted.slice(ZIPLINE_CARRY) };
}

/** 这个撤离点现在能不能用 */
export function exfilOpen(raid: Raid, id: ExfilId): boolean {
  if (id === 'elevator') return raid.powerOn;
  if (id === 'freight') return raid.gear.has('keycard') && !raid.alarm;
  return true;
}

/** 这一局有哪些撤离点（没买钥匙卡就没有货运门） */
export function exfilList(raid: Raid): ExfilSpec[] {
  return raid.map.exfils.filter((e) => e.id !== 'freight' || raid.gear.has('keycard'));
}

export function createRaid(o: RaidOptions): Raid {
  const map = buildFacility();
  const rng = new Rng(o.seed);
  const gear = new Set<GearId>(o.gear ?? []);
  // 抽奇物：三档各自洗牌，按收容舱的档发；祭坛永远是王冠
  const decks = { stable: rng.shuffle(POOL.stable), variant: rng.shuffle(POOL.variant), disaster: rng.shuffle(POOL.disaster) };
  const pods: Pod[] = map.pods.map((slot, i) => {
    const forced = o.podAnomalies?.[i];
    const anomaly: AnomalyId = forced ?? (slot.tier === 'altar' || slot.tier === 'apex' ? 'crown' : decks[slot.tier].pop()!);
    return { ...slot, anomaly, opened: false };
  });
  const raid: Raid = {
    seed: o.seed,
    tick: 0,
    time: 0,
    rng,
    map,
    paths: new PathFinder(map),
    gear,
    player: {
      x: map.spawn.x,
      y: map.spawn.y,
      aim: 0,
      hp: PLAYER.hp,
      maxHp: PLAYER.hp,
      ammo: SIDEARM.mag,
      reloading: 0,
      fireCd: 0,
      dashCd: 0,
      dashTime: 0,
      dashDx: 0,
      dashDy: 0,
      invuln: 0,
      medkits: PLAYER.medkits + (gear.has('medkit') ? 1 : 0),
      medkitCd: 0,
      decoys: gear.has('decoy') ? DECOY.charges : 0,
      speed: 0,
      still: 0,
      frozen: 0,
      heat: 0,
      sinceFire: 99,
      gaze: 0,
      reflectCd: 0,
      hurtFlash: 0,
    },
    pack: [],
    sealed: [],
    packSlots: PLAYER.packSlots + (gear.has('slot4') ? 1 : 0),
    caseSlots: PLAYER.caseSlots + (gear.has('case2') ? 1 : 0),
    enemies: [],
    bullets: [],
    pods,
    crates: map.crates.map((c) => ({ ...c, opened: false })),
    drops: [],
    cashDrops: [],
    strikes: [],
    decoys: [],
    echoShots: [],
    echoHurts: [],
    cash: 0,
    powerOn: false,
    alarm: false,
    heliSquad: false,
    watchT: RULES.watch.waveEvery,
    interact: null,
    interactLatch: false,
    nearby: null,
    exfil: null,
    exfilAt: null,
    events: [],
    stats: { kills: 0, shots: 0, damageTaken: 0, penalty: {}, penaltyHp: {}, carried: {} },
    lastHurt: 'unknown',
    over: null,
    nextUid: 1,
  };
  if (!o.noEnemies) for (const s of map.enemies) spawnEnemy(raid, s.kind, s.x, s.y, s.zone);
  return raid;
}

export function spawnEnemy(raid: Raid, kind: EnemyKind, x: number, y: number, zone: Zone = 'green'): Enemy {
  const spec = ENEMIES[kind];
  const e: Enemy = {
    id: raid.nextUid++,
    kind,
    spec,
    zone,
    x,
    y,
    hp: spec.hp,
    maxHp: spec.hp,
    angle: raid.rng.range(0, TAU),
    state: 'idle',
    homeX: x,
    homeY: y,
    wanderX: x,
    wanderY: y,
    wanderT: raid.rng.range(0.5, 3),
    lastSeenX: x,
    lastSeenY: y,
    alertT: 0,
    hunt: 0,
    windup: 0,
    burstLeft: 0,
    burstT: 0,
    fireCd: raid.rng.range(0.3, 0.9),
    path: null,
    pathI: 0,
    repathT: 0,
    pathGoalX: x,
    pathGoalY: y,
    stun: 0,
    sees: false,
    visible: false,
    slowed: false,
    strafeDir: raid.rng.chance(0.5) ? 1 : -1,
    strafeT: raid.rng.range(1, 2.4),
    aimDecoy: false,
    moving: false,
    hitFlash: 0,
  };
  raid.enemies.push(e);
  return e;
}

/** 一队增援：从离主角最近、又看不见主角的入口进来，直奔主角 */
function spawnSquad(raid: Raid, kinds: readonly EnemyKind[], reason: 'watch' | 'heli' | 'switch' | 'breach'): void {
  const p = raid.player;
  const points = [...raid.map.reinforce].sort((a, b) => Math.hypot(a.x - p.x, a.y - p.y) - Math.hypot(b.x - p.x, b.y - p.y));
  const spot = points.find((s) => Math.hypot(s.x - p.x, s.y - p.y) > 12 && !lineOfSight(raid.map, s.x, s.y, p.x, p.y)) ?? points[points.length - 1]!;
  let k = 0;
  for (const kind of kinds) {
    const pos = { x: spot.x + ((k % 2) - 0.5) * 1.2, y: spot.y + (Math.floor(k / 2) - 0.5) * 1.2 };
    resolveCircle(raid.map, pos, ENEMIES[kind].radius);
    const e = spawnEnemy(raid, kind, pos.x, pos.y, 'green');
    e.state = 'alert';
    e.hunt = 90;
    e.lastSeenX = p.x;
    e.lastSeenY = p.y;
    k++;
  }
  raid.events.push({ type: 'wave', reason, count: kinds.length });
}

/** 摆在地上的东西（收容舱、补给箱、配电柜）挡人：把圆推出去。原地改 p */
function resolveProps(raid: Raid, p: { x: number; y: number }, r: number): void {
  const push = (x: number, y: number, pr: number): void => {
    const dx = p.x - x;
    const dy = p.y - y;
    const min = pr + r;
    const d2 = dx * dx + dy * dy;
    if (d2 >= min * min) return;
    const d = Math.sqrt(d2);
    if (d < 1e-6) {
      p.x = x + min;
      return;
    }
    p.x = x + (dx / d) * min;
    p.y = y + (dy / d) * min;
  };
  for (const pod of raid.pods) push(pod.x, pod.y, INTERACT.podRadius);
  for (const c of raid.crates) push(c.x, c.y, INTERACT.crateRadius);
  push(raid.map.powerSwitch.x, raid.map.powerSwitch.y, INTERACT.switchRadius);
}

// ───────────────────────── 伤害 ─────────────────────────

function hurtPlayer(raid: Raid, raw: number, cause: DeathCause, o: { back?: boolean; echo?: boolean; pierce?: boolean; unseen?: boolean } = {}): number {
  const p = raid.player;
  if (raid.over !== null || raw <= 0) return 0;
  if (p.invuln > 0 && !o.pierce) return 0;
  let dmg = raw;
  if (!o.echo && !o.pierce) {
    if (has(raid, 'crown')) {
      const extra = dmg * (RULES.crown.hurtMult - 1);
      dmg += extra;
      note(raid, 'crown', extra);
    }
    if (o.back && has(raid, 'gravity')) {
      note(raid, 'gravity', dmg * (RULES.gravity.backMult - 1));
      dmg *= RULES.gravity.backMult;
    }
    if (has(raid, 'anchor')) dmg *= RULES.anchor.damageMult;
  }
  if (o.unseen && has(raid, 'silence')) note(raid, 'silence', dmg);
  if (!o.echo && has(raid, 'echo') && cause !== 'chalice' && cause !== 'purse') raid.echoHurts.push({ t: RULES.echo.hurtDelay, damage: dmg * RULES.echo.repeatHurt });
  p.hp -= dmg;
  p.hurtFlash = 0.35;
  raid.stats.damageTaken += dmg;
  raid.lastHurt = cause;
  raid.events.push({ type: 'hurt', damage: dmg, cause, back: o.back === true && has(raid, 'gravity'), echo: o.echo === true });
  return dmg;
}

function damageEnemy(raid: Raid, e: Enemy, dmg: number, crit: boolean, chain: number): void {
  if (e.hp <= 0) return;
  e.hp -= dmg;
  e.hitFlash = 0.12;
  raid.events.push({ type: 'hit', x: e.x, y: e.y, damage: dmg, crit, enemy: e.id });
  if (e.state === 'idle' || e.state === 'return') {
    e.state = 'alert';
    e.fireCd = Math.max(e.fireCd, 0.25);
  }
  e.alertT = ENEMY_AI.searchSeconds;
  e.lastSeenX = raid.player.x;
  e.lastSeenY = raid.player.y;
  // 过载核芯：电弧弹到附近的敌人身上
  if (chain > 0) {
    const near = raid.enemies
      .filter((o) => o !== e && o.hp > 0 && Math.hypot(o.x - e.x, o.y - e.y) <= RULES.core.chainRadius)
      .sort((a, b) => Math.hypot(a.x - e.x, a.y - e.y) - Math.hypot(b.x - e.x, b.y - e.y))
      .slice(0, chain);
    for (const o of near) {
      raid.events.push({ type: 'arc', x0: e.x, y0: e.y, x1: o.x, y1: o.y });
      damageEnemy(raid, o, Math.max(4, dmg * RULES.core.chainRatio), false, 0);
    }
  }
  if (e.hp <= 0) killEnemy(raid, e);
}

function killEnemy(raid: Raid, e: Enemy): void {
  raid.stats.kills++;
  raid.events.push({ type: 'kill', x: e.x, y: e.y, kind: e.kind, boss: e.spec.boss === true });
  let bounty = e.spec.bounty;
  if (has(raid, 'idol')) bounty *= RULES.idol.bountyMult;
  if (has(raid, 'purse')) bounty *= RULES.purse.cashMult;
  raid.cashDrops.push({ x: e.x, y: e.y, amount: bounty });
  if (has(raid, 'chalice')) {
    const p = raid.player;
    p.hp = Math.min(p.maxHp, p.hp + RULES.chalice.heal);
    raid.events.push({ type: 'nova', x: p.x, y: p.y });
    for (const o of raid.enemies) {
      if (o !== e && o.hp > 0 && Math.hypot(o.x - p.x, o.y - p.y) <= RULES.chalice.novaRadius) damageEnemy(raid, o, RULES.chalice.nova, false, 0);
    }
  }
}

/** 一圈爆炸：打敌人；hitPlayer 时也打主角。返回主角吃了多少 */
function blast(raid: Raid, x: number, y: number, radius: number, damage: number, cause: DeathCause, hitPlayer: boolean): number {
  for (const e of raid.enemies) {
    if (e.hp > 0 && Math.hypot(e.x - x, e.y - y) <= radius + e.spec.radius) damageEnemy(raid, e, damage, false, 0);
  }
  const p = raid.player;
  if (hitPlayer && Math.hypot(p.x - x, p.y - y) <= radius + PLAYER.radius) return hurtPlayer(raid, damage, cause);
  return 0;
}

// ───────────────────────── 背包 ─────────────────────────

function takeAnomaly(raid: Raid, id: AnomalyId, fuse: number, uid: number): boolean {
  const item: PackItem = { uid, id, fuse };
  const p = raid.player;
  if (raid.pack.length < raid.packSlots) {
    raid.pack.push(item);
    raid.events.push({ type: 'pickup', id, sealed: false, x: p.x, y: p.y });
    return true;
  }
  if (raid.sealed.length < raid.caseSlots && ANOMALIES[id].sealable) {
    raid.sealed.push(item);
    raid.events.push({ type: 'pickup', id, sealed: true, x: p.x, y: p.y });
    return true;
  }
  raid.events.push({ type: 'deny', reason: 'packFull' });
  return false;
}

function packOps(raid: Raid, input: Input): void {
  const p = raid.player;
  if (input.drop >= 0 && input.drop < raid.pack.length) {
    const it = raid.pack.splice(input.drop, 1)[0]!;
    const pos = { x: p.x + Math.cos(p.aim) * 0.9, y: p.y + Math.sin(p.aim) * 0.9 };
    resolveCircle(raid.map, pos, 0.4);
    raid.drops.push({ uid: it.uid, id: it.id, x: pos.x, y: pos.y, fuse: it.fuse });
    raid.events.push({ type: 'drop', id: it.id });
  }
  if (input.seal >= 0 && input.seal < raid.pack.length) {
    const it = raid.pack[input.seal]!;
    if (!ANOMALIES[it.id].sealable) raid.events.push({ type: 'deny', reason: 'unsealable' });
    else if (raid.sealed.length >= raid.caseSlots) raid.events.push({ type: 'deny', reason: 'caseFull' });
    else {
      raid.pack.splice(input.seal, 1);
      raid.sealed.push(it);
      raid.events.push({ type: 'seal', id: it.id, sealed: true });
    }
  }
  if (input.unseal >= 0 && input.unseal < raid.sealed.length) {
    if (raid.pack.length >= raid.packSlots) raid.events.push({ type: 'deny', reason: 'packFull' });
    else {
      const it = raid.sealed.splice(input.unseal, 1)[0]!;
      raid.pack.push(it);
      raid.events.push({ type: 'seal', id: it.id, sealed: false });
    }
  }
}

// ───────────────────────── 主角 ─────────────────────────

function firePlayerBullets(raid: Raid, x: number, y: number, angle: number, echo: boolean): void {
  const prism = has(raid, 'prism');
  const crown = has(raid, 'crown');
  const core = has(raid, 'core');
  const silent = has(raid, 'silence');
  const angles = prism ? [angle - RULES.prism.spread, angle, angle + RULES.prism.spread] : [angle];
  for (const a of angles) {
    raid.bullets.push({
      x: x + Math.cos(a) * 0.55,
      y: y + Math.sin(a) * 0.55,
      vx: Math.cos(a) * SIDEARM.speed,
      vy: Math.sin(a) * SIDEARM.speed,
      damage: SIDEARM.damage * (crown ? RULES.crown.damageMult : 1),
      radius: SIDEARM.radius,
      range: SIDEARM.range,
      fromPlayer: true,
      shooter: -1,
      shooterKind: null,
      unseen: false,
      bounces: prism ? RULES.prism.bounces : 0,
      wild: false,
      chain: core ? RULES.core.chain : 0,
      crit: crown,
      reflected: false,
    });
    if (core) raid.player.heat += RULES.core.heatPerShot;
  }
  raid.stats.shots++;
  raid.events.push({ type: 'shot', x, y, angle, byPlayer: true, kind: null, silent, echo });
  // 枪声：没消音就惊动附近的人（他们去枪响的地方看）
  if (!silent) {
    for (const e of raid.enemies) {
      if (e.hp <= 0 || e.state !== 'idle') continue;
      if (Math.hypot(e.x - x, e.y - y) <= SIDEARM.noise) {
        e.state = 'alert';
        e.alertT = ENEMY_AI.searchSeconds;
        e.lastSeenX = x;
        e.lastSeenY = y;
      }
    }
  }
}

function findNearby(raid: Raid): { kind: InteractKind; index: number } | null {
  const p = raid.player;
  let best: { kind: InteractKind; index: number } | null = null;
  let bd: number = INTERACT.reach;
  const consider = (kind: InteractKind, index: number, x: number, y: number): void => {
    const d = Math.hypot(x - p.x, y - p.y);
    if (d < bd) {
      bd = d;
      best = { kind, index };
    }
  };
  raid.drops.forEach((d, i) => consider('drop', i, d.x, d.y));
  raid.pods.forEach((d, i) => !d.opened && consider('pod', i, d.x, d.y));
  raid.crates.forEach((d, i) => !d.opened && consider('crate', i, d.x, d.y));
  if (!raid.powerOn) consider('switch', 0, raid.map.powerSwitch.x, raid.map.powerSwitch.y);
  return best;
}

function completeInteract(raid: Raid, kind: InteractKind, index: number): void {
  const p = raid.player;
  if (kind === 'pod') {
    const pod = raid.pods[index]!;
    if (takeAnomaly(raid, pod.anomaly, RULES.homing.fuse, raid.nextUid++)) {
      pod.opened = true;
      // 收容失效：灾级以上的舱一开，回收队就出发——越值钱的东西，带着它走出去的路越挤
      const tier = ANOMALIES[pod.anomaly].tier;
      if (tier === 'apex') spawnSquad(raid, ALARM.apexSquad, 'breach');
      else if (tier === 'disaster') spawnSquad(raid, ALARM.disasterSquad, 'breach');
    }
  } else if (kind === 'crate') {
    const c = raid.crates[index]!;
    c.opened = true;
    p.medkits = Math.min(PLAYER.medkitMax, p.medkits + 1);
    raid.cash += INTERACT.crateCash;
    raid.events.push({ type: 'crate', x: c.x, y: c.y, cash: INTERACT.crateCash });
  } else if (kind === 'switch') {
    raid.powerOn = true;
    raid.alarm = true;
    raid.events.push({ type: 'alarm' });
    for (const e of raid.enemies) {
      if (e.hp <= 0) continue;
      if (e.state === 'idle' || e.state === 'return') e.state = 'alert';
      e.hunt = Math.max(e.hunt, 30);
      e.lastSeenX = p.x;
      e.lastSeenY = p.y;
    }
    spawnSquad(raid, ALARM.switchSquad, 'switch');
  } else {
    const d = raid.drops[index]!;
    if (takeAnomaly(raid, d.id, d.fuse, d.uid)) raid.drops.splice(index, 1);
  }
}

function stepPlayer(raid: Raid, input: Input): void {
  const p = raid.player;
  const tempo = has(raid, 'watch') ? RULES.watch.tempo : 1;
  p.fireCd = Math.max(0, p.fireCd - DT * tempo);
  p.dashCd = Math.max(0, p.dashCd - DT);
  p.invuln = Math.max(0, p.invuln - DT);
  p.medkitCd = Math.max(0, p.medkitCd - DT);
  p.hurtFlash = Math.max(0, p.hurtFlash - DT);
  p.sinceFire += DT;
  p.reflectCd = Math.max(0, p.reflectCd - DT);

  const frozen = p.frozen > 0;
  if (frozen) {
    p.frozen -= DT;
    if (p.frozen <= 0) {
      p.frozen = 0;
      p.still = 0;
      raid.events.push({ type: 'thaw' });
    }
  }

  if (!frozen) packOps(raid, input);

  // 朝向：跟着准星
  if (!frozen) {
    const ax = input.aimX - p.x;
    const ay = input.aimY - p.y;
    if (ax * ax + ay * ay > 1e-4) p.aim = Math.atan2(ay, ax);
  }

  // 移动
  const ox = p.x;
  const oy = p.y;
  let speed = PLAYER.speed;
  if (has(raid, 'core')) speed *= RULES.core.speedMult;
  if (has(raid, 'gravity')) speed *= RULES.gravity.speedMult;
  if (!frozen) {
    if (input.dash) {
      if (has(raid, 'anchor')) {
        note(raid, 'anchor');
        raid.events.push({ type: 'dashDenied' });
      } else if (p.dashCd <= 0 && p.dashTime <= 0) {
        let dx = input.moveX;
        let dy = input.moveY;
        const l = Math.hypot(dx, dy);
        if (l < 0.1) {
          dx = Math.cos(p.aim);
          dy = Math.sin(p.aim);
        } else {
          dx /= l;
          dy /= l;
        }
        p.dashDx = dx;
        p.dashDy = dy;
        p.dashTime = PLAYER.dashTime;
        p.invuln = PLAYER.dashInvuln;
        p.dashCd = PLAYER.dashCooldown;
        raid.events.push({ type: 'dash' });
      }
    }
    if (p.dashTime > 0) {
      p.dashTime -= DT;
      p.x += p.dashDx * PLAYER.dashSpeed * DT;
      p.y += p.dashDy * PLAYER.dashSpeed * DT;
    } else {
      let mx = input.moveX;
      let my = input.moveY;
      const l = Math.hypot(mx, my);
      if (l > 1) {
        mx /= l;
        my /= l;
      }
      p.x += mx * speed * DT;
      p.y += my * speed * DT;
    }
    resolveProps(raid, p, PLAYER.radius);
    resolveCircle(raid.map, p, PLAYER.radius);
  }
  p.speed = Math.hypot(p.x - ox, p.y - oy) / DT;
  const still = p.speed < RULES.stillSpeed;
  p.still = still ? p.still + DT : 0;

  if (frozen) {
    raid.interact = null;
    raid.nearby = null;
    return;
  }

  // 开枪、换弹
  if (p.reloading > 0) {
    p.reloading -= DT * tempo;
    if (p.reloading <= 0) {
      p.reloading = 0;
      p.ammo = SIDEARM.mag;
      raid.events.push({ type: 'reloaded' });
    }
  } else if (input.reload && p.ammo < SIDEARM.mag) {
    p.reloading = SIDEARM.reload;
    raid.events.push({ type: 'reload' });
  } else if (input.fire && p.fireCd <= 0) {
    if (p.ammo <= 0) {
      p.reloading = SIDEARM.reload;
      raid.events.push({ type: 'reload' });
    } else {
      p.ammo--;
      p.fireCd = 1 / SIDEARM.rps;
      p.sinceFire = 0;
      firePlayerBullets(raid, p.x, p.y, p.aim, false);
      if (has(raid, 'echo')) raid.echoShots.push({ t: RULES.echo.delay, x: p.x, y: p.y, angle: p.aim });
      if (p.ammo <= 0) {
        p.reloading = SIDEARM.reload;
        raid.events.push({ type: 'reload' });
      }
    }
  }

  if (input.medkit && p.medkits > 0 && p.medkitCd <= 0 && p.hp < p.maxHp) {
    p.medkits--;
    p.medkitCd = 0.6;
    const heal = Math.min(PLAYER.medkitHeal, p.maxHp - p.hp);
    p.hp += heal;
    raid.events.push({ type: 'medkit', heal });
  }
  if (input.decoy && p.decoys > 0) {
    p.decoys--;
    raid.decoys.push({ x: p.x, y: p.y, t: DECOY.seconds });
    raid.events.push({ type: 'decoy', x: p.x, y: p.y });
  }

  // 交互：按住、站定读条（动了就断）；地上的奇物一按就捡。做完一件事要松开再按才做下一件
  raid.nearby = findNearby(raid);
  const near = raid.nearby;
  if (!input.interact) {
    raid.interact = null;
    raid.interactLatch = false;
  } else if (raid.interactLatch) {
    raid.interact = null;
  } else if (near === null || raid.exfilAt === 'zipline') {
    raid.interact = null;
  } else if (near.kind === 'drop') {
    completeInteract(raid, 'drop', near.index);
    raid.interactLatch = true;
  } else if (!still) {
    raid.interact = null;
  } else {
    if (raid.interact === null || raid.interact.kind !== near.kind || raid.interact.index !== near.index) {
      const need = near.kind === 'pod' ? INTERACT.podSeconds : near.kind === 'crate' ? INTERACT.crateSeconds : INTERACT.switchSeconds;
      const full = near.kind === 'pod' && raid.pack.length >= raid.packSlots && (raid.sealed.length >= raid.caseSlots || !ANOMALIES[raid.pods[near.index]!.anomaly].sealable);
      if (full) {
        raid.events.push({ type: 'deny', reason: 'packFull' });
        raid.interactLatch = true;
        raid.interact = null;
      } else raid.interact = { kind: near.kind, index: near.index, progress: 0, need };
    }
    const it = raid.interact;
    if (it !== null) {
      it.progress += DT;
      if (it.progress >= it.need) {
        completeInteract(raid, it.kind, it.index);
        raid.interact = null;
        raid.interactLatch = true;
      }
    }
  }
}

// ───────────────────────── 奇物的规程 ─────────────────────────

function stepRules(raid: Raid): void {
  const p = raid.player;
  for (const it of raid.pack) raid.stats.carried[it.id] = (raid.stats.carried[it.id] ?? 0) + DT;

  // 霜冻心核：站定就冻住
  if (has(raid, 'frost') && p.frozen <= 0 && p.still >= RULES.frost.stillSeconds) {
    p.frozen = RULES.frost.frozenSeconds;
    p.still = 0;
    raid.interact = null;
    if (raid.exfil !== null && raid.exfil.id === 'zipline') raid.exfil = null;
    note(raid, 'frost');
    raid.events.push({ type: 'freeze' });
  }
  // 尖叫金像：站定就尖啸
  if (has(raid, 'idol') && p.still >= RULES.idol.stillSeconds) {
    p.still = 0;
    let pulled = 0;
    for (const e of raid.enemies) {
      if (e.hp <= 0) continue;
      const d = Math.hypot(e.x - p.x, e.y - p.y);
      if (d <= RULES.idol.pullRadius) {
        if (e.state === 'idle' || e.state === 'return') e.state = 'alert';
        e.hunt = Math.max(e.hunt, 25);
        e.lastSeenX = p.x;
        e.lastSeenY = p.y;
        pulled++;
      }
      if (d <= RULES.idol.stunRadius) {
        e.stun = RULES.idol.stunSeconds;
        if (e.state === 'windup' || e.state === 'burst') e.state = 'alert';
      }
    }
    note(raid, 'idol');
    raid.events.push({ type: 'scream', x: p.x, y: p.y, pulled });
  }
  // 嗜血圣杯：一直流血
  if (has(raid, 'chalice')) {
    const d = RULES.chalice.drain * DT;
    p.hp -= d;
    raid.lastHurt = p.hp <= 0 ? 'chalice' : raid.lastHurt;
    raid.stats.penaltyHp.chalice = (raid.stats.penaltyHp.chalice ?? 0) + d;
    raid.stats.penalty.chalice = 1;
  }
  // 饥饿钱袋：吃钱，没钱吃人
  if (has(raid, 'purse')) {
    const eat = RULES.purse.eatPerSecond * DT;
    if (raid.cash >= eat) raid.cash -= eat;
    else {
      raid.cash = 0;
      const d = RULES.purse.hpPerSecond * DT;
      p.hp -= d;
      if (p.hp <= 0) raid.lastHurt = 'purse';
      if ((raid.stats.penaltyHp.purse ?? 0) === 0) raid.stats.penalty.purse = (raid.stats.penalty.purse ?? 0) + 1;
      raid.stats.penaltyHp.purse = (raid.stats.penaltyHp.purse ?? 0) + d;
    }
  }
  // 归巢信标：背着、丢在地上都在倒数；箱里暂停
  const fuseDown = (it: { id: AnomalyId; fuse: number }, x: number, y: number, inPack: boolean): boolean => {
    if (it.id !== 'homing') return false;
    it.fuse -= DT;
    if (it.fuse > 0) return false;
    raid.events.push({ type: 'homingBlast', x, y });
    const dealt = blast(raid, x, y, 5, RULES.homing.blast, 'homing', true);
    if (inPack) note(raid, 'homing', dealt);
    return true;
  };
  for (let i = raid.pack.length - 1; i >= 0; i--) if (fuseDown(raid.pack[i]!, p.x, p.y, true)) raid.pack.splice(i, 1);
  for (let i = raid.drops.length - 1; i >= 0; i--) if (fuseDown(raid.drops[i]!, raid.drops[i]!.x, raid.drops[i]!.y, false)) raid.drops.splice(i, 1);
  // 过载核芯：停火一阵才散热；满了就熔毁
  if (has(raid, 'core')) {
    if (p.heat >= 1) {
      p.heat = 0;
      raid.events.push({ type: 'meltdown', x: p.x, y: p.y });
      raid.stats.penalty.core = (raid.stats.penalty.core ?? 0) + 1;
      const before = p.hp;
      blast(raid, p.x, p.y, RULES.core.blastRadius, RULES.core.blast, 'core', false);
      hurtPlayer(raid, RULES.core.blast, 'core', { pierce: true });
      raid.stats.penaltyHp.core = (raid.stats.penaltyHp.core ?? 0) + (before - p.hp);
    } else if (p.sinceFire >= RULES.core.coolDelay) p.heat = Math.max(0, p.heat - RULES.core.coolPerSecond * DT);
  } else if (p.heat > 0) p.heat = Math.max(0, p.heat - RULES.core.coolPerSecond * DT);
  // 贪婪怀表：定时叫增援
  if (has(raid, 'watch')) {
    raid.watchT -= DT;
    if (raid.watchT <= 0) {
      raid.watchT = RULES.watch.waveEvery;
      note(raid, 'watch');
      spawnSquad(raid, ALARM.watchSquad, 'watch');
    }
  }
  // 窥视之眼：被看着就攒，没人看慢慢退；攒满落一记天罚
  if (has(raid, 'eye')) {
    let seen = false;
    for (const e of raid.enemies) {
      if (e.hp > 0 && e.sees && !e.aimDecoy) {
        seen = true;
        break;
      }
    }
    p.gaze = seen ? p.gaze + DT : Math.max(0, p.gaze - DT * 0.5);
    if (p.gaze >= RULES.eye.gazeSeconds) {
      p.gaze = 0;
      raid.stats.penalty.eye = (raid.stats.penalty.eye ?? 0) + 1;
      raid.strikes.push({ x: p.x, y: p.y, t: RULES.eye.strikeDelay, total: RULES.eye.strikeDelay, radius: RULES.eye.strikeRadius, damage: RULES.eye.strikeDamage });
      raid.events.push({ type: 'strikeWarn', x: p.x, y: p.y, radius: RULES.eye.strikeRadius, delay: RULES.eye.strikeDelay });
    }
  } else p.gaze = 0;
}

function stepDelayed(raid: Raid): void {
  for (let i = raid.strikes.length - 1; i >= 0; i--) {
    const s = raid.strikes[i]!;
    s.t -= DT;
    if (s.t > 0) continue;
    raid.strikes.splice(i, 1);
    raid.events.push({ type: 'strike', x: s.x, y: s.y, radius: s.radius });
    const dealt = blast(raid, s.x, s.y, s.radius, s.damage, 'eye', true);
    if (dealt > 0) raid.stats.penaltyHp.eye = (raid.stats.penaltyHp.eye ?? 0) + dealt;
  }
  for (let i = raid.echoShots.length - 1; i >= 0; i--) {
    const s = raid.echoShots[i]!;
    s.t -= DT;
    if (s.t > 0) continue;
    raid.echoShots.splice(i, 1);
    if (has(raid, 'echo')) firePlayerBullets(raid, s.x, s.y, s.angle, true);
  }
  for (let i = raid.echoHurts.length - 1; i >= 0; i--) {
    const s = raid.echoHurts[i]!;
    s.t -= DT;
    if (s.t > 0) continue;
    raid.echoHurts.splice(i, 1);
    if (has(raid, 'echo')) {
      const d = hurtPlayer(raid, s.damage, 'echo', { echo: true, pierce: true });
      note(raid, 'echo', d);
    }
  }
  for (let i = raid.decoys.length - 1; i >= 0; i--) {
    raid.decoys[i]!.t -= DT;
    if (raid.decoys[i]!.t <= 0) raid.decoys.splice(i, 1);
  }
}

// ───────────────────────── 敌人 ─────────────────────────

function fireEnemy(raid: Raid, e: Enemy): void {
  const s = e.spec;
  for (let k = 0; k < s.pellets; k++) {
    const off = s.pellets > 1 ? (k / (s.pellets - 1) - 0.5) * 2 * s.fan : raid.rng.range(-0.025, 0.025);
    const a = e.angle + off;
    raid.bullets.push({
      x: e.x + Math.cos(a) * (s.radius + 0.2),
      y: e.y + Math.sin(a) * (s.radius + 0.2),
      vx: Math.cos(a) * s.bulletSpeed,
      vy: Math.sin(a) * s.bulletSpeed,
      damage: s.damage,
      radius: ENEMY_AI.bulletRadius,
      range: ENEMY_AI.bulletRange,
      fromPlayer: false,
      shooter: e.id,
      shooterKind: e.kind,
      unseen: !e.visible,
      bounces: 0,
      wild: false,
      chain: 0,
      crit: false,
      reflected: false,
    });
  }
  raid.events.push({ type: 'shot', x: e.x, y: e.y, angle: e.angle, byPlayer: false, kind: e.kind, silent: false, echo: false });
}

function followTo(raid: Raid, e: Enemy, tx: number, ty: number, speed: number, edt: number): boolean {
  // 直线走得通就直走，不然沿路点走
  const d = Math.hypot(tx - e.x, ty - e.y);
  if (d < 0.35) return true;
  let gx = tx;
  let gy = ty;
  if (!lineOfSight(raid.map, e.x, e.y, tx, ty)) {
    e.repathT -= edt;
    if (e.path === null || e.repathT <= 0 || Math.hypot(e.pathGoalX - tx, e.pathGoalY - ty) > 3) {
      e.path = raid.paths.find(e.x, e.y, tx, ty);
      e.pathI = 0;
      e.repathT = ENEMY_AI.repath + raid.rng.range(0, 0.3);
      e.pathGoalX = tx;
      e.pathGoalY = ty;
    }
    const path = e.path;
    if (path === null || path.length === 0) return true;
    while (e.pathI < path.length - 1 && Math.hypot(path[e.pathI]!.x - e.x, path[e.pathI]!.y - e.y) < 0.7) e.pathI++;
    const wp = path[Math.min(e.pathI, path.length - 1)]!;
    gx = wp.x;
    gy = wp.y;
  } else e.path = null;
  const gd = Math.hypot(gx - e.x, gy - e.y) || 1;
  e.x += ((gx - e.x) / gd) * speed * edt;
  e.y += ((gy - e.y) / gd) * speed * edt;
  e.moving = true;
  return false;
}

function stepEnemies(raid: Raid): void {
  const p = raid.player;
  const map = raid.map;
  const watch = has(raid, 'watch') ? RULES.watch.tempo : 1;
  const frost = has(raid, 'frost');
  const eye = has(raid, 'eye');
  const detect = (has(raid, 'silence') ? RULES.silence.detectMult : 1) * (eye ? RULES.eye.detectMult : 1);
  const vision = has(raid, 'silence') ? RULES.silence.vision : PLAYER.vision;
  const decoy = raid.decoys[0] ?? null;

  for (let i = raid.enemies.length - 1; i >= 0; i--) {
    const e = raid.enemies[i]!;
    if (e.hp <= 0) {
      raid.enemies.splice(i, 1);
      continue;
    }
    const s = e.spec;
    e.hitFlash = Math.max(0, e.hitFlash - DT);
    e.moving = false;
    const dp = Math.hypot(p.x - e.x, p.y - e.y);
    // 离得远又没事的：不算（省时间）
    if (e.state === 'idle' && e.hunt <= 0 && dp > 46) {
      e.visible = eye;
      e.sees = false;
      continue;
    }
    e.slowed = frost && dp <= RULES.frost.radius;
    const edt = DT * watch * (e.slowed ? RULES.frost.slow : 1);

    // 目标：诱饵在附近就盯诱饵
    let tx = p.x;
    let ty = p.y;
    e.aimDecoy = false;
    if (decoy !== null && Math.hypot(decoy.x - e.x, decoy.y - e.y) <= DECOY.radius) {
      tx = decoy.x;
      ty = decoy.y;
      e.aimDecoy = true;
    }
    const dt2 = Math.hypot(tx - e.x, ty - e.y);

    // 感知：隔几个 tick 才重算一次视线（错开）
    if ((raid.tick + e.id) % 6 === 0) {
      const los = dt2 <= Math.max(s.range * detect, vision) + 2 && lineOfSight(map, e.x, e.y, tx, ty);
      let sees = los && dt2 <= s.range * (e.aimDecoy ? 1 : detect);
      if (sees && e.state === 'idle' && dt2 > ENEMY_AI.senseRadius) {
        const c = (Math.cos(e.angle) * (tx - e.x) + Math.sin(e.angle) * (ty - e.y)) / (dt2 || 1);
        if (c < ENEMY_AI.idleFovCos) sees = false;
      }
      e.sees = sees;
      e.visible = eye || (dp <= vision && lineOfSight(map, e.x, e.y, p.x, p.y));
    }

    if (e.stun > 0) {
      e.stun -= DT;
      continue;
    }
    if (e.hunt > 0) e.hunt -= DT;

    if (e.sees) {
      e.lastSeenX = tx;
      e.lastSeenY = ty;
      e.alertT = ENEMY_AI.searchSeconds;
      if (e.state === 'idle' || e.state === 'return') {
        e.state = 'alert';
        e.fireCd = Math.max(e.fireCd, 0.35);
        raid.events.push({ type: 'spotted', enemy: e.id });
      }
    } else if (e.hunt > 0) {
      e.lastSeenX = p.x;
      e.lastSeenY = p.y;
      if (e.state === 'idle' || e.state === 'return') e.state = 'alert';
    }

    if (e.state === 'windup') {
      e.windup -= edt;
      if (e.windup > ENEMY_AI.lockTail && e.sees) e.angle = Math.atan2(ty - e.y, tx - e.x);
      if (e.windup <= 0) {
        e.state = 'burst';
        e.burstLeft = s.burst;
        e.burstT = 0;
      }
    } else if (e.state === 'burst') {
      e.burstT -= edt;
      if (e.burstT <= 0) {
        fireEnemy(raid, e);
        e.burstLeft--;
        e.burstT = s.burstGap;
        if (e.burstLeft <= 0) {
          e.state = 'alert';
          e.fireCd = s.cooldown;
        }
      }
    } else if (e.state === 'alert') {
      e.fireCd -= edt;
      if (e.sees) e.angle = Math.atan2(ty - e.y, tx - e.x);
      if (e.sees && e.fireCd <= 0) {
        e.state = 'windup';
        e.windup = s.windup;
      } else if (s.speed > 0) {
        if (e.sees && dt2 <= s.keep) {
          // 站位：太近就退，同时横着走
          e.strafeT -= edt;
          if (e.strafeT <= 0) {
            e.strafeT = raid.rng.range(1, 2.4);
            e.strafeDir = -e.strafeDir;
          }
          const ux = (tx - e.x) / (dt2 || 1);
          const uy = (ty - e.y) / (dt2 || 1);
          let vx = -uy * e.strafeDir * 0.6;
          let vy = ux * e.strafeDir * 0.6;
          if (dt2 < s.keep * 0.55) {
            vx -= ux * 0.8;
            vy -= uy * 0.8;
          }
          const l = Math.hypot(vx, vy) || 1;
          e.x += (vx / l) * s.speed * 0.7 * edt;
          e.y += (vy / l) * s.speed * 0.7 * edt;
          e.moving = true;
        } else {
          const arrived = followTo(raid, e, e.lastSeenX, e.lastSeenY, s.speed, edt);
          if (!e.sees) {
            const mx = e.lastSeenX - e.x;
            const my = e.lastSeenY - e.y;
            if (mx * mx + my * my > 0.01) e.angle = Math.atan2(my, mx);
          }
          if (!e.sees && e.hunt <= 0) {
            e.alertT -= DT;
            if (e.alertT <= 0 || (arrived && e.alertT < ENEMY_AI.searchSeconds - 2.5)) {
              e.state = 'return';
              e.path = null;
            } else if (arrived) e.angle += DT * 2.2;
          }
        }
      } else if (!e.sees && e.hunt <= 0) {
        e.alertT -= DT;
        if (e.alertT <= 0) e.state = 'idle';
      }
    } else if (e.state === 'return') {
      if (s.speed <= 0 || followTo(raid, e, e.homeX, e.homeY, s.speed * 0.7, edt)) e.state = 'idle';
      else {
        const mx = e.homeX - e.x;
        const my = e.homeY - e.y;
        e.angle = Math.atan2(my, mx);
      }
    } else if (s.speed > 0) {
      // 巡逻：在岗位附近晃
      e.wanderT -= edt;
      if (e.wanderT <= 0) {
        e.wanderT = raid.rng.range(2.5, 6);
        const a = raid.rng.range(0, TAU);
        const r = raid.rng.range(1, 4);
        const wx = e.homeX + Math.cos(a) * r;
        const wy = e.homeY + Math.sin(a) * r;
        if (!isSolid(map, wx, wy) && lineOfSight(map, e.homeX, e.homeY, wx, wy)) {
          e.wanderX = wx;
          e.wanderY = wy;
        }
      }
      const wd = Math.hypot(e.wanderX - e.x, e.wanderY - e.y);
      if (wd > 0.3) {
        e.x += ((e.wanderX - e.x) / wd) * s.speed * 0.35 * edt;
        e.y += ((e.wanderY - e.y) / wd) * s.speed * 0.35 * edt;
        e.angle = Math.atan2(e.wanderY - e.y, e.wanderX - e.x);
        e.moving = true;
      } else e.angle += Math.sin((raid.time + e.id) * 0.7) * DT * 0.8;
    } else e.angle += DT * 0.6;

    if (e.moving) {
      resolveProps(raid, e, s.radius);
      resolveCircle(map, e, s.radius);
    }
  }

  // 敌人之间别叠在一起
  const es = raid.enemies;
  for (let a = 0; a < es.length; a++) {
    const A = es[a]!;
    if (A.state === 'idle' && !A.moving) continue;
    for (let b = a + 1; b < es.length; b++) {
      const B = es[b]!;
      const dx = B.x - A.x;
      const dy = B.y - A.y;
      const min = A.spec.radius + B.spec.radius;
      const d2 = dx * dx + dy * dy;
      if (d2 >= min * min || d2 < 1e-6) continue;
      const d = Math.sqrt(d2);
      const push = (min - d) * 0.5;
      const ax = A.spec.speed > 0 ? push : 0;
      const bx = B.spec.speed > 0 ? push : 0;
      A.x -= (dx / d) * ax;
      A.y -= (dy / d) * ax;
      B.x += (dx / d) * bx;
      B.y += (dy / d) * bx;
    }
  }
}

// ───────────────────────── 子弹 ─────────────────────────

function stepBullets(raid: Raid): void {
  const p = raid.player;
  const map = raid.map;
  const gravity = has(raid, 'gravity');
  const fx = Math.cos(p.aim);
  const fy = Math.sin(p.aim);
  for (let i = raid.bullets.length - 1; i >= 0; i--) {
    const b = raid.bullets[i]!;
    let dead = false;
    // 快的子弹分两小步走，不穿人
    const steps = 2;
    for (let s = 0; s < steps && !dead; s++) {
      const dt = DT / steps;
      const nx = b.x + b.vx * dt;
      const ny = b.y + b.vy * dt;
      b.range -= Math.hypot(b.vx, b.vy) * dt;
      if (b.range <= 0) {
        dead = true;
        break;
      }
      if (isSolid(map, nx, ny)) {
        if (b.bounces > 0) {
          // 弹：看是哪个方向先撞上的
          const hitX = isSolid(map, nx, b.y);
          const hitY = isSolid(map, b.x, ny);
          if (hitX || !hitY) b.vx = -b.vx;
          if (hitY || !hitX) b.vy = -b.vy;
          b.bounces--;
          if (!b.wild) b.damage *= RULES.prism.bounceDamage;
          b.wild = true;
          raid.events.push({ type: 'wall', x: b.x, y: b.y, ricochet: true });
          continue;
        }
        raid.events.push({ type: 'wall', x: b.x, y: b.y, ricochet: false });
        dead = true;
        break;
      }
      b.x = nx;
      b.y = ny;
      if (b.fromPlayer) {
        for (const e of raid.enemies) {
          if (e.hp <= 0) continue;
          const dx = e.x - b.x;
          const dy = e.y - b.y;
          const r = e.spec.radius + b.radius;
          if (dx * dx + dy * dy <= r * r) {
            damageEnemy(raid, e, b.damage, b.crit, b.chain);
            dead = true;
            break;
          }
        }
      }
      if (dead) break;
      if (!b.fromPlayer || b.wild) {
        const dx = b.x - p.x;
        const dy = b.y - p.y;
        const d2 = dx * dx + dy * dy;
        // 逆向重力盒：正面来的敌弹弹回去
        if (gravity && p.reflectCd <= 0 && !b.fromPlayer && !b.reflected && d2 <= 1.3 * 1.3) {
          const d = Math.sqrt(d2) || 1;
          const c = (dx / d) * fx + (dy / d) * fy;
          if (c >= RULES.gravity.frontCos) {
            p.reflectCd = RULES.gravity.reflectCooldown;
            b.fromPlayer = true;
            b.reflected = true;
            b.crit = true;
            b.damage *= RULES.gravity.reflectMult;
            b.range = ENEMY_AI.bulletRange;
            const sp = Math.hypot(b.vx, b.vy) * 1.3;
            const sh = raid.enemies.find((e) => e.id === b.shooter && e.hp > 0);
            const ax = sh ? sh.x - b.x : -b.vx;
            const ay = sh ? sh.y - b.y : -b.vy;
            const al = Math.hypot(ax, ay) || 1;
            b.vx = (ax / al) * sp;
            b.vy = (ay / al) * sp;
            raid.events.push({ type: 'reflect', x: b.x, y: b.y });
            continue;
          }
        }
        const r = PLAYER.radius + b.radius;
        if (d2 <= r * r) {
          if (b.fromPlayer) {
            // 自己弹回来的子弹（镜像棱镜）
            const d = hurtPlayer(raid, b.damage, 'prism');
            if (d > 0) note(raid, 'prism', d);
            if (d > 0 || p.invuln <= 0) dead = true;
          } else {
            const d = Math.sqrt(d2) || 1;
            const back = (dx / d) * fx + (dy / d) * fy < RULES.gravity.backCos;
            const dealt = hurtPlayer(raid, b.damage, b.shooterKind ?? 'unknown', { back, unseen: b.unseen });
            if (dealt > 0 || p.invuln <= 0) dead = true;
          }
        }
      }
    }
    if (dead) raid.bullets.splice(i, 1);
  }
}

// ───────────────────────── 撤离、结算 ─────────────────────────

function stepExfil(raid: Raid, input: Input): void {
  const p = raid.player;
  let at: ExfilSpec | null = null;
  for (const ex of exfilList(raid)) {
    if (Math.hypot(p.x - ex.x, p.y - ex.y) <= ex.radius) {
      at = ex;
      break;
    }
  }
  raid.exfilAt = at?.id ?? null;
  if (at === null || !exfilOpen(raid, at.id) || p.frozen > 0) {
    if (at !== null && raid.exfil === null && !exfilOpen(raid, at.id) && raid.tick % 120 === 0) raid.events.push({ type: 'deny', reason: at.id === 'elevator' ? 'elevatorLocked' : 'freightLocked' });
    raid.exfil = null;
    return;
  }
  if (at.mode === 'hold' && !(input.interact && p.speed < RULES.stillSpeed)) {
    raid.exfil = null;
    return;
  }
  const need = at.time * (has(raid, 'homing') ? RULES.homing.exfilMult : 1);
  if (raid.exfil === null || raid.exfil.id !== at.id) {
    raid.exfil = { id: at.id, progress: 0, need };
    raid.events.push({ type: 'exfilStart', id: at.id });
  }
  raid.exfil.need = need;
  raid.exfil.progress += DT;
  if (at.id === 'heli' && !raid.heliSquad && raid.exfil.progress >= need * ALARM.heliAt) {
    raid.heliSquad = true;
    spawnSquad(raid, ALARM.heliSquad, 'heli');
  }
  if (raid.exfil.progress >= need) finish(raid, true, at.id);
}

function finish(raid: Raid, extracted: boolean, exfil: ExfilId | null): void {
  if (raid.over !== null) return;
  let kept: PackItem[];
  let lost: PackItem[];
  if (!extracted) {
    kept = [...raid.sealed];
    lost = [...raid.pack];
  } else if (exfil === 'zipline') {
    const plan = ziplinePlan(raid);
    kept = plan.kept;
    lost = plan.lost;
  } else {
    kept = [...raid.sealed, ...raid.pack];
    lost = [];
  }
  raid.over = { extracted, exfil, cause: extracted ? null : raid.lastHurt, kept, lost, cash: extracted ? Math.round(raid.cash) : 0, time: raid.time };
  raid.events.push({ type: 'over', extracted });
}

/** 放弃这一局：按阵亡结算（只带回隔离箱） */
export function abandon(raid: Raid): void {
  if (raid.over !== null) return;
  raid.lastHurt = 'unknown';
  finish(raid, false, null);
}

/** 走一个 tick。events 是这一个 tick 里发生的事（下一个 tick 清掉） */
export function step(raid: Raid, input: Input): void {
  raid.events.length = 0;
  if (raid.over !== null) return;
  raid.tick++;
  raid.time += DT;
  stepPlayer(raid, input);
  stepRules(raid);
  stepEnemies(raid);
  stepBullets(raid);
  stepDelayed(raid);
  // 捡钱：走近了自己吸过来
  const p = raid.player;
  for (let i = raid.cashDrops.length - 1; i >= 0; i--) {
    const c = raid.cashDrops[i]!;
    const d = Math.hypot(c.x - p.x, c.y - p.y);
    if (d < 3 && d > 0.01) {
      c.x += ((p.x - c.x) / d) * 9 * DT;
      c.y += ((p.y - c.y) / d) * 9 * DT;
    }
    if (d < 0.7) {
      raid.cash += c.amount;
      raid.events.push({ type: 'cash', amount: c.amount });
      raid.cashDrops.splice(i, 1);
    }
  }
  if (p.hp <= 0) {
    p.hp = 0;
    finish(raid, false, null);
    return;
  }
  stepExfil(raid, input);
}

/** 格子的边长（画面搭墙用） */
export { CELL };
