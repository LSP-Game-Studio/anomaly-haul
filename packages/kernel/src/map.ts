// i18n: dev
// 设施的地图：一张格子图（每格 CELL 米，实心 = 墙）。碰撞、视线、子弹、寻路都在格子上算。
// 逻辑坐标 (x, y)：x 向右，y 向下，单位米；画面里是世界的 (x, 0, y)。
import type { AnomalyTier } from './anomalies';
import type { EnemyKind } from './defs';

export const CELL = 2.5;

export type Zone = 'green' | 'amber' | 'power' | 'crimson';

export interface PodSlot {
  x: number;
  y: number;
  /** 这个收容舱放哪一档的奇物；altar = 金库祭坛（永远是终极灾级） */
  tier: AnomalyTier | 'altar';
  zone: Zone;
}

export type ExfilId = 'heli' | 'elevator' | 'zipline' | 'freight';

export interface ExfilSpec {
  id: ExfilId;
  x: number;
  y: number;
  radius: number;
  /** 撤离要多久（秒） */
  time: number;
  /** zone = 待在圈里就行（可以走动）；hold = 站定按住交互，动了就断 */
  mode: 'zone' | 'hold';
}

export interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  zone: Zone;
  name: string;
}

export interface FacilityMap {
  w: number;
  h: number;
  /** 1 = 墙 */
  solid: Uint8Array;
  spawn: { x: number; y: number };
  pods: PodSlot[];
  crates: { x: number; y: number }[];
  enemies: { kind: EnemyKind; x: number; y: number; zone: Zone }[];
  exfils: ExfilSpec[];
  powerSwitch: { x: number; y: number };
  /** 增援从哪里进来 */
  reinforce: { x: number; y: number }[];
  /** 房间（格子坐标，含边）：画面按它铺地、挂灯；zoneAt 也查它 */
  rooms: Rect[];
  /** 走廊和门洞（格子坐标，含边）：小地图画它 */
  halls: { x0: number; y0: number; x1: number; y1: number }[];
}

const cx = (c: number): number => (c + 0.5) * CELL;

export function isSolid(m: FacilityMap, x: number, y: number): boolean {
  const i = Math.floor(x / CELL);
  const j = Math.floor(y / CELL);
  if (i < 0 || j < 0 || i >= m.w || j >= m.h) return true;
  return m.solid[j * m.w + i] === 1;
}

export function cellSolid(m: FacilityMap, i: number, j: number): boolean {
  if (i < 0 || j < 0 || i >= m.w || j >= m.h) return true;
  return m.solid[j * m.w + i] === 1;
}

export function zoneAt(m: FacilityMap, x: number, y: number): Zone {
  const i = Math.floor(x / CELL);
  const j = Math.floor(y / CELL);
  for (const r of m.rooms) if (i >= r.x0 && i <= r.x1 && j >= r.y0 && j <= r.y1) return r.zone;
  // 走廊：按位置粗分
  if (i >= 43) return j <= 26 ? 'crimson' : 'power';
  if (i >= 21) return 'amber';
  return 'green';
}

/** 圆（角色）和墙的碰撞：把圆心推出墙。原地改 p */
export function resolveCircle(m: FacilityMap, p: { x: number; y: number }, r: number): void {
  for (let pass = 0; pass < 2; pass++) {
    const i0 = Math.floor((p.x - r) / CELL);
    const i1 = Math.floor((p.x + r) / CELL);
    const j0 = Math.floor((p.y - r) / CELL);
    const j1 = Math.floor((p.y + r) / CELL);
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        if (!cellSolid(m, i, j)) continue;
        const nx = Math.max(i * CELL, Math.min(p.x, (i + 1) * CELL));
        const ny = Math.max(j * CELL, Math.min(p.y, (j + 1) * CELL));
        let dx = p.x - nx;
        let dy = p.y - ny;
        const d2 = dx * dx + dy * dy;
        if (d2 >= r * r) continue;
        if (d2 > 1e-9) {
          const d = Math.sqrt(d2);
          dx /= d;
          dy /= d;
          p.x = nx + dx * r;
          p.y = ny + dy * r;
        } else {
          // 圆心在格子里：朝最近的边推出去
          const l = p.x - i * CELL;
          const rr = (i + 1) * CELL - p.x;
          const t = p.y - j * CELL;
          const b = (j + 1) * CELL - p.y;
          const mn = Math.min(l, rr, t, b);
          if (mn === l) p.x = i * CELL - r;
          else if (mn === rr) p.x = (i + 1) * CELL + r;
          else if (mn === t) p.y = j * CELL - r;
          else p.y = (j + 1) * CELL + r;
        }
      }
    }
  }
}

