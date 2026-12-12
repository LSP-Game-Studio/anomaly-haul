// 画面上的反馈：子弹的曳光、敌人出手前的预警线、天罚的落点、枪口火光、火星、伤害数字、震屏和顿帧，还有地上的东西（掉落的奇物、现金、诱饵）。
// 只读内核：每个 tick 的事件（raid.events）在 onEvents 里换成特效和声音；每帧在 render 里把跟着状态走的东西（预警、曳光、主角身上的力场）摆好。
import type { Beam, FrameClock, GroundMark, Instance, Mesh, PointLight, Renderer } from '@dream/engine';
import type { Vec3 } from '@dream/format';
import { isSourceLanguage, t } from '@dream/i18n';
import { box, buildMesh } from '@dream/procgen';
import { ANOMALIES, ENEMIES, RULES, has, raycast } from '@haul/kernel';
import type { Raid, RaidEvent } from '@haul/kernel';
import type { Actors } from './actors';
import { ENEMY_BULLET, ENEMY_LOOK, PLAYER_BULLET, TELEGRAPH, TELEGRAPH_SNIPER, TIER_LOOK } from './look';
import type { Sound } from './sound';

/** 飘字要用的字（数字之外） */
const ZH_FLOAT_GLYPHS = '0123456789+-$!弹反尖啸冻结解熔毁天罚回声血爆封箱已拒绝'; // i18n-ignore
const EN_FLOAT_GLYPHS = '0123456789+-$!ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
export function floatGlyphs(): string {
  return isSourceLanguage() ? ZH_FLOAT_GLYPHS : EN_FLOAT_GLYPHS;
}

const m4 = (x: number, y: number, z: number, s = 1): Float32Array => new Float32Array([s, 0, 0, 0, 0, s, 0, 0, 0, 0, s, 0, x, y, z, 1]);

export class Effects {
  private readonly tracers: Beam[] = [];
  private readonly telegraphs = new Map<number, { mark: GroundMark; laser: Beam | null }>();
  private readonly strikes = new Map<object, GroundMark>();
  private readonly drops = new Map<number, { inst: Instance; light: PointLight }>();
  private readonly cash: Instance[] = [];
  private readonly decoys = new Map<object, { inst: Instance; light: PointLight }>();
  private readonly orb: Mesh;
  private readonly coin: Mesh;
  private readonly torch: PointLight;
  private readonly sight: Beam;
  private frostRing: GroundMark | null = null;
  private gravityCone: GroundMark | null = null;
  private shake = 0;
  private readonly m = new Float32Array(16);
  /** 屏幕边上的红晕（受伤）现在多强 */
  hurt = 0;

  constructor(
    private readonly r: Renderer,
    private readonly actors: Actors,
    private readonly sound: Sound,
    private readonly clock: () => FrameClock | null,
  ) {
    const glow = r.createMaterial({ name: 'fx-glow', baseColor: [1, 1, 1, 1], unlit: true, outline: false, castShadow: false });
    this.orb = r.createMesh(buildMesh(box([0.42, 0.42, 0.42], { col: [1, 1, 1], bevel: 0.12 }), 'drop-orb', { ao: false }), [glow]);
    this.coin = r.createMesh(buildMesh(box([0.22, 0.08, 0.14], { col: [1, 1, 1] }), 'cash', { ao: false }), [glow]);
    this.torch = r.lights.add({ position: [0, 3, 0], color: [1, 0.96, 0.88], intensity: 0.85, radius: 15 });
    // 枪上的指示激光：细细的一道，告诉你这一枪往哪去
    this.sight = r.beams.add({ color: [0.3, 1.2, 1.5], width: 0.05, opacity: 0 });
  }

