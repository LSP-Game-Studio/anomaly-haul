// 机器人：和真人走同一个 step(input)。会寻路、绕着打、看预警线闪、残血打针、知道几条规程该怎么躲（别停步、别把核芯打满）。
// 它不是高手——反应有概率、站位凭简单的规矩——拿来量"这条规程在一个像样的玩家身上咬不咬人"。
import { ANOMALIES, SIDEARM, emptyInput, exfilOpen, has, lineOfSight } from '@haul/kernel';
import type { AnomalyId, Enemy, ExfilId, Input, Raid } from '@haul/kernel';
import { Rng } from '@haul/kernel';

export interface BotPlan {
  /** 依次去开哪几个收容舱（raid.pods 的下标） */
  pods: number[];
  /** 其中真的要开的（不写 = 全开）；不开的只是路过站一下（对照组：走一样的路、不背东西） */
  open?: number[];
  /** 拿到手就放进隔离箱的 */
  seal?: AnomalyId[];
  exfil: ExfilId;
  /** 看见预警线之后反应过来的概率 */
  skill?: number;
  /** 知不知道规程（知道：背着金像 / 心核不停步，核芯快满了停火） */
  aware?: boolean;
}

type Goal = { kind: 'pod'; index: number; x: number; y: number } | { kind: 'crate'; index: number; x: number; y: number } | { kind: 'switch'; x: number; y: number } | { kind: 'exfil'; x: number; y: number; hold: boolean; radius: number } | null;

export class Bot {
  private readonly rng: Rng;
  private readonly input: Input = emptyInput();
  private podI = 0;
  private path: { x: number; y: number }[] | null = null;
  private pathI = 0;
  private repathT = 0;
  private strafe = 1;
  private strafeT = 0;
  private visitT = 0;
  private lagT = 0;
  private stuckT = 0;
  private stuckX = 0;
  private stuckY = 0;
  private jitterT = 0;
  private jitterA = 0;
  /** 走过的路（每两米记一个点）：打不过就沿着它往回撤，把人引进走廊一个个打 */
  private crumbs: { x: number; y: number }[] = [];
  private dodged = new Set<number>();
  private visited = new Set<number>();
  private readonly skill: number;
  private readonly aware: boolean;

  constructor(
    private readonly raid: Raid,
    private readonly plan: BotPlan,
    seed: number,
  ) {
    this.rng = new Rng(seed ^ 0x5bd1e995);
    this.skill = plan.skill ?? 0.7;
    this.aware = plan.aware ?? true;
  }

  private opens(index: number): boolean {
    return this.plan.open === undefined || this.plan.open.includes(index);
  }

  private goal(): Goal {
    const r = this.raid;
    // 顺路的补给箱：近、看得见、针没满就去开
    const p = r.player;
    if (p.medkits < 4) {
      for (let i = 0; i < r.crates.length; i++) {
        const c = r.crates[i]!;
        if (!c.opened && Math.hypot(c.x - p.x, c.y - p.y) < 11 && lineOfSight(r.map, p.x, p.y, c.x, c.y)) return { kind: 'crate', index: i, x: c.x, y: c.y };
      }
    }
    while (this.podI < this.plan.pods.length) {
      const idx = this.plan.pods[this.podI]!;
      const pod = r.pods[idx]!;
      if (pod.opened || this.visited.has(idx)) {
        this.podI++;
        continue;
      }
      return { kind: 'pod', index: idx, x: pod.x, y: pod.y };
    }
    if (this.plan.exfil === 'elevator' && !r.powerOn) return { kind: 'switch', x: r.map.powerSwitch.x, y: r.map.powerSwitch.y };
    const ex = r.map.exfils.find((e) => e.id === this.plan.exfil)!;
    // 货运门封了（警报）就改走直升机
    const use = exfilOpen(r, ex.id) || ex.id === 'elevator' ? ex : r.map.exfils.find((e) => e.id === 'heli')!;
    return { kind: 'exfil', x: use.x, y: use.y, hold: use.mode === 'hold', radius: use.radius };
  }

  private threats(): Enemy[] {
    const p = this.raid.player;
    const out: Enemy[] = [];
    for (const e of this.raid.enemies) {
      if (e.hp <= 0 || !e.visible) continue;
      const d = Math.hypot(e.x - p.x, e.y - p.y);
      if (d > SIDEARM.range + 3) continue;
      if (!lineOfSight(this.raid.map, p.x, p.y, e.x, e.y)) continue;
      out.push(e);
    }
    out.sort((a, b) => Math.hypot(a.x - p.x, a.y - p.y) - Math.hypot(b.x - p.x, b.y - p.y));
    return out;
  }