export interface RayHit {
  /** 走了多远碰到墙；没碰到 = maxDist */
  dist: number;
  hit: boolean;
  /** 墙面的法线（碰到时） */
  nx: number;
  ny: number;
}

const HIT: RayHit = { dist: 0, hit: false, nx: 0, ny: 0 };

/** 从 (x, y) 沿单位方向 (dx, dy) 走 maxDist：逐格走（DDA）。返回的对象是共用的，要留着就拷一份 */
export function raycast(m: FacilityMap, x: number, y: number, dx: number, dy: number, maxDist: number): RayHit {
  let i = Math.floor(x / CELL);
  let j = Math.floor(y / CELL);
  HIT.hit = false;
  HIT.dist = maxDist;
  HIT.nx = 0;
  HIT.ny = 0;
  if (cellSolid(m, i, j)) {
    HIT.hit = true;
    HIT.dist = 0;
    return HIT;
  }
  const stepI = dx > 0 ? 1 : -1;
  const stepJ = dy > 0 ? 1 : -1;
  const tDeltaX = dx !== 0 ? Math.abs(CELL / dx) : Infinity;
  const tDeltaY = dy !== 0 ? Math.abs(CELL / dy) : Infinity;
  let tMaxX = dx !== 0 ? ((dx > 0 ? (i + 1) * CELL - x : x - i * CELL) / Math.abs(dx)) : Infinity;
  let tMaxY = dy !== 0 ? ((dy > 0 ? (j + 1) * CELL - y : y - j * CELL) / Math.abs(dy)) : Infinity;
  for (let guard = 0; guard < 256; guard++) {
    if (tMaxX < tMaxY) {
      if (tMaxX > maxDist) return HIT;
      i += stepI;
      if (cellSolid(m, i, j)) {
        HIT.hit = true;
        HIT.dist = tMaxX;
        HIT.nx = -stepI;
        return HIT;
      }
      tMaxX += tDeltaX;
    } else {
      if (tMaxY > maxDist) return HIT;
      j += stepJ;
      if (cellSolid(m, i, j)) {
        HIT.hit = true;
        HIT.dist = tMaxY;
        HIT.ny = -stepJ;
        return HIT;
      }
      tMaxY += tDeltaY;
    }
  }
  return HIT;
}

/** 两点之间有没有墙挡着 */
export function lineOfSight(m: FacilityMap, x0: number, y0: number, x1: number, y1: number): boolean {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const d = Math.hypot(dx, dy);
  if (d < 1e-6) return true;
  return !raycast(m, x0, y0, dx / d, dy / d, d).hit;
}

// ───────────────────────── 寻路（格子上的 A*，八方向，不切墙角）─────────────────────────

export class PathFinder {
  private readonly g: Float32Array;
  private readonly from: Int32Array;
  private readonly stamp: Int32Array;
  private readonly closed: Int32Array;
  private readonly heap: number[] = [];
  private readonly f: Float32Array;
  private gen = 0;

  constructor(private readonly m: FacilityMap) {
    const n = m.w * m.h;
    this.g = new Float32Array(n);
    this.f = new Float32Array(n);
    this.from = new Int32Array(n);
    this.stamp = new Int32Array(n);
    this.closed = new Int32Array(n);
  }

