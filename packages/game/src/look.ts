// 画面基调：断电的收容设施——冷、暗，只有手电似的一圈看得清，奇物和警报是画面里仅有的艳色。
// "什么东西长什么颜色"都在这一个文件里：分区的地面和墙、奇物各档的光色、敌人的识别色、界面的色板，以及渲染器的光、雾、后处理。
import { hexToLinear } from '@dream/engine';
import type { Renderer } from '@dream/engine';
import type { Vec3 } from '@dream/format';
import { hex } from '@dream/ui';
import type { Rgba } from '@dream/ui';
import type { AnomalyTier, EnemyKind, ExfilId, Zone } from '@haul/kernel';

export const lin = hexToLinear;

/** 分区的地面两色（棋盘格）和墙色 */
export const ZONE_LOOK: Record<Zone, { floorA: Vec3; floorB: Vec3; wall: Vec3; wallTop: Vec3; light: Vec3 }> = {
  green: { floorA: lin('#39424A'), floorB: lin('#333B43'), wall: lin('#465259'), wallTop: lin('#5C6A73'), light: [0.55, 0.75, 0.7] },
  amber: { floorA: lin('#463F35'), floorB: lin('#3E382F'), wall: lin('#5A4F3F'), wallTop: lin('#746851'), light: [0.95, 0.72, 0.4] },
  power: { floorA: lin('#3A3848'), floorB: lin('#333141'), wall: lin('#4B495E'), wallTop: lin('#63617B'), light: [0.55, 0.6, 1.0] },
  crimson: { floorA: lin('#472F33'), floorB: lin('#3E292D'), wall: lin('#5C373C'), wallTop: lin('#79484E'), light: [1.0, 0.36, 0.34] },
};

/** 奇物各档的光色（线性，发光用可以乘大于 1 的数）和界面上的颜色 */
export const TIER_LOOK: Record<AnomalyTier, { glow: Vec3; ui: Rgba; hex: string }> = {
  stable: { glow: lin('#5FE0C8'), ui: hex('#5FE0C8'), hex: '#5FE0C8' },
  variant: { glow: lin('#F2B33D'), ui: hex('#F2B33D'), hex: '#F2B33D' },
  disaster: { glow: lin('#FF5A4D'), ui: hex('#FF6A5E'), hex: '#FF6A5E' },
  apex: { glow: lin('#FF3F8E'), ui: hex('#FF5CA0'), hex: '#FF5CA0' },
};

export const ENEMY_LOOK: Record<EnemyKind, { body: Vec3; accent: Vec3; scale: number }> = {
  guard: { body: lin('#C9783A'), accent: lin('#FF9A4D'), scale: 1 },
  drone: { body: lin('#4FA6D8'), accent: lin('#7FD4FF'), scale: 1 },
  marksman: { body: lin('#B05FD0'), accent: lin('#E08CFF'), scale: 1 },
  turret: { body: lin('#8E9199'), accent: lin('#FF4D5A'), scale: 1 },
  warden: { body: lin('#B52F36'), accent: lin('#FF5A4D'), scale: 1.35 },
};

export const PLAYER_LOOK = { body: lin('#D8DEE4'), accent: lin('#4DE0FF') };

export const EXFIL_LOOK: Record<ExfilId, Vec3> = {
  heli: lin('#49E08A'),
  elevator: lin('#4DB8FF'),
  zipline: lin('#FFC84D'),
  freight: lin('#C0C7CE'),
};

/** 预警线（敌人出手前）：越危险越红 */
export const TELEGRAPH: Vec3 = [1.6, 0.22, 0.2];
export const TELEGRAPH_SNIPER: Vec3 = [1.5, 0.3, 1.5];
export const PLAYER_BULLET: Vec3 = [2.2, 1.9, 0.9];
export const ENEMY_BULLET: Vec3 = [2.4, 0.5, 0.4];

/** 界面色板 */
export const UI = {
  panel: hex('#0E1217', 0.86),
  panelSoft: hex('#0E1217', 0.62),
  panelEdge: hex('#2A3540'),
  card: hex('#151B22', 0.94),
  cardEdge: hex('#33414E'),
  ink: hex('#E6EDF2'),
  inkSoft: hex('#9AA8B4'),
  inkDim: hex('#5F6C78'),
  accent: hex('#4DE0FF'),
  good: hex('#49E08A'),
  warn: hex('#F2B33D'),
  bad: hex('#FF5A4D'),
  redact: hex('#0A0C0F'),
  hp: hex('#E8463F'),
  hpBack: hex('#3A1614'),
  barBack: hex('#1C232B'),
  button: hex('#1D2A35'),
  buttonHover: hex('#27394A'),
  buttonPress: hex('#152029'),
  primary: hex('#1F7A8C'),
  primaryHover: hex('#2695AB'),
  primaryPress: hex('#17606E'),
  disabled: hex('#161B20', 0.9),
  veil: hex('#05070A', 0.82),
} satisfies Record<string, Rgba>;

export const FONT = '"Microsoft YaHei UI", "PingFang SC", "Noto Sans SC", "Hiragino Sans GB", system-ui, sans-serif';
export const MONO = '"Cascadia Mono", "Consolas", "Menlo", "Noto Sans SC", monospace';

/** 相机：俯仰、距离、视场角 */
export const CAMERA = { pitch: (60 * Math.PI) / 180, distance: 34, fov: (30 * Math.PI) / 180 };

/** 渲染器的光、雾、描边、后处理 */
export function applyLook(r: Renderer): void {
  r.background = [0.006, 0.008, 0.012];
  r.light.direction = [-0.3, 1, 0.25];
  r.light.color = [0.2, 0.23, 0.3];
  r.light.ambientSky = [0.1, 0.12, 0.16];
  r.light.ambientGround = [0.05, 0.06, 0.08];
  r.fog.color = [0.006, 0.008, 0.012];
  r.fog.start = 46;
  r.fog.end = 90;
  r.fog.opacity = 0.9;
  r.outline.mode = 'mixed';
  r.outline.color = [0.005, 0.006, 0.008];
  r.outline.width = 2.6;
  r.outline.edgeWidth = 1.6;
  r.outline.wobble = 0;
  r.outline.edgeWobble = 0;
  r.outline.normalOpacity = 0.5;
  r.toon.brush = 0;
  r.toon.rimColor = [0.6, 0.8, 1.0];
  r.toon.rimStrength = 0.35;
  r.toon.flashColor = [2.2, 2.2, 2.0];
  r.shadow.softness = 0.3;
  r.shadow.maxDistance = 80;
  r.post.exposure = 1.0;
  r.post.contrast = 1.08;
  r.post.saturation = 1.05;
  r.post.palette = 0;
  r.post.paper = 0;
  r.post.vignette = 0.94;
  r.post.vignetteInner = 0.52;
  r.post.vignetteOuter = 1.0;
  r.post.vignetteColor = [0.004, 0.006, 0.01];
  r.bloom.strength = 0.75;
  r.bloom.threshold = 1.05;
  r.bloom.knee = 0.5;
  r.camera.pitch = CAMERA.pitch;
  r.camera.distance = CAMERA.distance;
  r.camera.fov = CAMERA.fov;
  r.camera.near = 1;
  r.camera.far = 220;
}
