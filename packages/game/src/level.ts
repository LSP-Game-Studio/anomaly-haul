// 设施的 3D 场景：从内核的格子图现搭——地面（分区棋盘格）、墙（按行合并成长盒）、收容舱、补给箱、电闸、撤离点的光柱和地面标记、各房间的灯。
// 逻辑坐标 (x, y) = 世界 (x, 0, y)。收容舱开了之后灭灯、收起光柱（syncRaid 每帧对一遍）。
import type { GroundMark, Instance, Material, Mesh, PointLight, Renderer } from '@dream/engine';
import type { Vec3 } from '@dream/format';
import { Geo, box, buildMesh, cyl } from '@dream/procgen';
import type { Col } from '@dream/procgen';
import { ANOMALIES, CELL, cellSolid, exfilList, exfilOpen, zoneAt } from '@haul/kernel';
import type { ExfilId, FacilityMap, Raid } from '@haul/kernel';
import { EXFIL_LOOK, TIER_LOOK, ZONE_LOOK } from './look';

export const WALL_H = 1.7;

const m4 = (x: number, y: number, z: number, s = 1): Float32Array => new Float32Array([s, 0, 0, 0, 0, s, 0, 0, 0, 0, s, 0, x, y, z, 1]);
const mul = (c: Vec3, k: number): Col => [c[0] * k, c[1] * k, c[2] * k];

interface PodView {
  core: Instance;
  light: PointLight;
  ring: GroundMark;
  opened: boolean;
}

export class Level {
  private readonly statics: Instance[] = [];
  private readonly pods: PodView[] = [];
  private readonly crates: { inst: Instance; opened: boolean }[] = [];
  private readonly exfils = new Map<ExfilId, { mark: GroundMark; beam: Instance; light: PointLight; open: boolean }>();
  private readonly lights: PointLight[] = [];
  private switchGlow: Instance | null = null;
  private switchLight: PointLight | null = null;
  private readonly toon: Material;
  private readonly glow: Material;
  private readonly podCoreMesh: Mesh;
  private readonly beamMesh: Mesh;

  constructor(
    private readonly r: Renderer,
    private readonly map: FacilityMap,
  ) {
    this.toon = r.createMaterial({ name: 'facility', baseColor: [1, 1, 1, 1], outline: false });
    this.glow = r.createMaterial({ name: 'glow', baseColor: [1, 1, 1, 1], unlit: true, outline: false, castShadow: false, doubleSided: true });
    this.podCoreMesh = r.createMesh(buildMesh(cyl({ r0: 0.34, r1: 0.34, h: 1.25, sides: 10, col: [1, 1, 1], smooth: true }).translate(0, 0.5, 0), 'pod-core', { ao: false }), [this.glow]);
    this.beamMesh = r.createMesh(buildMesh(cyl({ r0: 0.12, r1: 0.04, h: 9, sides: 6, col: [1, 1, 1], capBottom: false, capTop: false }), 'exfil-beam', { ao: false }), [this.glow]);
    this.buildShell();
    this.buildProps();
    this.buildLights();
  }