  /** 从 (x0, y0) 到 (x1, y1) 的路：一串路点（米，格子中心；最后一个是终点本身）。走不到返回 null */
  find(x0: number, y0: number, x1: number, y1: number): { x: number; y: number }[] | null {
    const m = this.m;
    const w = m.w;
    const si = clampCell(Math.floor(x0 / CELL), w);
    const sj = clampCell(Math.floor(y0 / CELL), m.h);
    let ti = clampCell(Math.floor(x1 / CELL), w);
    let tj = clampCell(Math.floor(y1 / CELL), m.h);
    if (cellSolid(m, ti, tj)) {
      // 终点在墙里：找旁边最近的空格
      let best = -1;
      let bd = Infinity;
      for (let dj = -2; dj <= 2; dj++) {
        for (let di = -2; di <= 2; di++) {
          if (cellSolid(m, ti + di, tj + dj)) continue;
          const d = di * di + dj * dj;
          if (d < bd) {
            bd = d;
            best = (tj + dj) * w + ti + di;
          }
        }
      }
      if (best < 0) return null;
      ti = best % w;
      tj = Math.floor(best / w);
    }
    const start = sj * w + si;
    const goal = tj * w + ti;
    if (cellSolid(m, si, sj)) return null;
    const gen = ++this.gen;
    const heap = this.heap;
    heap.length = 0;
    this.g[start] = 0;
    this.f[start] = octile(si, sj, ti, tj);
    this.from[start] = -1;
    this.stamp[start] = gen;
    this.push(start);
    while (heap.length > 0) {
      const cur = this.pop();
      if (cur === goal) break;
      if (this.closed[cur] === gen) continue;
      this.closed[cur] = gen;
      const ci = cur % w;
      const cj = (cur - ci) / w;
      for (let d = 0; d < 8; d++) {
        const di = DI[d]!;
        const dj = DJ[d]!;
        const ni = ci + di;
        const nj = cj + dj;
        if (cellSolid(m, ni, nj)) continue;
        // 斜着走：两边都得是空的（不切墙角）
        if (di !== 0 && dj !== 0 && (cellSolid(m, ci + di, cj) || cellSolid(m, ci, cj + dj))) continue;
        const n = nj * w + ni;
        if (this.closed[n] === gen) continue;
        const ng = this.g[cur]! + (di !== 0 && dj !== 0 ? 1.4142 : 1);
        if (this.stamp[n] === gen && ng >= this.g[n]!) continue;
        this.stamp[n] = gen;
        this.g[n] = ng;
        this.f[n] = ng + octile(ni, nj, ti, tj);
        this.from[n] = cur;
        this.push(n);
      }
    }
    if (this.stamp[goal] !== gen) return null;
    const cells: number[] = [];
    for (let c = goal; c !== -1; c = this.from[c]!) cells.push(c);
    cells.reverse();
    const out: { x: number; y: number }[] = [];
    for (let k = 1; k < cells.length; k++) {
      const c = cells[k]!;
      const i = c % w;
      out.push({ x: cx(i), y: cx((c - i) / w) });
    }
    if (!isSolid(m, x1, y1)) {
      if (out.length > 0) out[out.length - 1] = { x: x1, y: y1 };
      else out.push({ x: x1, y: y1 });
    }
    return out;
  }

  private push(n: number): void {
    const h = this.heap;
    const f = this.f;
    let i = h.length;
    h.push(n);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (f[h[p]!]! <= f[n]!) break;
      h[i] = h[p]!;
      i = p;
    }
    h[i] = n;
  }

  private pop(): number {
    const h = this.heap;
    const f = this.f;
    const top = h[0]!;
    const last = h.pop()!;
    const n = h.length;
    if (n > 0) {
      let i = 0;
      for (;;) {
        let c = i * 2 + 1;
        if (c >= n) break;
        if (c + 1 < n && f[h[c + 1]!]! < f[h[c]!]!) c++;
        if (f[h[c]!]! >= f[last]!) break;
        h[i] = h[c]!;
        i = c;
      }
      h[i] = last;
    }
    return top;
  }
}

const DI = [1, -1, 0, 0, 1, 1, -1, -1];
const DJ = [0, 0, 1, -1, 1, -1, 1, -1];
const clampCell = (v: number, n: number): number => (v < 0 ? 0 : v >= n ? n - 1 : v);
function octile(i: number, j: number, ti: number, tj: number): number {
  const dx = Math.abs(i - ti);
  const dy = Math.abs(j - tj);
  return dx + dy - 0.5858 * Math.min(dx, dy);
}

// ───────────────────────── SECTOR-09 的那一张图 ─────────────────────────

/**
 * 设施的平面：西边是外围办公区（绿），中间是实验区（琥珀），东北是金库前厅和金库（猩红），东南是配电室。
 * 两条横走廊（北、南）、三条竖走廊把它们串起来。出生在西南角；直升机坪在南边，电梯在中庭，滑索在金库东北角。
 * 从出生点到金库祭坛，沿走廊走约 150 米。
 */
