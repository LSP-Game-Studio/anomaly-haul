// 跑一局：机器人打到撤离、阵亡或者超时。
import { TICK_HZ, createRaid, step } from '@haul/kernel';
import type { AnomalyId, GearId, Raid } from '@haul/kernel';
import { Bot } from './bot';
import type { BotPlan } from './bot';

export interface PlayOptions {
  seed: number;
  plan: BotPlan;
  podAnomalies?: readonly AnomalyId[];
  gear?: readonly GearId[];
  /** 最多打多少秒（超时算没出来） */
  maxSeconds?: number;
}

export interface PlayResult {
  raid: Raid;
  extracted: boolean;
  timeout: boolean;
  seconds: number;
}

export function playRaid(o: PlayOptions): PlayResult {
  const raid = createRaid({ seed: o.seed, podAnomalies: o.podAnomalies, gear: o.gear });
  const bot = new Bot(raid, o.plan, o.seed);
  const maxTicks = (o.maxSeconds ?? 900) * TICK_HZ;
  while (raid.over === null && raid.tick < maxTicks) step(raid, bot.think());
  return { raid, extracted: raid.over?.extracted === true, timeout: raid.over === null, seconds: raid.time };
}