  /** 一局开始：清场 */
  begin(): void {
    for (const t of this.telegraphs.values()) {
      t.mark.remove();
      t.laser?.remove();
    }
    this.telegraphs.clear();
    for (const m of this.strikes.values()) m.remove();
    this.strikes.clear();
    for (const d of this.drops.values()) {
      d.inst.remove();
      d.light.remove();
    }
    this.drops.clear();
    for (const d of this.decoys.values()) {
      d.inst.remove();
      d.light.remove();
    }
    this.decoys.clear();
    for (const c of this.cash) c.visible = false;
    this.frostRing?.remove();
    this.frostRing = null;
    this.gravityCone?.remove();
    this.gravityCone = null;
    this.r.particles.clear();
    this.r.floatText.clear();
    this.shake = 0;
    this.hurt = 0;
  }

  private text(text: string, x: number, y: number, h: number, color: Vec3, size = 0.024, crit = false): void {
    this.r.floatText.spawn({ text, position: [x, h, y], color, size, style: crit ? 'crit' : 'normal', life: crit ? 1.0 : 0.7, velocity: [(Math.random() - 0.5) * 0.06, 0.13] });
  }

  private sparks(x: number, h: number, y: number, color: Vec3, count: number, speed = 5): void {
    this.r.particles.burst({ position: [x, h, y], count, spread: Math.PI, speed: [speed * 0.4, speed], life: [0.12, 0.32], size: [0.03, 0.07], color: [color[0], color[1], color[2], 1], gravity: 6, drag: 3, additive: 1, shape: 'spark', stretch: 0.03 });
  }

  private ring(x: number, y: number, radius: number, color: Vec3, life: number): void {
    this.r.marks.add({ kind: 'ring', x, y, inner: radius * 0.86, outer: radius }, { color, pattern: 'zone', opacity: 0.9, life, fade: life * 0.7, interior: 0.5, fadeIn: 0.03 });
  }

