// i18n: strings
// 活体奇物：每件 = 一个增益 + 一条收容规程（违反了有看得见的后果）。背在身上就生效，放进隔离箱两样都停。
// 这里只有数据和文字；规则本身在 raid.ts 里（按 id 判）。数值的口径见 docs/设计.md。

export type AnomalyTier = 'stable' | 'variant' | 'disaster' | 'apex';

export type AnomalyId =
  | 'silence'
  | 'frost'
  | 'anchor'
  | 'purse'
  | 'homing'
  | 'gravity'
  | 'watch'
  | 'prism'
  | 'echo'
  | 'idol'
  | 'core'
  | 'chalice'
  | 'eye'
  | 'crown';

export interface AnomalyDef {
  id: AnomalyId;
  /** 档案编号（界面上的 OBJ-xx） */
  code: string;
  name: string;
  tier: AnomalyTier;
  value: number;
  /** 增益（一直看得见） */
  boon: string;
  /** 收容规程（没带出去过的显示成 [数据删除]） */
  rule: string;
  /** 没解封时给的残片提示 */
  hint: string;
  /** boon / rule 里的数值变量（显示时传给 t()） */
  vars?: Readonly<Record<string, number>>;
  /** 能不能放进隔离箱 */
  sealable: boolean;
}

export const TIER_LABEL: Record<AnomalyTier, string> = {
  stable: '稳态',
  variant: '异变',
  disaster: '灾级',
  apex: '终极灾级',
};

/** 规则里用到的数（和文字对着改） */
export const RULES = {
  /** 多慢算"站着不动"（米/秒） */
  stillSpeed: 0.6,
  silence: { detectMult: 0.5, vision: 8 },
  frost: { radius: 6, slow: 0.5, stillSeconds: 1.6, frozenSeconds: 2.2 },
  anchor: { damageMult: 0.6 },
  purse: { cashMult: 3, eatPerSecond: 50, hpPerSecond: 1.5 },
  homing: { exfilMult: 0.5, fuse: 110, blast: 45 },
  gravity: { frontCos: 0.7071, reflectMult: 1.5, reflectCooldown: 1.4, backCos: 0, backMult: 2, speedMult: 0.88 },
  watch: { tempo: 1.25, valueBonus: 0.25, waveEvery: 55 },
  prism: { spread: 0.16, bounces: 1, bounceDamage: 0.6 },
  echo: { delay: 0.5, repeatHurt: 0.5, hurtDelay: 1 },
  idol: { stillSeconds: 1.2, pullRadius: 34, stunRadius: 5, stunSeconds: 1.3, bountyMult: 2 },
  core: { speedMult: 1.3, heatPerShot: 0.075, coolDelay: 1.2, coolPerSecond: 0.14, chain: 2, chainRatio: 0.6, chainRadius: 5, blast: 50, blastRadius: 7 },
  chalice: { drain: 1.6, heal: 18, nova: 40, novaRadius: 5 },
  eye: { gazeSeconds: 6, strikeDelay: 1.1, strikeRadius: 3, strikeDamage: 38, detectMult: 1.25 },
  crown: { damageMult: 2, hurtMult: 1.75 },
} as const;

const R = RULES;

