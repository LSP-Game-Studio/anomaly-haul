// 人形的身体：标准骨架（@dream/anim）+ 程序化的人台网格（@dream/procgen 的 mannequin）+ 持枪的动作（@dream/anim/moves/firearm）。
// 下半身跟着移动速度在"举枪站定"和"举枪跑"之间混，开枪叠一个后坐的脉冲，换弹、冻住、倒地各有片段；枪挂在右手的挂点上。
// 同一副骨架、同一个网格、同一套片段给所有人形用（各自一个播放器和一份关节矩阵）；高矮胖瘦和颜色靠实例的缩放和染色。
import { ClipPlayer, buildHumanoid, defaultProportions, socketMatrix } from '@dream/anim';
import type { HumanoidRig } from '@dream/anim';
import { RUN_METRES_PER_CYCLE } from '@dream/anim/moves/locomotion';
import { death } from '@dream/anim/moves/misc';
import { FIREARM_RUN_SECONDS, firearmAim, firearmFire, firearmReload, firearmRun } from '@dream/anim/moves/firearm';
import type { FirearmKind } from '@dream/anim/moves/firearm';
import type { Instance, Mesh, Renderer, SkinnedInstance } from '@dream/engine';
import type { ClipData, Vec3 } from '@dream/format';
import { Geo, box, buildMannequin, buildMesh, cyl } from '@dream/procgen';
import { placeMatrix } from './actors';

export type WeaponKind = 'pistol' | 'rifle' | 'shotgun';

/** 一套持枪的片段（这个游戏的登记表：引擎只给写片段的函数） */
export interface FirearmClips {
  aim: ClipData;
  run: ClipData;
  fire: ClipData;
  reload: ClipData;
  down: ClipData;
  /** 跑的片段按 1 倍速播放时对应的移动速度（米/秒） */
  runSpeed: number;
}

function firearmClips(rig: HumanoidRig, kind: FirearmKind, down: ClipData): FirearmClips {
  return {
    aim: firearmAim(rig, kind).build(),
    run: firearmRun(rig, kind).build(),
    fire: firearmFire(rig, kind).build(),
    reload: firearmReload(rig, kind).build(),
    down,
    runSpeed: RUN_METRES_PER_CYCLE / FIREARM_RUN_SECONDS,
  };
}

export interface HumanoidState {
  x: number;
  y: number;
  /** 朝向（逻辑平面上的弧度） */
  angle: number;
  /** 这会儿走得多快（米/秒） */
  speed: number;
  frozen: boolean;
  reloading: boolean;
  dead: boolean;
  scale: number;
  /** 正在预警（要出手了）：身子压低一点 */
  windup?: boolean;
}

/** 4×4 列主序相乘：out = a × b */
function mul4(out: Float32Array, a: Float32Array, b: Float32Array): Float32Array {
  for (let c = 0; c < 4; c++) {
    const b0 = b[c * 4]!;
    const b1 = b[c * 4 + 1]!;
    const b2 = b[c * 4 + 2]!;
    const b3 = b[c * 4 + 3]!;
    for (let r = 0; r < 4; r++) out[c * 4 + r] = a[r]! * b0 + a[4 + r]! * b1 + a[8 + r]! * b2 + a[12 + r]! * b3;
  }
  return out;
}

/** 共用的资源：骨架、网格、片段、三种枪的网格 */
export class HumanoidKit {
  readonly rig: HumanoidRig;
  readonly mesh: Mesh;
  readonly clips: Record<'pistol' | 'long', FirearmClips>;
  readonly weapons: Record<WeaponKind, Mesh>;

  constructor(readonly r: Renderer) {
    this.rig = buildHumanoid(defaultProportions(1.75), { name: 'operative' });
    const body = r.createMaterial({ name: 'operative', baseColor: [1, 1, 1, 1], outline: true });
    this.mesh = r.createMesh(buildMannequin(this.rig.skeleton, { name: 'operative' }), [body]);
    const down = death(this.rig).build();
    this.clips = { pistol: firearmClips(this.rig, 'pistol', down), long: firearmClips(this.rig, 'long', down) };
    const gun = r.createMaterial({ name: 'gun', baseColor: [1, 1, 1, 1], outline: true });
    // 枪的模型：握把心在原点，枪管朝 +X（挂点的指节方向），顶面朝 +Y（见 @dream/anim/moves/firearm 开头）
    const dark: [number, number, number] = [0.07, 0.075, 0.09];
    const steel: [number, number, number] = [0.22, 0.23, 0.27];
    const pistol = new Geo();
    pistol.add(box([0.3, 0.075, 0.055], { col: steel }).translate(0.1, 0.085, 0));
    pistol.add(box([0.07, 0.15, 0.05], { col: dark }).translate(0, 0, 0));
    const rifle = new Geo();
    rifle.add(box([0.62, 0.1, 0.07], { col: steel }).translate(0.2, 0.09, 0));
    rifle.add(box([0.36, 0.045, 0.045], { col: dark }).translate(0.68, 0.1, 0));
    rifle.add(box([0.3, 0.11, 0.06], { col: dark }).translate(-0.24, 0.06, 0));
    rifle.add(box([0.07, 0.2, 0.05], { col: dark }).translate(0.16, -0.04, 0));
    rifle.add(box([0.07, 0.15, 0.05], { col: dark }).translate(0, 0, 0));
    const shotgun = new Geo();
    shotgun.add(box([0.7, 0.12, 0.09], { col: steel }).translate(0.24, 0.09, 0));
    shotgun.add(cyl({ r0: 0.05, r1: 0.055, h: 0.36, sides: 8, col: dark }).rotZ(-Math.PI / 2).translate(0.56, 0.1, 0));
    shotgun.add(box([0.3, 0.13, 0.07], { col: [0.3, 0.12, 0.1] }).translate(-0.24, 0.06, 0));
    shotgun.add(box([0.07, 0.15, 0.05], { col: dark }).translate(0, 0, 0));
    this.weapons = {
      pistol: r.createMesh(buildMesh(pistol, 'pistol', { ao: false }), [gun]),
      rifle: r.createMesh(buildMesh(rifle, 'rifle', { ao: false }), [gun]),
      shotgun: r.createMesh(buildMesh(shotgun, 'shotgun', { ao: false }), [gun]),
    };
  }