  /** 这一个 tick 里发生的事 → 特效和声音 */
  onEvents(raid: Raid, events: readonly RaidEvent[]): void {
    const p = raid.player;
    for (const ev of events) {
      switch (ev.type) {
        case 'shot': {
          const h = ev.byPlayer ? 1.3 : this.actors.muzzleHeight(ev.kind);
          const mx = ev.x + Math.cos(ev.angle) * 0.8;
          const my = ev.y + Math.sin(ev.angle) * 0.8;
          const c = ev.byPlayer ? PLAYER_BULLET : ENEMY_BULLET;
          this.r.lights.flash({ position: [mx, h, my], color: c, intensity: ev.byPlayer ? 1.6 : 1.1, radius: 5, life: 0.07 });
          this.sparks(mx, h, my, c, 3, 4);
          if (ev.byPlayer) {
            if (!ev.echo) this.actors.playerShot();
            else this.text(t('回声'), ev.x, ev.y, 2.1, [0.7, 0.8, 1], 0.016);
            this.sound.play(ev.silent ? 'shotSilent' : 'shot');
            this.shake = Math.max(this.shake, 0.0025);
          } else if (Math.hypot(ev.x - p.x, ev.y - p.y) < 30) this.sound.play('enemyShot', 0.5);
          break;
        }
        case 'hit':
          this.text(String(Math.round(ev.damage)), ev.x, ev.y, 1.9, ev.crit ? [1, 0.85, 0.35] : [0.95, 0.95, 0.95], ev.crit ? 0.026 : 0.02, ev.crit);
          this.sparks(ev.x, 1.2, ev.y, [1.6, 1.2, 0.6], 5);
          this.sound.play('hit', 0.5);
          break;
        case 'arc':
          this.r.beams.flash([ev.x0, 1.2, ev.y0], [ev.x1, 1.2, ev.y1], { color: [0.5, 1.4, 2.4], width: 0.35, life: 0.16, pattern: 'flow' });
          this.sound.play('zap', 0.5);
          break;
        case 'kill': {
          const c = ENEMY_LOOK[ev.kind].accent;
          this.r.particles.burst({ position: [ev.x, 1.1, ev.y], count: ev.boss ? 60 : 22, spread: Math.PI, speed: [1.5, ev.boss ? 9 : 6], life: [0.25, 0.7], size: [0.05, 0.14], color: [c[0] * 1.6, c[1] * 1.6, c[2] * 1.6, 1], gravity: 5, drag: 2.5, additive: 1, shape: 'dot' });
          this.r.lights.flash({ position: [ev.x, 1.2, ev.y], color: c, intensity: 2.2, radius: ev.boss ? 12 : 7, life: 0.25 });
          this.shake = Math.max(this.shake, ev.boss ? 0.02 : 0.006);
          this.clock()?.hitStop(ev.boss ? 0.09 : 0.03);
          this.sound.play(ev.boss ? 'bossDown' : 'kill');
          break;
        }
        case 'hurt':
          this.hurt = Math.min(1, this.hurt + 0.35 + ev.damage / 60);
          this.shake = Math.max(this.shake, 0.006 + ev.damage / 3000);
          this.text(`-${Math.max(1, Math.round(ev.damage))}`, p.x, p.y, 2.2, ev.back ? [1, 0.3, 0.9] : ev.echo ? [0.7, 0.8, 1] : [1, 0.32, 0.28], 0.024, ev.back);
          this.sparks(p.x, 1.2, p.y, [2, 0.4, 0.3], 8);
          this.sound.play(ev.echo ? 'echoHurt' : 'hurt');
          break;
        case 'wall':
          this.sparks(ev.x, 1.2, ev.y, ev.ricochet ? [0.6, 1.6, 2] : [1.4, 1.2, 0.8], ev.ricochet ? 6 : 3, 3);
          if (ev.ricochet) this.sound.play('ricochet', 0.35);
          break;
        case 'reflect':
          this.text(t('弹反!'), ev.x, ev.y, 2.1, [0.9, 0.5, 1], 0.024, true);
          this.r.lights.flash({ position: [ev.x, 1.2, ev.y], color: [0.8, 0.4, 1], intensity: 2, radius: 5, life: 0.12 });
          this.sparks(ev.x, 1.2, ev.y, [1.6, 0.7, 2], 10);
          this.clock()?.hitStop(0.025);
          this.sound.play('reflect');
          break;
        case 'pickup': {
          const g = TIER_LOOK[ANOMALIES[ev.id].tier].glow;
          this.r.particles.burst({ position: [ev.x, 1.2, ev.y], count: 30, spread: Math.PI, speed: [1, 5], life: [0.3, 0.8], size: [0.04, 0.1], color: [g[0] * 2, g[1] * 2, g[2] * 2, 1], gravity: -1.5, drag: 2, additive: 1, shape: 'dot' });
          this.r.lights.flash({ position: [ev.x, 1.5, ev.y], color: g, intensity: 3, radius: 10, life: 0.4 });
          this.ring(ev.x, ev.y, 2.4, g, 0.5);
          this.text(`+$${ANOMALIES[ev.id].value}`, ev.x, ev.y, 2.3, [1, 0.9, 0.4], 0.026, true);
          this.sound.play(ANOMALIES[ev.id].tier === 'stable' || ANOMALIES[ev.id].tier === 'variant' ? 'pickup' : 'pickupBig');
          if (ev.sealed) this.text(t('封箱'), ev.x, ev.y, 1.8, [0.6, 0.9, 1], 0.018);
          break;
        }
        case 'seal':
          this.text(ev.sealed ? t('封箱') : t('解封'), p.x, p.y, 2.2, [0.6, 0.9, 1], 0.02);
          this.sound.play('seal');
          break;
        case 'drop':
          this.sound.play('drop');
          break;
        case 'crate':
          this.text(`+$${ev.cash}`, ev.x, ev.y, 1.6, [0.5, 1, 0.7], 0.02);
          this.sound.play('crate');
          break;
        case 'cash':
          this.text(`+$${Math.round(ev.amount)}`, p.x, p.y, 2.0, [1, 0.9, 0.4], 0.018);
          this.sound.play('cash', 0.6);
          break;
        case 'scream':
          for (const k of [0.25, 0.5, 0.75, 1]) this.ring(ev.x, ev.y, RULES.idol.stunRadius * 2.4 * k, [2, 1.6, 0.3], 0.35 + k * 0.5);
          this.text(t('尖啸!'), ev.x, ev.y, 2.5, [1, 0.85, 0.2], 0.034, true);
          this.shake = Math.max(this.shake, 0.014);
          this.sound.play('scream');
          break;
        case 'freeze':
          this.text(t('冻结!'), p.x, p.y, 2.5, [0.6, 0.9, 1.4], 0.034, true);
          this.r.particles.burst({ position: [p.x, 1, p.y], count: 36, spread: Math.PI, speed: [0.5, 3], life: [0.4, 1.0], size: [0.05, 0.12], color: [0.8, 1.4, 2, 1], gravity: 1, drag: 3, additive: 1, shape: 'dot' });
          this.sound.play('freeze');
          break;
        case 'thaw':
          this.sparks(p.x, 1.2, p.y, [0.8, 1.4, 2], 14);
          this.sound.play('thaw');
          break;
        case 'meltdown':
          this.text(t('熔毁!'), ev.x, ev.y, 2.6, [0.5, 1, 2], 0.04, true);
          this.r.particles.burst({ position: [ev.x, 1, ev.y], count: 90, spread: Math.PI, speed: [2, 14], life: [0.3, 0.9], size: [0.06, 0.2], color: [0.6, 1.6, 3, 1], gravity: 2, drag: 2, additive: 1, shape: 'spark', stretch: 0.03 });
          this.r.lights.flash({ position: [ev.x, 1.5, ev.y], color: [0.4, 0.8, 1.6], intensity: 5, radius: 16, life: 0.45 });
          this.ring(ev.x, ev.y, RULES.core.blastRadius, [0.6, 1.6, 3], 0.6);
          this.shake = Math.max(this.shake, 0.03);
          this.clock()?.hitStop(0.08);
          this.sound.play('meltdown');
          break;
        case 'nova':
          this.ring(ev.x, ev.y, RULES.chalice.novaRadius, [2.4, 0.3, 0.4], 0.45);
          this.text(t('血爆'), ev.x, ev.y, 2.4, [1, 0.3, 0.4], 0.022);
          this.r.lights.flash({ position: [ev.x, 1.2, ev.y], color: [1, 0.2, 0.3], intensity: 2.4, radius: 9, life: 0.25 });
          this.sound.play('nova');
          break;
        case 'strikeWarn':
          this.text(t('天罚'), ev.x, ev.y, 2.6, [1, 0.5, 1], 0.028, true);
          this.sound.play('strikeWarn');
          break;
        case 'strike':
          this.r.beams.flash([ev.x, 14, ev.y], [ev.x, 0, ev.y], { color: [2.4, 0.8, 2.6], width: 2.2, life: 0.3 });
          this.r.particles.burst({ position: [ev.x, 0.3, ev.y], count: 60, spread: Math.PI * 0.5, speed: [2, 10], life: [0.3, 0.8], size: [0.06, 0.16], color: [2, 0.8, 2.4, 1], gravity: 6, drag: 2, additive: 1, shape: 'spark', stretch: 0.03 });
          this.r.lights.flash({ position: [ev.x, 2, ev.y], color: [1, 0.5, 1], intensity: 5, radius: 12, life: 0.35 });
          this.shake = Math.max(this.shake, 0.018);
          this.sound.play('strike');
          break;
        case 'homingBlast':
          this.r.particles.burst({ position: [ev.x, 1, ev.y], count: 50, spread: Math.PI, speed: [2, 10], life: [0.3, 0.8], size: [0.06, 0.18], color: [0.5, 2, 1.6, 1], gravity: 3, drag: 2, additive: 1, shape: 'dot' });
          this.ring(ev.x, ev.y, 5, [0.5, 2, 1.6], 0.5);
          this.shake = Math.max(this.shake, 0.02);
          this.sound.play('meltdown');
          break;
        case 'dash':
          this.r.particles.burst({ position: [p.x, 0.6, p.y], count: 12, spread: Math.PI, speed: [0.5, 2.5], life: [0.2, 0.45], size: [0.05, 0.12], color: [0.4, 1.4, 2, 0.8], gravity: 0, drag: 3, additive: 1, shape: 'dot' });
          this.sound.play('dash');
          break;
        case 'dashDenied':
        case 'deny':
          this.sound.play('deny');
          break;
        case 'reload':
          this.sound.play('reload');
          break;
        case 'reloaded':
          this.sound.play('reloaded');
          break;
        case 'medkit':
          this.text(`+${Math.round(ev.heal)}`, p.x, p.y, 2.2, [0.4, 1, 0.6], 0.026, true);
          this.r.particles.burst({ position: [p.x, 0.5, p.y], count: 20, spread: 0.6, speed: [1, 3], life: [0.4, 0.8], size: [0.04, 0.09], color: [0.4, 2, 0.8, 1], gravity: -2, drag: 2, additive: 1, shape: 'dot' });
          this.sound.play('medkit');
          break;
        case 'decoy':
          this.sound.play('seal');
          break;
        case 'alarm':
          this.sound.play('alarm');
          this.shake = Math.max(this.shake, 0.012);
          break;
        case 'wave':
          this.sound.play('wave');
          break;
        case 'spotted': {
          const e = raid.enemies.find((x) => x.id === ev.enemy);
          if (e !== undefined && e.visible) this.text('!', e.x, e.y, 2.4, [1, 0.8, 0.2], 0.036, true);
          this.sound.play('spotted', 0.4);
          break;
        }
        case 'exfilStart':
          this.sound.play('exfil');
          break;
        case 'over':
          this.sound.play(ev.extracted ? 'extract' : 'death');
          break;
        default:
          break;
      }
    }
  }