  /** 这一个 tick 按什么键 */
  think(): Input {
    const r = this.raid;
    const p = r.player;
    const inp = this.input;
    const dt = 1 / 60;
    inp.fire = false;
    inp.dash = false;
    inp.reload = false;
    inp.medkit = false;
    inp.decoy = false;
    inp.interact = false;
    inp.drop = -1;
    inp.seal = -1;
    inp.unseal = -1;
    inp.moveX = 0;
    inp.moveY = 0;

    // 拿到要封的就封
    if (this.plan.seal !== undefined) {
      const i = r.pack.findIndex((it) => this.plan.seal!.includes(it.id));
      if (i >= 0 && r.sealed.length < r.caseSlots && ANOMALIES[r.pack[i]!.id].sealable) inp.seal = i;
    }
    // 背包满了、下一个要开的舱装不下：丢掉最不值钱的
    const goal = this.goal();
    if (goal !== null && goal.kind === 'pod' && this.opens(goal.index) && r.pack.length >= r.packSlots && r.sealed.length >= r.caseSlots) {
      let worst = 0;
      for (let i = 1; i < r.pack.length; i++) if (ANOMALIES[r.pack[i]!.id].value < ANOMALIES[r.pack[worst]!.id].value) worst = i;
      inp.drop = worst;
    }

    if (p.hp < 48 && p.medkits > 0) inp.medkit = true;

    const threats = this.threats();
    const mustMove = this.aware && (has(r, 'frost') || has(r, 'idol'));
    let mx = 0;
    let my = 0;
    let wantStill = false;

    this.strafeT -= dt;
    if (this.strafeT <= 0) {
      this.strafeT = this.rng.range(0.7, 1.6);
      this.strafe = -this.strafe;
    }

    if (threats.length > 0) {
      // 打：瞄最近的；横着走，太近就退、太远就凑上去
      const t = threats[0]!;
      const d = Math.hypot(t.x - p.x, t.y - p.y) || 1;
      const ux = (t.x - p.x) / d;
      const uy = (t.y - p.y) / d;
      inp.aimX = t.x;
      inp.aimY = t.y;
      // 核芯快满了就停火——除非慌了（贴脸、残血）：人在这种时候是顾不上看热量的
      const panic = d < 4.5 || p.hp < 30;
      const hot = this.aware && has(r, 'core') && p.heat > 0.8 && !panic;
      inp.fire = !hot && d <= SIDEARM.range;
      mx = -uy * this.strafe;
      my = ux * this.strafe;
      // 人多、贴脸、残血：沿来路后撤（边退边打）
      const crowded = threats.length >= 2 || d < 6 || p.hp < 45;
      if (crowded && this.crumbs.length > 1) {
        let c = this.crumbs[this.crumbs.length - 1]!;
        while (this.crumbs.length > 1 && Math.hypot(c.x - p.x, c.y - p.y) < 1.2) {
          this.crumbs.pop();
          c = this.crumbs[this.crumbs.length - 1]!;
        }
        const cd = Math.hypot(c.x - p.x, c.y - p.y) || 1;
        mx = mx * 0.45 + (c.x - p.x) / cd;
        my = my * 0.45 + (c.y - p.y) / cd;
      }
      const keep = t.kind === 'warden' ? 12.5 : t.kind === 'turret' ? 13 : t.kind === 'marksman' ? 11 : 9;
      if (d < keep - 2) {
        mx -= ux * 0.9;
        my -= uy * 0.9;
      } else if (d > keep + 3) {
        mx += ux * 0.9;
        my += uy * 0.9;
      }
      // 闪：有人的预警快到点了、线又正指着我
      for (const e of threats) {
        if (e.state !== 'windup' || e.windup > 0.24 || this.dodged.has(e.id * 1000 + Math.floor(r.time))) continue;
        const ex = Math.cos(e.angle);
        const ey = Math.sin(e.angle);
        const rx = p.x - e.x;
        const ry = p.y - e.y;
        const along = rx * ex + ry * ey;
        const off = Math.abs(rx * ey - ry * ex);
        if (along > 0 && off < 1.1) {
          this.dodged.add(e.id * 1000 + Math.floor(r.time));
          if (this.rng.chance(this.skill)) {
            inp.dash = true;
            const side = rx * ey - ry * ex > 0 ? 1 : -1;
            mx = ey * side;
            my = -ex * side;
          }
        }
      }
    } else if (goal !== null) {
      const d = Math.hypot(goal.x - p.x, goal.y - p.y);
      // 没人：朝着走的方向看；顺手换弹
      if (p.ammo < SIDEARM.mag * 0.6 && p.reloading <= 0) inp.reload = true;
      const reach = goal.kind === 'exfil' ? (goal.hold ? 0.5 : goal.radius * 0.5) : 1.15;
      const last = this.crumbs[this.crumbs.length - 1];
      if (last === undefined || Math.hypot(last.x - p.x, last.y - p.y) >= 2) {
        this.crumbs.push({ x: p.x, y: p.y });
        if (this.crumbs.length > 400) this.crumbs.shift();
      }
      if (d > reach) {
        const [gx, gy] = this.steer(goal.x, goal.y, dt);
        mx = gx;
        my = gy;
        inp.aimX = p.x + gx * 4;
        inp.aimY = p.y + gy * 4;
      } else if (goal.kind === 'pod' && !this.opens(goal.index)) {
        // 对照组：站够开舱的时间就走
        this.visitT += dt;
        wantStill = true;
        if (this.visitT >= 1.5) {
          this.visitT = 0;
          this.visited.add(goal.index);
        }
      } else if (goal.kind === 'pod' || goal.kind === 'switch' || goal.kind === 'crate') {
        inp.interact = true;
        wantStill = true;
      } else if (goal.kind === 'exfil') {
        if (goal.hold) {
          inp.interact = true;
          wantStill = true;
        } else if (mustMove) {
          // 圈里兜圈子
          const a = r.time * 2.2;
          mx = Math.cos(a);
          my = Math.sin(a);
        } else wantStill = true;
      }
    }

    // 天罚的落点：看见圈就往外走
    for (const st of r.strikes) {
      const sd = Math.hypot(p.x - st.x, p.y - st.y);
      if (sd < st.radius + 0.8) {
        const k = sd > 0.05 ? 1 / sd : 0;
        mx = k > 0 ? (p.x - st.x) * k : 1;
        my = k > 0 ? (p.y - st.y) * k : 0;
        wantStill = false;
        inp.interact = false;
      }
    }

    // 站在撤离圈里等的时候（有敌人）别出圈
    if (threats.length > 0 && goal !== null && goal.kind === 'exfil' && !goal.hold) {
      const d = Math.hypot(goal.x - p.x, goal.y - p.y);
      if (d < goal.radius + 6 && d > goal.radius * 0.6) {
        mx += ((goal.x - p.x) / d) * 1.4;
        my += ((goal.y - p.y) / d) * 1.4;
      }
    }

    // 卡住了：乱走两步
    if (!wantStill) {
      this.stuckT += dt;
      if (this.stuckT >= 1.5) {
        if (Math.hypot(p.x - this.stuckX, p.y - this.stuckY) < 0.8 && threats.length === 0) {
          this.jitterT = 0.6;
          this.jitterA = this.rng.range(0, Math.PI * 2);
          this.path = null;
        }
        this.stuckT = 0;
        this.stuckX = p.x;
        this.stuckY = p.y;
      }
      if (this.jitterT > 0) {
        this.jitterT -= dt;
        mx = Math.cos(this.jitterA);
        my = Math.sin(this.jitterA);
      }
    } else this.stuckT = 0;

    // 人的手没那么准：站定办完事（开舱、拉闸）之后要慢半拍才迈步
    if (wantStill) this.lagT = this.rng.range(0.05, 0.4);
    else if (this.lagT > 0 && threats.length === 0) {
      this.lagT -= dt;
      wantStill = true;
    }
    const l = Math.hypot(mx, my);
    if (!wantStill && l > 0.01) {
      inp.moveX = mx / l;
      inp.moveY = my / l;
    }
    return inp;
  }

  /** 沿路走到 (tx, ty)：返回这一步的方向 */
  private steer(tx: number, ty: number, dt: number): [number, number] {
    const r = this.raid;
    const p = r.player;
    this.repathT -= dt;
    if (this.path === null || this.repathT <= 0) {
      this.path = r.paths.find(p.x, p.y, tx, ty);
      this.pathI = 0;
      this.repathT = 0.6;
    }
    const path = this.path;
    if (path === null || path.length === 0) {
      const d = Math.hypot(tx - p.x, ty - p.y) || 1;
      return [(tx - p.x) / d, (ty - p.y) / d];
    }
    while (this.pathI < path.length - 1 && Math.hypot(path[this.pathI]!.x - p.x, path[this.pathI]!.y - p.y) < 0.8) this.pathI++;
    const wp = path[this.pathI]!;
    const d = Math.hypot(wp.x - p.x, wp.y - p.y) || 1;
    return [(wp.x - p.x) / d, (wp.y - p.y) / d];
  }
}

