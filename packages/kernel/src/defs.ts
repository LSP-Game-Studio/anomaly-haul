// i18n: strings
// 数值表：主角、配枪、敌人、撤离、军械库。调平衡只动这一个文件（和 anomalies.ts 的 RULES）。
import type { ExfilId } from './map';

export const TICK_HZ = 60;
export const DT = 1 / TICK_HZ;

export const PLAYER = {
  radius: 0.4,
  hp: 100,
  speed: 4.4,
  /** 冲刺：多快、多久、无敌多久、冷却 */
  dashSpeed: 15,
  dashTime: 0.2,
  dashInvuln: 0.26,
  dashCooldown: 2.2,
  medkits: 2,
  medkitMax: 4,
  medkitHeal: 40,
  /** 看得见多远（米）；静默黑匣会缩它 */
  vision: 19,
  /** 背包几格、隔离箱几格（军械库能各加一） */
  packSlots: 3,
  caseSlots: 1,
} as const;

/** 配枪：唯一的武器，没有改装也没有弹药经济 */
export const SIDEARM = {
  damage: 10,
  rps: 4,
  mag: 14,
  reload: 1.25,
  speed: 28,
  range: 17,
  radius: 0.12,
  /** 没消音的枪声惊动多远 */
  noise: 15,
} as const;

export const INTERACT = {
  reach: 1.9,
  /** 收容舱、补给箱、配电柜挡人的半径（子弹不挡） */
  podRadius: 0.72,
  crateRadius: 0.55,
  switchRadius: 0.6,
  podSeconds: 1.5,
  crateSeconds: 0.6,
  switchSeconds: 1,
  crateCash: 300,
} as const;

export type EnemyKind = 'guard' | 'drone' | 'marksman' | 'turret' | 'warden';

export interface EnemySpec {
  name: string;
  hp: number;
  radius: number;
  speed: number;
  damage: number;
  /** 看得见多远 */
  range: number;
  /** 想站在多远的地方打 */
  keep: number;
  /** 出手前的预警（秒）：这段时间地上有线 */
  windup: number;
  /** 两次出手之间 */
  cooldown: number;
  /** 一次打几发、每发间隔 */
  burst: number;
  burstGap: number;
  /** 一发分几颗（散弹）和扇面的半角 */
  pellets: number;
  fan: number;
  bulletSpeed: number;
  bounty: number;
  boss?: boolean;
}

export const ENEMIES: Record<EnemyKind, EnemySpec> = {
  guard: { name: '安保警卫', hp: 85, radius: 0.42, speed: 3.1, damage: 9, range: 15, keep: 8, windup: 0.5, cooldown: 1.5, burst: 2, burstGap: 0.14, pellets: 1, fan: 0, bulletSpeed: 15, bounty: 250 },
  drone: { name: '巡逻无人机', hp: 45, radius: 0.36, speed: 4.2, damage: 7, range: 14, keep: 6, windup: 0.4, cooldown: 1.2, burst: 1, burstGap: 0, pellets: 1, fan: 0, bulletSpeed: 16, bounty: 200 },
  marksman: { name: '特勤狙击手', hp: 95, radius: 0.42, speed: 2.6, damage: 24, range: 24, keep: 14, windup: 0.9, cooldown: 2.1, burst: 1, burstGap: 0, pellets: 1, fan: 0, bulletSpeed: 30, bounty: 500 },
  turret: { name: '激光哨戒炮', hp: 180, radius: 0.55, speed: 0, damage: 9, range: 15, keep: 0, windup: 0.6, cooldown: 2, burst: 3, burstGap: 0.12, pellets: 1, fan: 0, bulletSpeed: 20, bounty: 700 },
  warden: { name: '重装典狱长', hp: 560, radius: 0.7, speed: 2.4, damage: 9, range: 16, keep: 5, windup: 0.7, cooldown: 1.7, burst: 1, burstGap: 0, pellets: 5, fan: 0.4, bulletSpeed: 14, bounty: 2000, boss: true },
};

export const ENEMY_AI = {
  /** 没发现你时的视野半角的余弦（约 110° 的扇面） */
  idleFovCos: -0.35,
  /** 贴身一定发现 */
  senseRadius: 2.2,
  /** 丢了目标后在最后看见的地方找多久 */
  searchSeconds: 7,
  /** 预警的最后这么久枪口不再跟（能闪） */
  lockTail: 0.18,
  /** 警戒状态多久重新算一次路 */
  repath: 0.5,
  bulletRadius: 0.14,
  bulletRange: 30,
} as const;

/** 拉闸、直升机招来的人 */
export const ALARM = {
  /** 拉闸：全图警戒 + 这一队 */
  switchSquad: ['guard', 'guard', 'drone'] as EnemyKind[],
  /** 直升机：进度到这个比例时来一队 */
  heliAt: 0.3,
  heliSquad: ['guard', 'guard', 'drone'] as EnemyKind[],
  /** 收容失效：开了灾级 / 终极灾级的舱，回收队来追 */
  disasterSquad: ['guard', 'guard', 'drone'] as EnemyKind[],
  apexSquad: ['guard', 'guard', 'marksman', 'drone', 'drone'] as EnemyKind[],
  /** 贪婪怀表每一波 */
  watchSquad: ['guard', 'drone'] as EnemyKind[],
} as const;

export const EXFIL_NAME: Record<ExfilId, string> = {
  heli: '南坪直升机',
  elevator: '中庭电梯',
  zipline: '金库滑索',
  freight: '货运侧门',
};

export const EXFIL_NOTE: Record<ExfilId, string> = {
  heli: '免费、12 秒，圈里可以走动；螺旋桨会招来一队追兵。',
  elevator: '5 秒。先去东南配电室拉闸——全区警报。',
  zipline: '3 秒，要站定按住。只带得走隔离箱和背包里最值钱的 2 件。',
  freight: '8 秒，离出生点最近。警报一响就封死。',
};

/** 滑索除了隔离箱还能带几件 */
export const ZIPLINE_CARRY = 2;
/** 第一次把某件奇物带出去的科研奖金 */
export const CODEX_BONUS = 1500;

export type GearId = 'slot4' | 'case2' | 'medkit' | 'decoy' | 'keycard';

export interface GearDef {
  id: GearId;
  name: string;
  cost: number;
  /** 图鉴解封到几份才卖 */
  codex: number;
  desc: string;
}

/** 军械库：只卖"多一种选择"，不卖"诅咒打折" */
export const GEAR: GearDef[] = [
  { id: 'medkit', name: '第三支急救针', cost: 4000, codex: 0, desc: '起装急救针 2 → 3。' },
  { id: 'decoy', name: '全息诱饵', cost: 7000, codex: 2, desc: '起装 2 枚诱饵（G）：扔在脚下，6 秒内附近的敌人只盯着它。' },
  { id: 'keycard', name: '货运侧门钥匙卡', cost: 9000, codex: 3, desc: '多一个撤离点：西侧货运门，8 秒，离出生点最近；警报一响就封死。' },
  { id: 'slot4', name: '第四个背包位', cost: 12000, codex: 5, desc: '背包 3 → 4 格。多背一件，就多守一条规程。' },
  { id: 'case2', name: '第二只隔离箱', cost: 16000, codex: 8, desc: '隔离箱 1 → 2 格。箱里的奇物增益和规程一起停摆，阵亡也带得回来。' },
];

export const DECOY = { charges: 2, seconds: 6, radius: 12 } as const;
