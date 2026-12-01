// 场上的活物：主角和敌人的 3D 身体。只读内核的状态——位置按 tick 记两份、渲染时插值；动作（走、举枪、后坐、受击闪、死了溶掉）在这里现算。
// 人形（主角、警卫、狙击手、典狱长）= 蒙皮身体 + 手里的枪；无人机是悬浮的机体；哨戒炮是底座 + 转动的炮塔。
// 你看不见的敌人（墙后、视野外）淡掉不画——内核的 enemy.visible 说了算。
import type { Instance, Mesh, Renderer, WorldBar } from '@dream/engine';
import type { Vec3 } from '@dream/format';
import { Geo, box, buildMesh, cyl } from '@dream/procgen';
import type { Enemy, EnemyKind, Raid } from '@haul/kernel';
import { Humanoid, HumanoidKit } from './humanoid';
import { ENEMY_LOOK, PLAYER_LOOK } from './look';

/** 绕 Y 轴转 yaw（模型的 +Z 转到逻辑方向 angle）、等比缩放、平移 */
export function placeMatrix(out: Float32Array, x: number, y: number, z: number, angle: number, s = 1): Float32Array {
  const th = Math.PI / 2 - angle;
  const c = Math.cos(th) * s;
  const sn = Math.sin(th) * s;
  out[0] = c;
  out[1] = 0;
  out[2] = -sn;
  out[3] = 0;
  out[4] = 0;
  out[5] = s;
  out[6] = 0;
  out[7] = 0;
  out[8] = sn;
  out[9] = 0;
  out[10] = c;
  out[11] = 0;
  out[12] = x;
  out[13] = y;
  out[14] = z;
  out[15] = 1;
  return out;
}

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
function lerpAngle(a: number, b: number, t: number): number {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

interface EnemyView {
  id: number;
  kind: EnemyKind;
  human: Humanoid | null;
  /** 无人机 / 炮塔的机体 */
  parts: Instance[];
  bar: WorldBar;
  px: number;
  py: number;
  pa: number;
  x: number;
  y: number;
  a: number;
  hp: number;
  lag: number;
  fade: number;
  flash: number;
  dying: number;
  alive: boolean;
  scale: number;
  phase: number;
}

export class Actors {
  private readonly kit: HumanoidKit;
  private readonly player: Humanoid;
  private readonly views = new Map<number, EnemyView>();
  private readonly droneMesh: Mesh;
  private readonly droneRing: Mesh;
  private readonly turretBase: Mesh;
  private readonly turretHead: Mesh;
  private readonly m = new Float32Array(16);
  private ppx = 0;
  private ppy = 0;
  private pa = 0;
  private px = 0;
  private py = 0;
  private paim = 0;
  /** 主角画在哪（插值后；镜头、灯跟它） */
  readonly playerPos: Vec3 = [0, 0, 0];

  constructor(private readonly r: Renderer) {
    this.kit = new HumanoidKit(r);
    this.player = this.kit.spawn(PLAYER_LOOK.body, PLAYER_LOOK.accent, 'pistol', 1);
    const toon = r.createMaterial({ name: 'machine', baseColor: [1, 1, 1, 1], outline: true });
    const drone = new Geo();
    drone.add(cyl({ r0: 0.3, r1: 0.42, h: 0.2, sides: 8, col: [0.75, 0.78, 0.82], capCol: [0.9, 0.92, 0.95] }));
    drone.add(cyl({ r0: 0.42, r1: 0.2, h: 0.18, sides: 8, col: [0.6, 0.63, 0.68], capCol: [0.3, 0.32, 0.36] }).translate(0, 0.2, 0));
    drone.add(box([0.16, 0.12, 0.5], { col: [0.25, 0.27, 0.3], base: true }).translate(0, 0.02, 0.3));
    this.droneMesh = r.createMesh(buildMesh(drone, 'drone', { ao: false }), [toon]);
    const ring = new Geo();
    for (let k = 0; k < 4; k++) {
      const a = (k * Math.PI) / 2 + Math.PI / 4;
      ring.add(cyl({ r0: 0.2, r1: 0.2, h: 0.04, sides: 8, col: [0.2, 0.22, 0.25], capCol: [0.5, 0.55, 0.6] }).translate(Math.cos(a) * 0.5, 0.22, Math.sin(a) * 0.5));
      ring.add(box([0.06, 0.05, 0.5], { col: [0.3, 0.32, 0.36] }).rotY(-a + Math.PI / 2).translate(Math.cos(a) * 0.27, 0.2, Math.sin(a) * 0.27));
    }
    this.droneRing = r.createMesh(buildMesh(ring, 'drone-rotors', { ao: false }), [toon]);
    const tb = new Geo();
    tb.add(cyl({ r0: 0.62, r1: 0.5, h: 0.5, sides: 8, col: [0.5, 0.52, 0.56], capCol: [0.62, 0.64, 0.68] }));
    tb.add(cyl({ r0: 0.22, r1: 0.22, h: 0.45, sides: 8, col: [0.35, 0.37, 0.4] }).translate(0, 0.5, 0));
    this.turretBase = r.createMesh(buildMesh(tb, 'turret-base', { ao: false }), [toon]);
    const th = new Geo();
    th.add(box([0.7, 0.42, 0.8], { col: [0.8, 0.82, 0.86], colTop: [0.95, 0.96, 0.98], bevel: 0.06, base: true }).translate(0, 0.92, 0));
    th.add(box([0.12, 0.12, 0.9], { col: [0.25, 0.26, 0.3], base: true }).translate(0.16, 1.05, 0.7));
    th.add(box([0.12, 0.12, 0.9], { col: [0.25, 0.26, 0.3], base: true }).translate(-0.16, 1.05, 0.7));
    this.turretHead = r.createMesh(buildMesh(th, 'turret-head', { ao: false }), [toon]);
  }

  /** 一局开始：清掉上一局的敌人，主角归位 */
  begin(raid: Raid): void {
    for (const v of this.views.values()) this.dispose(v);
    this.views.clear();
    const p = raid.player;
    this.ppx = this.px = p.x;
    this.ppy = this.py = p.y;
    this.pa = this.paim = p.aim;
    this.player.reset();
    this.afterTick(raid);
  }

  private dispose(v: EnemyView): void {
    v.human?.remove();
    for (const p of v.parts) p.remove();
    v.bar.remove();
  }

  private add(e: Enemy): EnemyView {
    const look = ENEMY_LOOK[e.kind];
    let human: Humanoid | null = null;
    const parts: Instance[] = [];
    if (e.kind === 'drone') {
      parts.push(this.r.addStatic(this.droneMesh, { tint: look.body, castShadow: true, outline: 'hull', outlineColor: [0.02, 0.03, 0.05] }));
      parts.push(this.r.addStatic(this.droneRing, { tint: look.accent, castShadow: false, outline: 'hull' }));
    } else if (e.kind === 'turret') {
      parts.push(this.r.addStatic(this.turretBase, { tint: [0.7, 0.7, 0.75], castShadow: true }));
      parts.push(this.r.addStatic(this.turretHead, { tint: look.body, castShadow: true, outline: 'hull' }));
    } else human = this.kit.spawn(look.body, look.accent, e.kind === 'warden' ? 'shotgun' : 'rifle', look.scale);
    const bar = this.r.bars.add({ width: e.spec.boss ? 0.11 : 0.05, height: e.spec.boss ? 0.009 : 0.006, color: [0.95, 0.28, 0.24], elite: e.spec.boss === true });
    bar.visible = false;
    const v: EnemyView = { id: e.id, kind: e.kind, human, parts, bar, px: e.x, py: e.y, pa: e.angle, x: e.x, y: e.y, a: e.angle, hp: 1, lag: 1, fade: 0, flash: 0, dying: 0, alive: true, scale: look.scale, phase: (e.id * 0.37) % 1 };
    this.views.set(e.id, v);
    return v;
  }

  /** 内核走完一个 tick：记下新位置 */
  afterTick(raid: Raid): void {
    const p = raid.player;
    this.ppx = this.px;
    this.ppy = this.py;
    this.pa = this.paim;
    this.px = p.x;
    this.py = p.y;
    this.paim = p.aim;
    for (const v of this.views.values()) v.alive = false;
    for (const e of raid.enemies) {
      const v = this.views.get(e.id) ?? this.add(e);
      v.alive = e.hp > 0;
      v.px = v.x;
      v.py = v.y;
      v.pa = v.a;
      v.x = e.x;
      v.y = e.y;
      v.a = e.angle;
      v.hp = Math.max(0, e.hp / e.maxHp);
      if (e.hitFlash > 0.1) v.flash = 1;
    }
    for (const v of this.views.values()) if (!v.alive && v.dying === 0) v.dying = 0.0001;
  }

  /** 主角开了一枪（后坐） */
  playerShot(): void {
    this.player.kick();
  }

  enemyShot(id: number): void {
    this.views.get(id)?.human?.kick();
  }

  /** 摆好这一帧的全部实例。alpha：两个 tick 之间的插值系数；dt：画面时间走了多少 */
  render(raid: Raid, alpha: number, dt: number, time: number): void {
    const p = raid.player;
    const x = lerp(this.ppx, this.px, alpha);
    const y = lerp(this.ppy, this.py, alpha);
    const a = lerpAngle(this.pa, this.paim, alpha);
    this.playerPos[0] = x;
    this.playerPos[1] = 0;
    this.playerPos[2] = y;
    const frozen = p.frozen > 0;
    this.player.update(dt, { x, y, angle: a, speed: frozen ? 0 : p.speed, frozen, reloading: p.reloading > 0, dead: raid.over !== null && !raid.over.extracted, scale: 1 });
    this.player.setTint(frozen ? [0.55, 0.85, 1.3] : PLAYER_LOOK.body);
    this.player.flash = p.hurtFlash > 0.25 ? -1 : p.invuln > 0 ? 0.5 : 0;

    const byId = new Map<number, Enemy>();
    for (const e of raid.enemies) byId.set(e.id, e);
    for (const v of this.views.values()) {
      const e = byId.get(v.id);
      if (v.dying > 0) {
        v.dying += dt;
        const k = Math.min(1, v.dying / 0.55);
        v.human?.setDissolve(k);
        for (const part of v.parts) part.dissolve = k;
        v.bar.visible = false;
        if (k >= 1) {
          this.dispose(v);
          this.views.delete(v.id);
        }
        continue;
      }
      if (e === undefined) continue;
      const ex = lerp(v.px, v.x, alpha);
      const ey = lerp(v.py, v.y, alpha);
      const ea = lerpAngle(v.pa, v.a, alpha);
      // 看不见的淡掉（很快：0.15 秒）
      v.fade = Math.max(0, Math.min(1, v.fade + (e.visible ? dt : -dt) / 0.15));
      v.flash = Math.max(0, v.flash - dt * 7);
      v.lag = Math.max(v.hp, v.lag - dt * 0.5);
      const shown = v.fade > 0.01;
      if (v.human !== null) {
        v.human.visible = shown;
        v.human.fade = v.fade;
        v.human.flash = v.flash;
        if (shown) v.human.update(dt, { x: ex, y: ey, angle: ea, speed: e.moving ? e.spec.speed * (e.state === 'idle' ? 0.35 : 1) : 0, frozen: e.stun > 0, reloading: false, dead: false, scale: v.scale, windup: e.state === 'windup' });
      } else if (v.kind === 'drone') {
        const bob = 1.25 + Math.sin(time * 3 + v.phase * 6) * 0.08;
        const body = v.parts[0]!;
        const rot = v.parts[1]!;
        body.visible = rot.visible = shown;
        body.fade = rot.fade = v.fade;
        body.flash = v.flash;
        body.setMatrix(placeMatrix(this.m, ex, bob, ey, ea));
        rot.setMatrix(placeMatrix(this.m, ex, bob, ey, time * 14 + v.phase));
      } else {
        const base = v.parts[0]!;
        const head = v.parts[1]!;
        base.visible = head.visible = shown;
        base.fade = head.fade = v.fade;
        head.flash = v.flash;
        base.setMatrix(placeMatrix(this.m, ex, 0, ey, 0));
        head.setMatrix(placeMatrix(this.m, ex, 0, ey, ea));
      }
      v.bar.visible = shown && v.hp < 0.999;
      v.bar.opacity = v.fade;
      if (v.bar.visible) {
        v.bar.setAnchor(ex, v.kind === 'drone' ? 2.0 : 2.05 * v.scale, ey);
        v.bar.set(v.hp, v.lag, 0);
      }
    }
  }

  /** 敌人的眼睛高度（预警线、枪口火光从这里出） */
  muzzleHeight(kind: EnemyKind | null): number {
    return kind === 'drone' ? 1.25 : kind === 'turret' ? 1.1 : kind === 'warden' ? 1.6 : 1.3;
  }
}