export const ANOMALIES: Record<AnomalyId, AnomalyDef> = {
  silence: {
    id: 'silence', code: 'OBJ-55', name: '静默黑匣', tier: 'stable', value: 1200, sealable: true,
    boon: '枪声被吞掉，不惊动任何人；守卫发现你的距离减半。',
    rule: '它也吞光：你只看得见 {vision} 米以内的东西，更远处的敌人和预警线一概看不见。',
    hint: '"声学吸收体。巡逻队察觉不到持有者——持有者也察觉不到巡逻队。"',
    vars: { vision: R.silence.vision },
  },
  frost: {
    id: 'frost', code: 'OBJ-44', name: '霜冻心核', tier: 'stable', value: 1500, sealable: true,
    boon: '{radius} 米内的敌人移动和瞄准都慢一半。',
    rule: '别停步：站定 {still} 秒你自己会冻成冰雕 {frozen} 秒，动不了也开不了枪，正在做的事一律打断。',
    hint: '"舱体结满白霜。靠近者动作迟滞——回收员在舱前站了两秒，再也没能走开。"',
    vars: { radius: R.frost.radius, still: R.frost.stillSeconds, frozen: R.frost.frozenSeconds },
  },
  anchor: {
    id: 'anchor', code: 'OBJ-61', name: '铅锚', tier: 'stable', value: 1400, sealable: true,
    boon: '受到的伤害只剩 {pct}%。',
    rule: '它把你钉在地上：不能冲刺。',
    hint: '"质量读数与体积不符。持有者报告『像被什么拽着』。"',
    vars: { pct: Math.round(R.anchor.damageMult * 100) },
  },
  purse: {
    id: 'purse', code: 'OBJ-37', name: '饥饿钱袋', tier: 'stable', value: 1000, sealable: true,
    boon: '敌人掉的现金变成 {mult} 倍。',
    rule: '它要吃：每秒吃掉你身上 ${eat} 现金；现金吃光了就吃你，每秒 {hp} 点生命。',
    hint: '"袋口有齿痕。放进去的钞票数目对不上，放进去的手指也是。"',
    vars: { mult: R.purse.cashMult, eat: R.purse.eatPerSecond, hp: R.purse.hpPerSecond },
  },
  homing: {
    id: 'homing', code: 'OBJ-09', name: '归巢信标', tier: 'stable', value: 1800, sealable: true,
    boon: '所有撤离点的等待时间减半。',
    rule: '它想回家：拿起后 {fuse} 秒内没带出去，它会炸开（{blast} 伤害）并消失。放进隔离箱时倒计时暂停。',
    hint: '"信号源一直在呼叫某个地址。呼叫间隔在缩短。"',
    vars: { fuse: R.homing.fuse, blast: R.homing.blast },
  },
  gravity: {
    id: 'gravity', code: 'OBJ-19', name: '逆向重力盒', tier: 'variant', value: 3200, sealable: true,
    boon: '正面 90° 射来的子弹原路弹回去，伤害 ×{mult}（每 {cd} 秒弹一发）。',
    rule: '别背对敌人：从背后打中你的子弹伤害 ×{back}；背着它移速只剩 {speed}%。',
    hint: '"矢量偏折场只朝一个方向展开。背面的读数……是反的。"',
    vars: { mult: R.gravity.reflectMult, cd: R.gravity.reflectCooldown, back: R.gravity.backMult, speed: Math.round(R.gravity.speedMult * 100) },
  },
  watch: {
    id: 'watch', code: 'OBJ-23', name: '贪婪怀表', tier: 'variant', value: 2800, sealable: true,
    boon: '你的射速和换弹快 25%；身上其余奇物的身价 +{bonus}%。',
    rule: '所有敌人也快 25%；每 {wave} 秒它替你叫来一队增援。',
    hint: '"表针狂转不止。时间畸变是对称的——对你、对他们。"',
    vars: { bonus: Math.round(R.watch.valueBonus * 100), wave: R.watch.waveEvery },
  },
  prism: {
    id: 'prism', code: 'OBJ-31', name: '镜像棱镜', tier: 'variant', value: 2600, sealable: true,
    boon: '每一枪折成三发扇形弹。',
    rule: '你的子弹会在墙上反弹 {bounces} 次，弹回来的照样打你自己（{pct}% 伤害）。',
    hint: '"折射的不只是光。回收员在走廊里开了一枪，中了三枪。"',
    vars: { bounces: R.prism.bounces, pct: Math.round(R.prism.bounceDamage * 100) },
  },
  echo: {
    id: 'echo', code: 'OBJ-72', name: '回声石', tier: 'variant', value: 3000, sealable: true,
    boon: '你开的每一枪 {delay} 秒后在原地再响一次（白送一发）。',
    rule: '疼也有回声：你受到的每次伤害 {hurtDelay} 秒后再来一次，{pct}%。',
    hint: '"它重复它听见的一切。包括惨叫。"',
    vars: { delay: R.echo.delay, hurtDelay: R.echo.hurtDelay, pct: Math.round(R.echo.repeatHurt * 100) },
  },
  idol: {
    id: 'idol', code: 'OBJ-04', name: '尖叫金像', tier: 'disaster', value: 7500, sealable: true,
    boon: '你击杀的敌人悬赏金 ×{bounty}；它尖啸时震晕 {stunRadius} 米内的敌人 {stunSeconds} 秒。',
    rule: '别停步：站定 {still} 秒它就尖啸，{pull} 米内的守卫全部朝你赶来。',
    hint: '"切勿在金质塑像旁驻足。它不喜欢安静。"',
    vars: { bounty: R.idol.bountyMult, stunRadius: R.idol.stunRadius, stunSeconds: R.idol.stunSeconds, still: R.idol.stillSeconds, pull: R.idol.pullRadius },
  },
  core: {
    id: 'core', code: 'OBJ-07', name: '过载核芯', tier: 'disaster', value: 6800, sealable: true,
    boon: '移速 +30%；子弹命中后向 {chainRadius} 米内另外 {chain} 个敌人弹射电弧。',
    rule: '每开一枪堆 {heat}% 热量，停火 {coolDelay} 秒后才开始散热；热量满了就地熔毁，你和周围 {blastRadius} 米一起吃 {blast} 伤害。',
    hint: '"脱离液氮即进入超临界放电。武器是它的散热片——反过来说也成立。"',
    vars: { chainRadius: R.core.chainRadius, chain: R.core.chain, heat: Math.round(R.core.heatPerShot * 1000) / 10, coolDelay: R.core.coolDelay, blastRadius: R.core.blastRadius, blast: R.core.blast },
  },
  chalice: {
    id: 'chalice', code: 'OBJ-12', name: '嗜血圣杯', tier: 'disaster', value: 9500, sealable: true,
    boon: '每次击杀回 {heal} 点生命，并爆开一圈 {novaRadius} 米的血爆（{nova} 伤害）。',
    rule: '它一直在喝：每秒流失 {drain} 点生命，喝干为止。',
    hint: '"杯中液体恒温 37℃。持有者生命体征持续下降，直到下一次杀戮。"',
    vars: { heal: R.chalice.heal, novaRadius: R.chalice.novaRadius, nova: R.chalice.nova, drain: R.chalice.drain },
  },
  eye: {
    id: 'eye', code: 'OBJ-88', name: '窥视之眼', tier: 'disaster', value: 8200, sealable: true,
    boon: '全图的敌人和未开的收容舱隔墙可见。',
    rule: '你看见他们，他们也更容易看见你（发现距离 +25%）；被敌人直视累计 {gaze} 秒，脚下就落一记天罚（{damage} 伤害，{delay} 秒预警）。',
    hint: '"凝视是双向的。请勿让任何东西盯着持有者超过六秒。"',
    vars: { gaze: R.eye.gazeSeconds, damage: R.eye.strikeDamage, delay: R.eye.strikeDelay },
  },
  crown: {
    id: 'crown', code: 'OBJ-00', name: '猩红王冠', tier: 'apex', value: 12500, sealable: false,
    boon: '你造成的伤害 ×{damageMult}。',
    rule: '你受到的伤害 ×{hurtMult}。它不肯进隔离箱。',
    hint: '"佩戴者横扫金库，或化作血雾。没有第三种记录。"',
    vars: { damageMult: R.crown.damageMult, hurtMult: R.crown.hurtMult },
  },
};

export const ANOMALY_IDS = Object.keys(ANOMALIES) as AnomalyId[];

/** 各档的池子（一局从里面抽） */
export const POOL: Record<Exclude<AnomalyTier, 'apex'>, AnomalyId[]> = {
  stable: ['silence', 'frost', 'anchor', 'purse', 'homing'],
  variant: ['gravity', 'watch', 'prism', 'echo'],
  disaster: ['idol', 'core', 'chalice', 'eye'],
};
