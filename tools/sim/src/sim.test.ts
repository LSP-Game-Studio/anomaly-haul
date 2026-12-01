// 机器人能把一局打完：外围小偷小摸稳出得来，奔金库的不会卡死，同种子的两局一模一样。
import { describe, expect, it } from 'vitest';
import { haulValue } from '@haul/kernel';
import { playRaid } from './play';
import { runBatch } from './report';

describe('机器人', () => {
  it('只摸外围两个舱：每一局都撤得出来，带着东西', () => {
    const b = runBatch(12, (seed) => ({ seed, plan: { pods: [1, 2], exfil: 'heli' } }));
    expect(b.extracted).toBe(12);
    expect(b.timeouts).toBe(0);
    expect(b.haul).toBeGreaterThan(1500);
  });

  it('奔金库：不会卡死，有人出得来也有人出不来', () => {
    const b = runBatch(24, (seed) => ({ seed, plan: { pods: [1, 3, 7, 6], exfil: 'heli' } }));
    expect(b.timeouts).toBe(0);
    expect(b.extracted).toBeGreaterThan(0);
    expect(b.extracted).toBeLessThan(24);
    expect(b.kills).toBeGreaterThan(10);
  });

  it('同种子同计划：两局一模一样', () => {
    const a = playRaid({ seed: 5, plan: { pods: [1, 7], exfil: 'zipline' } });
    const b = playRaid({ seed: 5, plan: { pods: [1, 7], exfil: 'zipline' } });
    expect(a.seconds).toBe(b.seconds);
    expect(a.raid.player.hp).toBe(b.raid.player.hp);
    expect(a.raid.stats.kills).toBe(b.raid.stats.kills);
    expect(haulValue(a.raid.over?.kept ?? [])).toBe(haulValue(b.raid.over?.kept ?? []));
  });

  it('电梯要先拉闸：走电梯的机器人会去配电室', () => {
    const r = playRaid({ seed: 3, plan: { pods: [1], exfil: 'elevator' }, maxSeconds: 600 });
    expect(r.raid.powerOn || r.raid.over?.extracted === false).toBe(true);
  });
});
