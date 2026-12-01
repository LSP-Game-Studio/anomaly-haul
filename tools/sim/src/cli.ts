// 模拟的命令行：pnpm sim [--n 100] [--only vault|carry|rules]
//   vault  小偷小摸（只开外围两个舱）和奔金库的机器人走三条撤离路线：撤离率、时长、死因、带出身价
//   carry  同一条路线（去金库再回直升机），背与不背灾级 / 终极灾级：撤离率差多少
//   rules  每件奇物各背一趟（从出生点旁边拿起，走完同一条路线）：规程咬没咬人、咬掉多少血
// 输出是 Markdown 表（贴进 docs/设计.md 的验收一节）。
import { ANOMALIES, ANOMALY_IDS, POOL, TIER_LABEL } from '@haul/kernel';
import type { AnomalyId } from '@haul/kernel';
import type { BotPlan } from './bot';
import { causesText, mmss, pct, quantile, runBatch } from './report';
import type { Batch } from './report';

const args = process.argv.slice(2);
const arg = (name: string, d: string): string => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] !== undefined ? args[i + 1]! : d;
};
const N = Number(arg('n', '100'));
const only = arg('only', '');

/** 收容舱的下标（map.ts 的顺序）：0–2 绿、3–4 琥珀、5 配电室、6 金库侧舱、7 祭坛 */
const POD = { office: 1, lab: 3, power: 5, vault: 6, altar: 7 };
/** 缺省的奇物摆放（指定某一格时别的格照这个填） */
const BASE: AnomalyId[] = ['silence', 'anchor', 'purse', 'gravity', 'prism', 'idol', 'chalice', 'crown'];
function podsWith(slot: number, id: AnomalyId): AnomalyId[] {
  const a = [...BASE];
  a[slot] = id;
  return a;
}

function line(cells: (string | number)[]): string {
  return `| ${cells.join(' | ')} |`;
}
function timeCells(b: Batch): string[] {
  return [mmss(quantile(b.outTimes, 0.5)), `${mmss(quantile(b.outTimes, 0.25))}–${mmss(quantile(b.outTimes, 0.75))}`];
}
function delta(b: Batch, control: Batch): string {
  const d = Math.round((100 * b.extracted) / b.n) - Math.round((100 * control.extracted) / control.n);
  return `${d >= 0 ? '+' : ''}${d}`;
}

if (only === '' || only === 'vault') {
  console.log(`\n### 贪多少、怎么走（每行 ${N} 局，奇物随机）\n`);
  console.log(line(['路线', '撤离率', '时长中位', '四分位', '平均击杀', '带出身价（均）', '死因']));
  console.log(line(['---', '---', '---', '---', '---', '---', '---']));
  const outer: BotPlan = { pods: [POD.office, 2], exfil: 'heli' };
  const ob = runBatch(N, (seed) => ({ seed, plan: outer }));
  console.log(line(['只摸外围两个舱 → heli', pct(ob.extracted, ob.n), ...timeCells(ob), ob.kills.toFixed(1), `$${Math.round(ob.haul)}`, causesText(ob)]));
  for (const exfil of ['heli', 'elevator', 'zipline'] as const) {
    const plan: BotPlan = { pods: [POD.office, POD.lab, POD.altar, POD.vault], exfil };
    const b = runBatch(N, (seed) => ({ seed, plan }));
    console.log(line([`奔金库 → ${exfil}`, pct(b.extracted, b.n), ...timeCells(b), b.kills.toFixed(1), `$${Math.round(b.haul)}`, causesText(b)]));
  }
}

if (only === '' || only === 'carry') {
  console.log(`\n### 背与不背（同一条路线：出生点 → 金库 → 直升机；每行 ${N} 局）\n`);
  console.log(line(['背的东西', '撤离率', '比对照', '时长中位', '死因']));
  console.log(line(['---', '---', '---', '---', '---']));
  const route = [POD.vault, POD.altar];
  const control = runBatch(N, (seed) => ({ seed, plan: { pods: route, open: [], exfil: 'heli' } }));
  console.log(line(['什么都不背（对照）', pct(control.extracted, control.n), '—', timeCells(control)[0]!, causesText(control)]));
  const rows: [string, AnomalyId[], number[]][] = [
    ['猩红王冠', BASE, [POD.altar]],
    ...POOL.disaster.map((id): [string, AnomalyId[], number[]] => [ANOMALIES[id].name, podsWith(POD.vault, id), [POD.vault]]),
    ['王冠 + 嗜血圣杯', podsWith(POD.vault, 'chalice'), [POD.vault, POD.altar]],
    ['王冠 + 过载核芯', podsWith(POD.vault, 'core'), [POD.vault, POD.altar]],
  ];
  for (const [name, pods, open] of rows) {
    const b = runBatch(N, (seed) => ({ seed, podAnomalies: pods, plan: { pods: route, open, exfil: 'heli' } }));
    console.log(line([name, pct(b.extracted, b.n), delta(b, control), timeCells(b)[0]!, causesText(b)]));
  }
}

if (only === '' || only === 'rules') {
  console.log(`\n### 每条规程咬不咬人（从出生点旁的收容舱拿起，背着走完 出生点 → 金库 → 直升机；每行 ${N} 局）\n`);
  console.log(line(['奇物', '档', '背过的局', '规程咬过人的局', '平均咬几次', '平均咬掉的血', '撤离率', '比对照']));
  console.log(line(['---', '---', '---', '---', '---', '---', '---', '---']));
  const route = [POD.office, POD.vault, POD.altar];
  const control = runBatch(N, (seed) => ({ seed, plan: { pods: route, open: [], exfil: 'heli' } }));
  for (const id of ANOMALY_IDS) {
    const b = runBatch(N, (seed) => ({ seed, podAnomalies: podsWith(POD.office, id), plan: { pods: route, open: [POD.office], exfil: 'heli' } }));
    const r = b.rule[id] ?? { carried: 0, fired: 0, count: 0, hp: 0 };
    console.log(line([ANOMALIES[id].name, TIER_LABEL[ANOMALIES[id].tier], r.carried, pct(r.fired, r.carried), (r.count / Math.max(1, r.carried)).toFixed(1), (r.hp / Math.max(1, r.carried)).toFixed(0), pct(b.extracted, b.n), delta(b, control)]));
  }
  console.log(`\n对照（不背）：撤离率 ${pct(control.extracted, control.n)}，时长中位 ${mmss(quantile(control.outTimes, 0.5))}`);
}