export function buildFacility(): FacilityMap {
  const w = 60;
  const h = 42;
  const solid = new Uint8Array(w * h).fill(1);
  const rooms: Rect[] = [];
  const halls: { x0: number; y0: number; x1: number; y1: number }[] = [];
  const dig = (x0: number, y0: number, x1: number, y1: number): void => {
    for (let j = y0; j <= y1; j++) for (let i = x0; i <= x1; i++) solid[j * w + i] = 0;
  };
  const carve = (x0: number, y0: number, x1: number, y1: number): void => {
    dig(x0, y0, x1, y1);
    halls.push({ x0, y0, x1, y1 });
  };
  const room = (name: string, zone: Zone, x0: number, y0: number, x1: number, y1: number): void => {
    dig(x0, y0, x1, y1);
    rooms.push({ name, zone, x0, y0, x1, y1 });
  };
  const block = (i: number, j: number): void => {
    solid[j * w + i] = 1;
  };

  // 走廊
  carve(10, 2, 11, 39); // 西竖
  carve(21, 2, 22, 39); // 中竖 1
  carve(41, 2, 42, 39); // 中竖 2
  carve(2, 12, 42, 13); // 北横（到中竖 2 为止：金库只能从前厅进）
  carve(2, 27, 57, 28); // 南横

  // 外围办公区（绿）
  room('出生点', 'green', 2, 31, 8, 39);
  carve(9, 35, 9, 36);
  room('直升机坪', 'green', 13, 30, 19, 39);
  carve(12, 34, 12, 35);
  carve(16, 29, 17, 29);
  room('档案室', 'green', 2, 2, 8, 10);
  carve(9, 6, 9, 7);
  carve(5, 11, 6, 11);
  room('北大厅', 'green', 13, 2, 19, 10);
  carve(12, 5, 12, 6);
  carve(16, 11, 17, 11);
  room('办公室甲', 'green', 2, 15, 8, 19);
  carve(9, 17, 9, 18);
  room('办公室乙', 'green', 2, 21, 8, 25);
  carve(9, 22, 9, 23);
  room('开放办公区', 'green', 13, 15, 19, 25);
  carve(12, 19, 12, 20);
  carve(16, 14, 17, 14);
  carve(16, 26, 17, 26);
  carve(20, 19, 20, 20);

  // 实验区（琥珀）
  room('甲号实验室', 'amber', 24, 2, 31, 10);
  carve(23, 5, 23, 6);
  carve(27, 11, 28, 11);
  room('乙号实验室', 'amber', 33, 2, 39, 10);
  carve(40, 5, 40, 6);
  carve(36, 11, 37, 11);
  room('中庭', 'amber', 24, 15, 39, 25);
  carve(31, 14, 32, 14);
  carve(31, 26, 32, 26);
  carve(23, 19, 23, 20);
  carve(40, 19, 40, 20);
  room('丙号实验室', 'amber', 24, 30, 31, 39);
  carve(27, 29, 28, 29);
  carve(23, 34, 23, 35);
  room('丁号实验室', 'amber', 33, 30, 39, 39);
  carve(36, 29, 37, 29);
  carve(40, 34, 40, 35);

  // 金库（猩红）
  room('金库前厅', 'crimson', 44, 15, 57, 25);
  carve(43, 19, 43, 20);
  carve(50, 26, 51, 26);
  room('收容金库', 'crimson', 45, 2, 57, 10);
  carve(50, 11, 51, 14);

  // 配电室
  room('配电室', 'power', 45, 30, 57, 39);
  carve(50, 29, 51, 29);

  // 掩体：屋里的柱子、台面（一格的实心）
  for (const [i, j] of [
    [5, 34], [5, 37], // 出生点
    [15, 33], [18, 37], // 机坪
    [5, 5], [5, 8], [16, 4], [16, 8], // 档案室、北大厅
    [15, 18], [17, 18], [15, 22], [17, 22], // 开放办公区
    [5, 17], [5, 23],
    [27, 5], [27, 8], [30, 6], // 甲
    [35, 4], [37, 7], // 乙
    [27, 17], [27, 23], [36, 17], [36, 23], [29, 20], [34, 20], // 中庭
    [26, 33], [29, 36], [35, 33], [37, 36], // 丙、丁
    [47, 18], [47, 22], [54, 18], [54, 22], [50, 23], // 前厅
    [48, 5], [54, 5], [48, 8], [54, 8], // 金库
    [48, 34], [54, 36], [51, 37], // 配电室
  ] as const) block(i, j);

  const at = (i: number, j: number): { x: number; y: number } => ({ x: cx(i), y: cx(j) });
  const pods: PodSlot[] = [
    { ...at(4, 4), tier: 'stable', zone: 'green' },
    { ...at(3, 17), tier: 'stable', zone: 'green' },
    { ...at(18, 24), tier: 'stable', zone: 'green' },
    { ...at(30, 3), tier: 'variant', zone: 'amber' },
    { ...at(30, 38), tier: 'variant', zone: 'amber' },
    { ...at(46, 38), tier: 'disaster', zone: 'power' },
    { ...at(46, 9), tier: 'disaster', zone: 'crimson' },
    { ...at(51, 4), tier: 'altar', zone: 'crimson' },
  ];
  const crates = [at(18, 3), at(3, 24), at(38, 3), at(38, 38), at(25, 24), at(56, 24)];
  const E = (kind: EnemyKind, i: number, j: number, zone: Zone): { kind: EnemyKind; x: number; y: number; zone: Zone } => ({ kind, ...at(i, j), zone });
  const enemies = [
    // 绿
    E('guard', 10, 24, 'green'), E('guard', 14, 20, 'green'), E('drone', 15, 6, 'green'), E('guard', 6, 7, 'green'),
    E('drone', 14, 12, 'green'), E('guard', 6, 23, 'green'), E('guard', 18, 27, 'green'),
    // 走廊里的巡逻（两人一组）
    E('guard', 21, 8, 'green'), E('drone', 22, 9, 'green'), E('guard', 21, 31, 'green'), E('drone', 22, 32, 'green'),
    E('guard', 30, 12, 'amber'), E('guard', 32, 13, 'amber'), E('guard', 46, 27, 'amber'), E('drone', 47, 28, 'amber'),
    // 琥珀
    E('guard', 26, 7, 'amber'), E('drone', 29, 4, 'amber'), E('marksman', 36, 5, 'amber'), E('guard', 35, 8, 'amber'),
    E('guard', 26, 20, 'amber'), E('guard', 37, 20, 'amber'), E('drone', 31, 17, 'amber'), E('marksman', 38, 24, 'amber'),
    E('guard', 27, 34, 'amber'), E('drone', 29, 37, 'amber'), E('guard', 36, 33, 'amber'), E('marksman', 38, 36, 'amber'),
    E('guard', 41, 8, 'amber'), E('guard', 41, 33, 'amber'), E('drone', 33, 27, 'amber'),
    // 配电室
    E('guard', 48, 32, 'power'), E('turret', 52, 34, 'power'), E('guard', 55, 33, 'power'),
    // 金库前厅
    E('warden', 50, 20, 'crimson'), E('turret', 45, 16, 'crimson'), E('marksman', 56, 17, 'crimson'), E('guard', 46, 23, 'crimson'), E('guard', 55, 23, 'crimson'),
    // 金库
    E('turret', 51, 8, 'crimson'), E('marksman', 56, 8, 'crimson'), E('guard', 47, 4, 'crimson'),
  ];
  const exfils: ExfilSpec[] = [
    { id: 'heli', ...at(16, 35), radius: 4, time: 12, mode: 'zone' },
    { id: 'elevator', x: 32 * CELL, y: 20.5 * CELL, radius: 2.6, time: 5, mode: 'zone' },
    { id: 'zipline', ...at(57, 2), radius: 1.6, time: 3, mode: 'hold' },
    { id: 'freight', ...at(2, 27), x: 2.5 * CELL, y: 28 * CELL, radius: 2.4, time: 8, mode: 'zone' },
  ];
  return {
    w,
    h,
    solid,
    spawn: at(4, 36),
    pods,
    crates,
    enemies,
    exfils,
    powerSwitch: at(57, 38),
    reinforce: [at(10, 2), at(21, 39), at(41, 2), at(57, 27), at(2, 12)],
    rooms,
    halls,
  };
}