  /** 摆好这一帧跟着状态走的东西。alpha：两个 tick 之间的插值系数 */
  render(raid: Raid, alpha: number, dt: number, time: number): void {
    const r = this.r;
    const p = raid.player;
    const pos = this.actors.playerPos;
    const tickDt = alpha / 60;

    // 子弹：一小段曳光
    const bullets = raid.bullets;
    while (this.tracers.length < bullets.length) this.tracers.push(r.beams.add({ color: PLAYER_BULLET, width: 0.22, opacity: 0 }));
    for (let i = 0; i < this.tracers.length; i++) {
      const t = this.tracers[i]!;
      const b = bullets[i];
      if (b === undefined) {
        t.opacity = 0;
        continue;
      }
      const x = b.x + b.vx * tickDt;
      const y = b.y + b.vy * tickDt;
      const sp = Math.hypot(b.vx, b.vy) || 1;
      const len = b.fromPlayer ? 0.9 : 0.6;
      t.set(x - (b.vx / sp) * len, 1.25, y - (b.vy / sp) * len, x, 1.25, y);
      const c = b.reflected ? [2, 0.7, 2.4] : b.wild ? [0.6, 1.6, 2.2] : b.fromPlayer ? (b.crit ? [2.4, 0.6, 0.7] : PLAYER_BULLET) : ENEMY_BULLET;
      t.setColor(c[0]!, c[1]!, c[2]!);
      t.width = b.fromPlayer ? 0.2 : 0.3;
      t.opacity = 0.95;
    }

    // 预警：出手前地上的线（看得见的敌人才有）
    const live = new Set<number>();
    for (const e of raid.enemies) {
      if (e.state !== 'windup' || !e.visible || e.hp <= 0) continue;
      live.add(e.id);
      const s = e.spec;
      const dx = Math.cos(e.angle);
      const dy = Math.sin(e.angle);
      const reach = Math.min(s.range + 4, raycast(raid.map, e.x, e.y, dx, dy, s.range + 4).dist);
      const sniper = e.kind === 'marksman';
      const shape = s.pellets > 1 ? ({ kind: 'cone', x: e.x, y: e.y, radius: Math.min(reach, 12), dirX: dx, dirY: dy, halfAngleCos: Math.cos(s.fan + 0.06) } as const) : ({ kind: 'rect', x: e.x, y: e.y, dirX: dx, dirY: dy, length: reach, width: sniper ? 0.35 : 0.55 } as const);
      let t = this.telegraphs.get(e.id);
      if (t === undefined) {
        const mark = r.marks.add(shape, { color: sniper ? TELEGRAPH_SNIPER : TELEGRAPH, pattern: 'telegraph', opacity: 0.85, ...(e.spec.boss ? { boss: 'rays' as const } : {}) });
        const laser = sniper || e.kind === 'turret' ? r.beams.add({ color: sniper ? TELEGRAPH_SNIPER : TELEGRAPH, width: 0.09, opacity: 0.8 }) : null;
        t = { mark, laser };
        this.telegraphs.set(e.id, t);
      }
      t.mark.setShape(shape);
      t.mark.fill = 1 - Math.max(0, e.windup) / s.windup;
      const h = this.actors.muzzleHeight(e.kind);
      t.laser?.set(e.x, h, e.y, e.x + dx * reach, h, e.y + dy * reach);
    }
    for (const [id, t] of this.telegraphs) {
      if (live.has(id)) continue;
      t.mark.fadeOut(0.1);
      t.laser?.remove();
      this.telegraphs.delete(id);
    }

    // 天罚的落点
    for (const s of raid.strikes) {
      let m = this.strikes.get(s);
      if (m === undefined) {
        m = r.marks.add({ kind: 'circle', x: s.x, y: s.y, radius: s.radius }, { color: [2, 0.6, 2.2], pattern: 'target', opacity: 0.9 });
        this.strikes.set(s, m);
      }
      m.fill = 1 - s.t / s.total;
    }
    for (const [s, m] of this.strikes) {
      if (raid.strikes.includes(s as never)) continue;
      m.fadeOut(0.15);
      this.strikes.delete(s);
    }

    // 地上的奇物
    const seen = new Set<number>();
    for (const d of raid.drops) {
      seen.add(d.uid);
      let v = this.drops.get(d.uid);
      const g = TIER_LOOK[ANOMALIES[d.id].tier].glow;
      if (v === undefined) {
        v = { inst: r.addStatic(this.orb, { castShadow: false, tint: [g[0] * 2, g[1] * 2, g[2] * 2] }), light: r.lights.add({ position: [d.x, 1, d.y], color: g, intensity: 1.4, radius: 6 }) };
        this.drops.set(d.uid, v);
      }
      const y = 0.75 + Math.sin(time * 3 + d.uid) * 0.12;
      const a = time * 1.5 + d.uid;
      const c = Math.cos(a);
      const s = Math.sin(a);
      this.m.set([c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, d.x, y, d.y, 1]);
      v.inst.setMatrix(this.m);
    }
    for (const [uid, v] of this.drops) {
      if (seen.has(uid)) continue;
      v.inst.remove();
      v.light.remove();
      this.drops.delete(uid);
    }

    // 现金
    while (this.cash.length < raid.cashDrops.length) this.cash.push(r.addStatic(this.coin, { castShadow: false, tint: [2, 1.6, 0.4] }));
    for (let i = 0; i < this.cash.length; i++) {
      const c = raid.cashDrops[i];
      const inst = this.cash[i]!;
      inst.visible = c !== undefined;
      if (c !== undefined) inst.setMatrix(m4(c.x, 0.3 + Math.abs(Math.sin(time * 5 + i)) * 0.15, c.y));
    }

    // 诱饵
    for (const d of raid.decoys) {
      if (!this.decoys.has(d)) this.decoys.set(d, { inst: r.addStatic(this.orb, { castShadow: false, tint: [0.4, 1.6, 2.4], matrix: m4(d.x, 1, d.y, 1.6) }), light: r.lights.add({ position: [d.x, 1.2, d.y], color: [0.3, 0.8, 1], intensity: 2, radius: 8 }) });
    }
    for (const [d, v] of this.decoys) {
      if (raid.decoys.includes(d as never)) continue;
      v.inst.remove();
      v.light.remove();
      this.decoys.delete(d);
    }

    // 主角身上的力场：霜冻的圈、重力盒的弹反扇面
    if (has(raid, 'frost')) {
      this.frostRing ??= r.marks.add({ kind: 'ring', x: p.x, y: p.y, inner: RULES.frost.radius - 0.25, outer: RULES.frost.radius }, { color: [0.5, 1.2, 2], pattern: 'zone', opacity: 0.45, interior: 0.3 });
      this.frostRing.setShape({ kind: 'ring', x: pos[0], y: pos[2], inner: RULES.frost.radius - 0.25, outer: RULES.frost.radius });
    } else if (this.frostRing !== null) {
      this.frostRing.fadeOut(0.2);
      this.frostRing = null;
    }
    if (has(raid, 'gravity')) {
      const shape = { kind: 'cone', x: pos[0], y: pos[2], radius: 2.2, dirX: Math.cos(p.aim), dirY: Math.sin(p.aim), halfAngleCos: RULES.gravity.frontCos } as const;
      this.gravityCone ??= r.marks.add(shape, { color: [1.2, 0.5, 2], pattern: 'zone', opacity: 0.5, interior: 0.25 });
      this.gravityCone.setShape(shape);
      this.gravityCone.opacity = p.reflectCd > 0 ? 0.15 : 0.55;
    } else if (this.gravityCone !== null) {
      this.gravityCone.fadeOut(0.2);
      this.gravityCone = null;
    }

    // 指示激光：从枪口到墙（或者射程尽头）
    if (raid.over === null && p.frozen <= 0) {
      const dx = Math.cos(p.aim);
      const dy = Math.sin(p.aim);
      const reach = Math.min(17, raycast(raid.map, pos[0], pos[2], dx, dy, 17).dist);
      this.sight.set(pos[0] + dx * 0.9, 1.28, pos[2] + dy * 0.9, pos[0] + dx * reach, 1.28, pos[2] + dy * reach);
      this.sight.opacity = p.reloading > 0 ? 0.08 : 0.3;
    } else this.sight.opacity = 0;

    // 手电：跟着主角的一盏灯；静默黑匣背着时照得近
    const vision = has(raid, 'silence') ? RULES.silence.vision : 19;
    this.torch.setPosition(pos[0] + Math.cos(p.aim) * 1.5, 3.2, pos[2] + Math.sin(p.aim) * 1.5);
    this.torch.radius = vision * 0.85;
    this.torch.intensity = 0.85;
    // 暗角收放：看得见多远，亮的那一圈就多大。一屏的高度约合地面上 18 米；圈从视野的一半开始暗、到视野的尽头全黑
    const span = 2 * r.camera.distance * Math.tan(r.camera.fov / 2);
    const inner = (vision / span) * 0.5;
    const k = Math.min(1, dt * 4);
    r.post.vignetteInner += (inner - r.post.vignetteInner) * k;
    r.post.vignetteOuter += ((vision / span) * 0.97 - r.post.vignetteOuter) * k;

    // 震屏、受伤的红边
    this.shake = Math.max(0, this.shake - dt * 0.06);
    const sh = this.shake;
    r.camera.shake[0] = (Math.random() - 0.5) * 2 * sh;
    r.camera.shake[1] = (Math.random() - 0.5) * 2 * sh;
    this.hurt = Math.max(0, this.hurt - dt * 1.6);
    const low = p.hp < 30 ? 0.25 + 0.15 * Math.sin(time * 6) : 0;
    r.edgeTint.strength = Math.min(0.85, Math.max(this.hurt * 0.8, low));
    void ENEMIES;
  }
}