  /** 地面和墙 */
  private buildShell(): void {
    const map = this.map;
    // 门洞：小块的走廊（不到 5 格）
    const doors = new Set<number>();
    for (const h of map.halls) {
      if ((h.x1 - h.x0 + 1) * (h.y1 - h.y0 + 1) > 4) continue;
      for (let j = h.y0; j <= h.y1; j++) for (let i = h.x0; i <= h.x1; i++) doors.add(j * map.w + i);
    }
    const floor = new Geo();
    for (let j = 0; j < map.h; j++) {
      for (let i = 0; i < map.w; i++) {
        if (cellSolid(map, i, j)) continue;
        const z = ZONE_LOOK[zoneAt(map, (i + 0.5) * CELL, (j + 0.5) * CELL)];
        const door = doors.has(j * map.w + i);
        const base = ((i + j) & 1) === 0 ? z.floorA : z.floorB;
        const col = door ? mul(base, 1.55) : base;
        const x0 = i * CELL;
        const x1 = x0 + CELL;
        const z0 = j * CELL;
        const z1 = z0 + CELL;
        floor.quad([x0, 0, z1], [x1, 0, z1], [x1, 0, z0], [x0, 0, z0], col as Col);
      }
    }
    const floorMesh = this.r.createMesh(buildMesh(floor, 'floor', { ao: false }), [this.toon]);
    this.statics.push(this.r.addStatic(floorMesh, { castShadow: false, terrain: true }));

    // 墙：只搭挨着地面的那一圈（更里面的实心看不见），一行里连着的并成一个长盒
    const nearFloor = (i: number, j: number): boolean => {
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) if (!cellSolid(map, i + di, j + dj)) return true;
      return false;
    };
    const walls = new Geo();
    for (let j = 0; j < map.h; j++) {
      let i = 0;
      while (i < map.w) {
        if (!cellSolid(map, i, j) || !nearFloor(i, j)) {
          i++;
          continue;
        }
        const zone = zoneAt(map, (i + 0.5) * CELL, (j + 0.5) * CELL);
        let k = i;
        while (k + 1 < map.w && cellSolid(map, k + 1, j) && nearFloor(k + 1, j) && zoneAt(map, (k + 1.5) * CELL, (j + 0.5) * CELL) === zone) k++;
        const z = ZONE_LOOK[zone];
        const len = (k - i + 1) * CELL;
        // 孤零零的一格（屋里的柱子、台面）矮一点、颜色亮一点：一眼看得出是掩体
        const pillar = k === i && !cellSolid(map, i - 1, j) && !cellSolid(map, i + 1, j) && !cellSolid(map, i, j - 1) && !cellSolid(map, i, j + 1);
        const hgt = pillar ? WALL_H * 0.78 : WALL_H;
        walls.add(box([len - (pillar ? 0.2 : 0), hgt, CELL - (pillar ? 0.2 : 0)], { col: (pillar ? mul(z.wall, 1.12) : z.wall) as Col, colTop: (pillar ? mul(z.wallTop, 1.1) : z.wallTop) as Col, base: true, bevel: 0.06, noBottom: true }).translate(i * CELL + len / 2, 0, (j + 0.5) * CELL));
        i = k + 1;
      }
    }
    const wallMesh = this.r.createMesh(buildMesh(walls, 'walls', { ao: false }), [this.toon]);
    this.statics.push(this.r.addStatic(wallMesh, { castShadow: true, outline: 'edge' }));
  }

  /** 收容舱、补给箱、电闸、撤离点 */
  private buildProps(): void {
    const r = this.r;
    const base = new Geo();
    base.add(cyl({ r0: 0.72, r1: 0.6, h: 0.5, sides: 10, col: [0.16, 0.18, 0.21], capCol: [0.22, 0.25, 0.29] }));
    base.add(cyl({ r0: 0.5, r1: 0.62, h: 0.16, sides: 10, col: [0.2, 0.22, 0.26], capCol: [0.3, 0.33, 0.38] }).translate(0, 1.75, 0));
    for (const a of [0, 1, 2, 3]) {
      const ang = (a * Math.PI) / 2 + Math.PI / 4;
      base.add(box([0.07, 1.25, 0.07], { col: [0.24, 0.27, 0.31], base: true }).translate(Math.cos(ang) * 0.5, 0.5, Math.sin(ang) * 0.5));
    }
    const podBase = r.createMesh(buildMesh(base, 'pod-base', { ao: false }), [this.toon]);
    for (const slot of this.map.pods) {
      this.statics.push(r.addStatic(podBase, { matrix: m4(slot.x, 0, slot.y), castShadow: true }));
      const core = r.addStatic(this.podCoreMesh, { matrix: m4(slot.x, 0, slot.y), castShadow: false });
      const light = r.lights.add({ position: [slot.x, 1.4, slot.y], color: [1, 1, 1], intensity: 0, radius: 7 });
      // 舱脚下的一圈警戒线（档的颜色）：远远就认得出这里有东西
      const ring = r.marks.add({ kind: 'ring', x: slot.x, y: slot.y, inner: 1.25, outer: 1.5 }, { color: [1, 1, 1], pattern: 'zone', opacity: 0, interior: 0.6, fadeIn: 0 });
      this.pods.push({ core, light, ring, opened: false });
      if (slot.tier === 'altar') {
        // 祭坛：垫高的八角台
        const dais = new Geo();
        dais.add(cyl({ r0: 2.3, r1: 2.1, h: 0.1, sides: 8, col: [0.3, 0.14, 0.16], capCol: [0.42, 0.18, 0.22] }));
        dais.add(cyl({ r0: 1.5, r1: 1.4, h: 0.08, sides: 8, col: [0.5, 0.2, 0.26], capCol: [0.6, 0.24, 0.32] }).translate(0, 0.1, 0));
        this.statics.push(r.addStatic(r.createMesh(buildMesh(dais, 'altar-dais', { ao: false }), [this.toon]), { matrix: m4(slot.x, 0, slot.y), castShadow: false, terrain: true }));
      }
    }
    const crateGeo = new Geo();
    crateGeo.add(box([0.95, 0.7, 0.7], { col: [0.2, 0.32, 0.26], colTop: [0.28, 0.44, 0.36], base: true, bevel: 0.05 }));
    crateGeo.add(box([0.99, 0.1, 0.74], { col: [0.5, 0.8, 0.62], base: true }).translate(0, 0.32, 0));
    const crateMesh = r.createMesh(buildMesh(crateGeo, 'crate', { ao: false }), [this.toon]);
    for (const c of this.map.crates) this.crates.push({ inst: r.addStatic(crateMesh, { matrix: m4(c.x, 0, c.y), castShadow: true }), opened: false });

    // 电闸：墙边的一面配电柜，上面一盏红灯
    const sw = this.map.powerSwitch;
    const cabinet = new Geo();
    cabinet.add(box([1.1, 1.7, 0.5], { col: [0.2, 0.2, 0.26], colTop: [0.3, 0.3, 0.38], base: true, bevel: 0.04 }));
    this.statics.push(r.addStatic(r.createMesh(buildMesh(cabinet, 'switch', { ao: false }), [this.toon]), { matrix: m4(sw.x, 0, sw.y), castShadow: true }));
    const lever = r.createMesh(buildMesh(box([0.5, 0.22, 0.56], { col: [1, 1, 1], base: true }).translate(0, 1.05, 0), 'switch-glow', { ao: false }), [this.glow]);
    this.switchGlow = r.addStatic(lever, { matrix: m4(sw.x, 0, sw.y), castShadow: false, tint: [2.4, 0.3, 0.25] });
    this.switchLight = r.lights.add({ position: [sw.x, 1.6, sw.y], color: [1, 0.2, 0.15], intensity: 1.6, radius: 6 });

    for (const ex of this.map.exfils) {
      const c = EXFIL_LOOK[ex.id];
      const mark = r.marks.add({ kind: 'circle', x: ex.x, y: ex.y, radius: ex.radius }, { color: c, pattern: 'zone', opacity: 0, interior: 0.18, fadeIn: 0 });
      const beam = r.addStatic(this.beamMesh, { matrix: m4(ex.x, 0, ex.y), castShadow: false, tint: mul(c, 1.6) as Vec3 });
      const light = r.lights.add({ position: [ex.x, 1.5, ex.y], color: c, intensity: 0, radius: ex.radius + 5 });
      beam.visible = false;
      this.exfils.set(ex.id, { mark, beam, light, open: false });
    }
  }

  /** 每个房间一盏顶灯（分区的色温）；走廊隔一段一盏暗的。同屏最多亮 16 盏，引擎自己挑离镜头近的 */
  private buildLights(): void {
    const r = this.r;
    for (const room of this.map.rooms) {
      const x = ((room.x0 + room.x1 + 1) / 2) * CELL;
      const y = ((room.y0 + room.y1 + 1) / 2) * CELL;
      const span = Math.max(room.x1 - room.x0 + 1, room.y1 - room.y0 + 1) * CELL;
      this.lights.push(r.lights.add({ position: [x, 4.2, y], color: ZONE_LOOK[room.zone].light, intensity: 0.5, radius: span * 0.75 + 4 }));
    }
  }

  /** 一局开始：按这一局抽到的奇物点亮收容舱；撤离点按有没有钥匙卡显示 */
  begin(raid: Raid): void {
    raid.pods.forEach((pod, i) => {
      const v = this.pods[i]!;
      const g = TIER_LOOK[ANOMALIES[pod.anomaly].tier].glow;
      v.opened = false;
      v.core.visible = true;
      v.core.setTint(g[0] * 1.9, g[1] * 1.9, g[2] * 1.9);
      v.light.color = g;
      v.light.intensity = 1.5;
      v.ring.setColor(g[0] * 1.4, g[1] * 1.4, g[2] * 1.4);
      v.ring.opacity = 0.55;
    });
    for (const c of this.crates) {
      c.opened = false;
      c.inst.setTint(1, 1, 1);
    }
    const listed = new Set(exfilList(raid).map((e) => e.id));
    for (const [id, v] of this.exfils) {
      const on = listed.has(id);
      v.beam.visible = on;
      v.mark.opacity = on ? 0.5 : 0;
      v.light.intensity = 0;
      v.open = false;
    }
    this.switchGlow?.setTint(2.4, 0.3, 0.25);
    if (this.switchLight) {
      this.switchLight.color = [1, 0.2, 0.15];
      this.switchLight.intensity = 1.6;
    }
    this.syncRaid(raid, 0);
  }

  /** 每帧：开了的舱灭灯、开了的箱变暗、拉了闸的电闸变绿、能用的撤离点亮起来 */
  syncRaid(raid: Raid, time: number): void {
    raid.pods.forEach((pod, i) => {
      const v = this.pods[i]!;
      if (pod.opened && !v.opened) {
        v.opened = true;
        v.core.visible = false;
        v.light.intensity = 0;
        v.ring.opacity = 0.12;
      } else if (!pod.opened) v.light.intensity = 1.3 + 0.35 * Math.sin(time * 2.4 + i);
    });
    raid.crates.forEach((c, i) => {
      const v = this.crates[i]!;
      if (c.opened && !v.opened) {
        v.opened = true;
        v.inst.setTint(0.35, 0.35, 0.35);
      }
    });
    if (raid.powerOn && this.switchLight && this.switchLight.intensity !== 0.9) {
      this.switchGlow?.setTint(0.3, 2.2, 0.6);
      this.switchLight.color = [0.2, 1, 0.4];
      this.switchLight.intensity = 0.9;
    }
    for (const ex of exfilList(raid)) {
      const v = this.exfils.get(ex.id)!;
      const open = exfilOpen(raid, ex.id);
      const c = EXFIL_LOOK[ex.id];
      const k = open ? 1.7 + 0.4 * Math.sin(time * 3) : 0.35;
      v.beam.setTint(c[0] * k, c[1] * k, c[2] * k);
      v.light.intensity = open ? 1.1 : 0.2;
      v.mark.opacity = open ? 0.6 : 0.25;
      v.open = open;
    }
    // 警报：全场的灯跟着红光一闪一闪
    const alarm = raid.alarm ? 0.5 + 0.5 * Math.sin(time * 6) : 0;
    for (let i = 0; i < this.lights.length; i++) {
      const base = ZONE_LOOK[this.map.rooms[i]!.zone].light;
      const l = this.lights[i]!;
      l.color = alarm > 0 ? [base[0] * (1 - alarm * 0.6) + alarm, base[1] * (1 - alarm * 0.8), base[2] * (1 - alarm * 0.8)] : base;
    }
  }
}
