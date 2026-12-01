// 逐局看：pnpm exec tsx tools/sim/src/probe.ts [局数] [撤离路线]。每局一行（结局、时长、击杀、最后在哪、背着什么），调机器人和数值时用。
import type { ExfilId } from '@haul/kernel';
import { playRaid } from './play';

const n = Number(process.argv[2] ?? 20);
const exfil = (process.argv[3] ?? 'heli') as ExfilId;
const t0 = performance.now();
const causes: Record<string, number> = {};
let time = 0;
for (let s = 1; s <= n; s++) {
  const r = playRaid({ seed: s, plan: { pods: [1, 3, 7, 6], exfil } });
  const c = r.timeout ? 'timeout' : r.extracted ? 'out' : String(r.raid.over!.cause);
  causes[c] = (causes[c] ?? 0) + 1;
  time += r.seconds;
  const p = r.raid.player;
  console.log(`${s}\t${c}\t${r.seconds.toFixed(0)}s\t击杀 ${r.raid.stats.kills}\t血 ${p.hp.toFixed(0)}\t(${p.x.toFixed(0)}, ${p.y.toFixed(0)})\t${[...r.raid.pack, ...r.raid.sealed].map((i) => i.id).join(',')}`);
}
console.log(causes, `平均 ${(time / n).toFixed(0)}s，每局 ${((performance.now() - t0) / n).toFixed(0)}ms`);
