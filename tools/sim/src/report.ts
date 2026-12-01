// 一批对局的统计。
import type { AnomalyId } from '@haul/kernel';
import { haulValue } from '@haul/kernel';
import { playRaid } from './play';
import type { PlayOptions } from './play';

export interface Batch {
  n: number;
  extracted: number;
  timeouts: number;
  /** 撤离成功的那些局打了多久（秒，升序） */
  outTimes: number[];
  allTimes: number[];
  causes: Record<string, number>;
  /** 带出去的身价（平均到每一局，死了只算隔离箱） */
  haul: number;
  kills: number;
  /** 各条规程：背过它的局数、其中咬过人的局数、咬的次数、咬掉的血 */
  rule: Partial<Record<AnomalyId, { carried: number; fired: number; count: number; hp: number }>>;
}

export function runBatch(n: number, make: (seed: number) => PlayOptions, seed0 = 1): Batch {
  const b: Batch = { n, extracted: 0, timeouts: 0, outTimes: [], allTimes: [], causes: {}, haul: 0, kills: 0, rule: {} };
  for (let i = 0; i < n; i++) {
    const r = playRaid(make(seed0 + i));
    const raid = r.raid;
    b.allTimes.push(r.seconds);
    b.kills += raid.stats.kills;
    if (r.timeout) {
      b.timeouts++;
      b.causes.timeout = (b.causes.timeout ?? 0) + 1;
    } else if (r.extracted) {
      b.extracted++;
      b.outTimes.push(r.seconds);
      b.haul += haulValue(raid.over!.kept) + raid.over!.cash;
    } else {
      const c = String(raid.over!.cause);
      b.causes[c] = (b.causes[c] ?? 0) + 1;
      b.haul += haulValue(raid.over!.kept);
    }
    for (const id of Object.keys(raid.stats.carried) as AnomalyId[]) {
      if ((raid.stats.carried[id] ?? 0) < 5) continue;
      const row = (b.rule[id] ??= { carried: 0, fired: 0, count: 0, hp: 0 });
      row.carried++;
      const c = raid.stats.penalty[id] ?? 0;
      if (c > 0) row.fired++;
      row.count += c;
      row.hp += raid.stats.penaltyHp[id] ?? 0;
    }
  }
  b.outTimes.sort((x, y) => x - y);
  b.allTimes.sort((x, y) => x - y);
  b.haul /= n;
  b.kills /= n;
  return b;
}

export function quantile(sorted: readonly number[], q: number): number {
  if (sorted.length === 0) return NaN;
  const i = Math.min(sorted.length - 1, Math.max(0, Math.round(q * (sorted.length - 1))));
  return sorted[i]!;
}

export const pct = (a: number, b: number): string => (b === 0 ? '—' : `${Math.round((100 * a) / b)}%`);
export const mmss = (s: number): string => (Number.isNaN(s) ? '—' : `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`);

export function causesText(b: Batch): string {
  return Object.entries(b.causes)
    .sort((x, y) => y[1] - x[1])
    .map(([k, v]) => `${k} ${v}`)
    .join('、');
}