  spawn(body: Vec3, accent: Vec3, weapon: WeaponKind, scale: number): Humanoid {
    return new Humanoid(this, body, accent, weapon, scale);
  }
}

type Mode = 'aim' | 'run' | 'reload' | 'dead';

export class Humanoid {
  private readonly inst: SkinnedInstance;
  private readonly gun: Instance;
  private readonly player: ClipPlayer;
  private readonly clips: FirearmClips;
  private mode: Mode = 'aim';
  private readonly m = new Float32Array(16);
  private readonly sock = new Float32Array(16);
  private readonly gm = new Float32Array(16);
  private crouch = 0;

  constructor(
    private readonly kit: HumanoidKit,
    body: Vec3,
    accent: Vec3,
    weapon: WeaponKind,
    private readonly baseScale: number,
  ) {
    const r = kit.r;
    this.clips = kit.clips[weapon === 'pistol' ? 'pistol' : 'long'];
    this.inst = r.addSkinned(kit.mesh, { jointCount: kit.rig.skeleton.joints.length, tint: body, castShadow: true, outlineColor: [accent[0] * 0.16, accent[1] * 0.16, accent[2] * 0.16], rim: true });
    this.gun = r.addStatic(kit.weapons[weapon], { outline: 'hull', castShadow: false, tint: [1, 1, 1] });
    this.player = new ClipPlayer(kit.rig);
    this.player.springsEnabled = false;
    this.player.play(this.clips.aim, { fade: 0 });
  }

  reset(): void {
    this.mode = 'aim';
    this.player.play(this.clips.aim, { fade: 0 });
    this.inst.dissolve = 0;
    this.gun.dissolve = 0;
  }

  setTint(c: Vec3): void {
    this.inst.setTint(c[0], c[1], c[2]);
  }

  set flash(v: number) {
    this.inst.flash = v;
  }

  set fade(v: number) {
    this.inst.fade = v;
    this.gun.fade = v;
  }

  set visible(v: boolean) {
    this.inst.visible = v;
    this.gun.visible = v;
  }

  setDissolve(k: number): void {
    this.inst.dissolve = k;
    this.gun.dissolve = k;
  }

  /** 开了一枪：后坐 */
  kick(): void {
    this.player.pulse(this.clips.fire, { weight: 1 });
  }

  remove(): void {
    this.inst.remove();
    this.gun.remove();
  }

  update(dt: number, s: HumanoidState): void {
    const want: Mode = s.dead ? 'dead' : s.reloading ? 'reload' : s.speed > 0.8 ? 'run' : 'aim';
    if (want !== this.mode) {
      this.mode = want;
      const clip = want === 'dead' ? this.clips.down : want === 'reload' ? this.clips.reload : want === 'run' ? this.clips.run : this.clips.aim;
      this.player.play(clip, { fade: want === 'dead' ? 0.12 : 0.14 });
    }
    // 跑：按速度配播放速率，脚不滑
    this.player.speed = this.mode === 'run' ? Math.max(0.5, s.speed / (this.clips.runSpeed * s.scale)) : 1;
    this.player.update(s.frozen ? 0 : dt);
    this.crouch += ((s.windup ? 1 : 0) - this.crouch) * Math.min(1, dt * 14);
    const sc = this.baseScale * (1 - this.crouch * 0.04);
    placeMatrix(this.m, s.x, 0, s.y, s.angle, sc);
    this.inst.setMatrix(this.m);
    this.inst.setPalette(this.player.palette);
    // 枪：右手的挂点（模型空间）× 身体的世界矩阵
    socketMatrix(this.kit.rig.skeleton, this.player.world, 'weapon_r', this.sock);
    this.gun.setMatrix(mul4(this.gm, this.m, this.sock));
  }
}
