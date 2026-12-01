// 局外：现金、图鉴、军械库。只在两局之间变（settle 把一局的结果记进来）。存成一段 JSON（界面那边放 localStorage）。
import { ANOMALIES } from './anomalies';
import type { AnomalyId } from './anomalies';
import { CODEX_BONUS, GEAR } from './defs';
import type { GearId } from './defs';
import { haulValue } from './raid';
import type { RaidResult } from './raid';

export interface Meta {
  version: 1;
  cash: number;
  /** 带出去过的奇物（规程解封了） */
  codex: AnomalyId[];
  /** 买下的军械库装备 */
  gear: GearId[];
  raids: number;
  extractions: number;
  deaths: number;
  bestHaul: number;
}

export function newMeta(): Meta {
  return { version: 1, cash: 0, codex: [], gear: [], raids: 0, extractions: 0, deaths: 0, bestHaul: 0 };
}

export interface Debrief {
  extracted: boolean;
  /** 奇物变现（含贪婪怀表的加价） */
  haul: number;
  /** 局里捡的现金（阵亡 = 0） */
  cash: number;
  /** 新解封的图鉴和科研奖金 */
  unlocked: AnomalyId[];
  research: number;
  total: number;
}

/** 把一局的结果记进局外：带出去的变现、新图鉴发奖金。原地改 meta，返回这一局的账单 */
export function settle(meta: Meta, result: RaidResult): Debrief {
  const haul = haulValue(result.kept);
  const unlocked: AnomalyId[] = [];
  for (const it of result.kept) {
    if (!meta.codex.includes(it.id) && !unlocked.includes(it.id)) unlocked.push(it.id);
  }
  meta.codex.push(...unlocked);
  const research = unlocked.length * CODEX_BONUS;
  const total = haul + result.cash + research;
  meta.cash += total;
  meta.raids++;
  if (result.extracted) meta.extractions++;
  else meta.deaths++;
  meta.bestHaul = Math.max(meta.bestHaul, total);
  return { extracted: result.extracted, haul, cash: result.cash, unlocked, research, total };
}

/** 这件装备现在买不买得了：没买过、图鉴够、钱够 */
export function canBuy(meta: Meta, id: GearId): 'ok' | 'owned' | 'codex' | 'cash' {
  const g = GEAR.find((x) => x.id === id)!;
  if (meta.gear.includes(id)) return 'owned';
  if (meta.codex.length < g.codex) return 'codex';
  if (meta.cash < g.cost) return 'cash';
  return 'ok';
}

export function buy(meta: Meta, id: GearId): boolean {
  if (canBuy(meta, id) !== 'ok') return false;
  meta.cash -= GEAR.find((x) => x.id === id)!.cost;
  meta.gear.push(id);
  return true;
}

export function saveMeta(meta: Meta): string {
  return JSON.stringify(meta);
}

/** 读存档；读不懂就给一份新的 */
export function loadMeta(text: string | null): Meta {
  if (text === null) return newMeta();
  try {
    const raw = JSON.parse(text) as Partial<Meta>;
    if (raw.version !== 1) return newMeta();
    const m = newMeta();
    m.cash = Number(raw.cash) || 0;
    m.codex = (raw.codex ?? []).filter((id): id is AnomalyId => id in ANOMALIES);
    m.gear = (raw.gear ?? []).filter((id): id is GearId => GEAR.some((g) => g.id === id));
    m.raids = Number(raw.raids) || 0;
    m.extractions = Number(raw.extractions) || 0;
    m.deaths = Number(raw.deaths) || 0;
    m.bestHaul = Number(raw.bestHaul) || 0;
    return m;
  } catch {
    return newMeta();
  }
}
