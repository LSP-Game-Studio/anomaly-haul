// 异常回收局的外壳：把内核（@haul/kernel）接上画面、界面、声音和输入。
//   局外（hideout）：简报 / 结算、图鉴、军械库 → "潜入"开一局
//   局内（raid）：键鼠 → Input → 内核按 60 Hz 走 → 事件换成特效和提示 → 场景、HUD 按插值画
//   一局结束（撤离 / 阵亡）：停一拍 → 结算进局外存档（localStorage）→ 回局外
//
// 地址参数：?seed=数字 固定这一局的种子；?mute=1 静音；?fresh=1 不读存档。语言（?lang=）在入口定，局外的换语言按钮经 GameOptions.language 回到入口。
//   调试：?raid=1 打开页面就开一局（不经局外）；
//   ?stress=数字 压测：开一局、站到中庭、主角不死，身边一直保持这么多个追着打的敌人（打死就补），主角自己瞄最近的开火。不用任何输入，一直打下去。
//   定格截图的 ?t=秒 在入口（apps/web/src/main.ts）。
// 调试：window.__game（state / start / teleport / give / hold / bot / tap / tab……见 GameApi），自检脚本（apps/web/qa）用它开一局照剧本走。
import type { FrameClock, Renderer } from '@dream/engine';
import { t } from '@dream/i18n';
import { createCanvasMeasure, createUi } from '@dream/ui';
import type { Ui } from '@dream/ui';
import { ANOMALIES, DT, EXFIL_NAME, abandon, buy, createRaid, emptyInput, haulValue, isSolid, lineOfSight, loadMeta, saveMeta, settle, spawnEnemy, step } from '@haul/kernel';
import type { AnomalyId, EnemyKind, GearId, Input, Meta, Raid, RaidEvent } from '@haul/kernel';
import { Bot } from '@haul/sim';
import type { BotPlan } from '@haul/sim';
import { Actors } from './actors';
import { Effects, floatGlyphs } from './fx';
import { Hud } from './hud';
import { Level } from './level';
import { FONT, applyLook } from './look';
import { Screens } from './screens';
import type { LanguageSwitch, LastRaid, Tab } from './screens';
import { Sound } from './sound';
import { GLYPHS } from './uikit';

export interface KeyValue {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface GameOptions {
  renderer: Renderer;
  canvas: HTMLCanvasElement;
  kv: KeyValue;
  params: URLSearchParams;
  /** 换语言（入口给：存下选择、换地址重新载入）；不给就没有换语言的按钮 */
  language?: LanguageSwitch | null;
}

/** window.__game：调试和自检脚本用 */
export interface GameApi {
  /** 现在的状态摘要（能 JSON 化） */
  state(): Record<string, unknown>;
  /** 开一局；pods 指定八个收容舱各放什么 */
  start(seed?: number, pods?: AnomalyId[]): void;
  teleport(x: number, y: number): void;
  give(id: AnomalyId): void;
  /** 接下来 seconds 秒按这个输入走（盖过键鼠） */
  hold(input: Partial<Input>, seconds: number): void;
  spawn(kind: EnemyKind, x: number, y: number): number;
  clearEnemies(): void;
  /** 交给机器人打（null = 还给键鼠） */
  bot(plan: BotPlan | null): void;
  /** 点一下带 id 的控件 */
  tap(id: string): boolean;
  tab(t: Tab): void;
  /** 改局外存档（经费、图鉴）：测军械库用 */
  grant(cash: number, codex?: AnomalyId[]): void;
  readonly raid: Raid | null;
  readonly meta: Meta;
  readonly mode: string;
}

const SAVE_KEY = 'anomaly-haul.meta';

export class Game {
  readonly r: Renderer;
  private readonly canvas: HTMLCanvasElement;
  private readonly ui: Ui;
  private readonly level: Level;
  private readonly actors: Actors;
  private readonly fx: Effects;
  private readonly hud: Hud;
  private readonly screens: Screens;
  readonly sound: Sound;
  private readonly kv: KeyValue;
  meta: Meta;
  raid: Raid | null = null;
  mode: 'hideout' | 'raid' = 'hideout';
  private last: LastRaid | null = null;
  private clock: FrameClock | null = null;
  private acc = 0;
  private time = 0;
  private overT = 0;
  private cssW = 0;
  private cssH = 0;
  private scale = 1;
  private readonly keys = new Set<string>();
  private readonly mouse = { x: 0, y: 0, down: false };
  private readonly edge = emptyInput();
  private readonly input = emptyInput();
  private override: { input: Partial<Input>; until: number } | null = null;
  private pilot: Bot | null = null;
  private readonly fixedSeed: number | null;
  /** ?raid=1：一打开就开一局 */
  private readonly autoRaid: boolean;
  /** ?stress=N：压测时身边保持的敌人数（0 = 不压测） */
  private readonly stress: number;
  private stressSpawned = 0;
  private raidCount = 0;
  private camX = 0;
  private camY = 0;
  framesDrawn = 0;

  private constructor(o: GameOptions) {
    this.r = o.renderer;
    this.canvas = o.canvas;
    this.kv = o.kv;
    const seed = o.params.get('seed');
    this.fixedSeed = seed !== null && seed !== '' ? Number(seed) : null;
    this.stress = Math.max(0, Math.min(200, Math.floor(Number(o.params.get('stress') ?? 0) || 0)));
    this.autoRaid = o.params.get('raid') === '1' || this.stress > 0;
    this.meta = loadMeta(o.params.get('fresh') === '1' ? null : this.kv.getItem(SAVE_KEY));
    this.sound = new Sound(o.params.get('mute') === '1');
    this.ui = createUi({ measure: createCanvasMeasure(new OffscreenCanvas(8, 8).getContext('2d')!), glyphs: GLYPHS, sprites: {} });
    const sample = createRaid({ seed: 1, noEnemies: true });
    this.level = new Level(this.r, sample.map);
    this.actors = new Actors(this.r);
    this.fx = new Effects(this.r, this.actors, this.sound, () => this.clock);
    this.hud = new Hud(
      this.ui,
      {
        resume: () => this.setPaused(false),
        abandon: () => {
          this.setPaused(false);
          if (this.raid !== null) abandon(this.raid);
        },
        seal: (i) => (this.edge.seal = i),
        unseal: (i) => (this.edge.unseal = i),
        drop: (i) => (this.edge.drop = i),
      },
      () => new Set(this.meta.codex),
    );
    this.screens = new Screens(this.ui, {
      start: () => this.startRaid(),
      buy: (id) => this.buy(id),
      tab: (t) => {
        this.screens.tab = t;
        this.sound.play('click');
        this.showHideout();
      },
      // 换语言会重新载入页面：先把局外存档写下去（平时每次改动都已经写了，这里再保一次）
      language: o.language
        ? {
            next: o.language.next,
            go: (lang) => {
              this.save();
              o.language!.go(lang);
            },
          }
        : null,
    });
    // 局外的背景：镜头停在出生点上空
    this.actors.begin(sample);
    this.level.begin(sample);
    this.camX = sample.player.x;
    this.camY = sample.player.y;
    this.bind();
  }

  static async create(o: GameOptions): Promise<Game> {
    const r = o.renderer;
    applyLook(r);
    await r.floatText.setFont(FONT);
    await r.floatText.setGlyphs(floatGlyphs());
    const game = new Game(o);
    game.layout();
    game.showHideout();
    r.warm();
    await r.ready();
    if (game.autoRaid) game.startRaid();
    return game;
  }

  /** ?stress=N：每个 tick 之前调。主角满血、站在中庭；敌人少了就在身边一圈补上并让它追人；瞄最近的一个开火 */
  private keepStress(raid: Raid): void {
    const p = raid.player;
    if (this.stressSpawned === 0) {
      // 中庭（开阔；qa/gallery.mjs 的摆拍也在这里）
      p.x = 80;
      p.y = 44;
      raid.alarm = true;
    }
    p.hp = p.maxHp;
    const kinds: EnemyKind[] = ['guard', 'drone', 'guard', 'marksman', 'turret'];
    let alive = 0;
    // 只数身边的（地图上本来就有巡逻的敌人，远处的不算）
    for (const e of raid.enemies) if (e.hp > 0 && Math.hypot(e.x - p.x, e.y - p.y) < 14) alive++;
    for (let tries = 0; alive < this.stress && tries < this.stress * 4; tries++) {
      const i = this.stressSpawned++;
      const a = i * 2.39996;
      const d = 4 + (i % 4) * 1.5;
      const x = p.x + Math.cos(a) * d;
      const y = p.y + Math.sin(a) * d;
      // 只补在看得见的地方：隔着墙的不上屏，压不出负载
      if (isSolid(raid.map, x, y) || !lineOfSight(raid.map, p.x, p.y, x, y)) continue;
      spawnEnemy(raid, kinds[i % kinds.length]!, x, y).hunt = 1e6;
      alive++;
    }
    let best: { x: number; y: number } | null = null;
    let bestD = Infinity;
    for (const e of raid.enemies) {
      if (e.hp <= 0) continue;
      const d = Math.hypot(e.x - p.x, e.y - p.y);
      if (d < bestD) {
        bestD = d;
        best = e;
      }
    }
    this.override = { input: { fire: best !== null, aimX: best?.x ?? p.x + 1, aimY: best?.y ?? p.y, moveX: 0, moveY: 0 }, until: raid.time + 1 };
  }

  // ───────────────────────── 局外 ─────────────────────────

  private showHideout(): void {
    this.mode = 'hideout';
    this.screens.render(this.meta, this.last);
  }

  private save(): void {
    // ?stress 压测（主角不死、敌人一直补）不写存档：线上带着这个参数打开也动不了玩家的进度
    if (this.stress > 0) return;
    try {
      this.kv.setItem(SAVE_KEY, saveMeta(this.meta));
    } catch {
      // 存不了就不存
    }
  }

  private buy(id: GearId): void {
    if (buy(this.meta, id)) {
      this.sound.play('buy');
      this.save();
    } else this.sound.play('deny');
    this.showHideout();
  }

  startRaid(seed?: number, pods?: AnomalyId[]): void {
    this.sound.unlock();
    this.raidCount++;
    const s = seed ?? this.fixedSeed ?? ((Date.now() ^ (this.raidCount * 2654435761)) >>> 0);
    this.raid = createRaid({ seed: s, gear: this.meta.gear, ...(pods !== undefined ? { podAnomalies: pods } : {}) });
    this.mode = 'raid';
    this.hud.paused = false;
    this.acc = 0;
    this.overT = 0;
    this.pilot = null;
    this.override = null;
    this.level.begin(this.raid);
    this.actors.begin(this.raid);
    this.fx.begin();
    this.hud.resize(this.cssW, this.cssH, this.scale);
    this.camX = this.raid.player.x;
    this.camY = this.raid.player.y;
    this.sound.play('exfil');
    this.hud.toast(t('潜入开始。收容舱里的奇物背上就生效——增益写在卡上，规程要么背着试，要么带出去解封。'), this.time, 'info', 5);
  }

  private setPaused(v: boolean): void {
    this.hud.paused = v && this.mode === 'raid' && this.raid !== null && this.raid.over === null;
    this.mouse.down = false;
    this.sound.play('click');
  }

  private endRaid(): void {
    const raid = this.raid!;
    const result = raid.over!;
    const debrief = settle(this.meta, result);
    this.save();
    this.last = { result, debrief, kills: raid.stats.kills };
    this.screens.tab = 'brief';
    this.r.edgeTint.strength = 0;
    this.showHideout();
  }

  // ───────────────────────── 输入 ─────────────────────────

  private bind(): void {
    const c = this.canvas;
    const pos = (e: PointerEvent): [number, number] => {
      const rect = c.getBoundingClientRect();
      return [e.clientX - rect.left, e.clientY - rect.top];
    };
    const device = (e: PointerEvent): 'mouse' | 'touch' | 'pen' => (e.pointerType === 'touch' ? 'touch' : e.pointerType === 'pen' ? 'pen' : 'mouse');
    c.addEventListener('pointerdown', (e) => {
      this.sound.unlock();
      const [x, y] = pos(e);
      this.mouse.x = x;
      this.mouse.y = y;
      const used = this.ui.pointer({ type: 'down', id: e.pointerId, x, y, device: device(e), time: this.time });
      // 局里：只有点在能按的控件上（背包卡、暂停的按钮）才不算开火——读数面板、小地图挡在准星下面时照样打得出去
      const blocked = this.mode === 'raid' ? this.overControl(x, y) : used;
      if (!blocked && e.button === 0) this.mouse.down = true;
      c.focus();
      e.preventDefault();
    });
    c.addEventListener('pointermove', (e) => {
      const [x, y] = pos(e);
      this.mouse.x = x;
      this.mouse.y = y;
      this.ui.pointer({ type: 'move', id: e.pointerId, x, y, device: device(e), time: this.time });
    });
    const up = (e: PointerEvent): void => {
      const [x, y] = pos(e);
      this.ui.pointer({ type: e.type === 'pointercancel' ? 'cancel' : 'up', id: e.pointerId, x, y, device: device(e), time: this.time });
      if (e.button === 0 || e.type === 'pointercancel') this.mouse.down = false;
    };
    c.addEventListener('pointerup', up);
    c.addEventListener('pointercancel', up);
    c.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('blur', () => {
      this.keys.clear();
      this.mouse.down = false;
      // 切走了就停（自检脚本开的无头浏览器不算）
      if (this.mode === 'raid' && this.pilot === null && this.override === null && !navigator.webdriver) this.setPaused(true);
    });
    window.addEventListener('keydown', (e) => {
      this.sound.unlock();
      if (e.repeat) return;
      this.keys.add(e.code);
      if (this.mode === 'hideout') {
        if (e.code === 'Enter' || e.code === 'NumpadEnter') this.startRaid();
        return;
      }
      if (e.code === 'Escape') {
        this.setPaused(!this.hud.paused);
        return;
      }
      if (this.hud.paused) return;
      const digit = /^Digit([1-4])$/.exec(e.code);
      if (digit) {
        const i = Number(digit[1]) - 1;
        if (e.shiftKey) this.edge.drop = i;
        else this.edge.seal = i;
      }
      if (e.code === 'KeyZ') this.edge.unseal = 0;
      if (e.code === 'KeyX') this.edge.unseal = 1;
      if (e.code === 'Space') this.edge.dash = true;
      if (e.code === 'KeyR') this.edge.reload = true;
      if (e.code === 'KeyQ') this.edge.medkit = true;
      if (e.code === 'KeyG') this.edge.decoy = true;
      if (e.code === 'Space' || e.code === 'Tab') e.preventDefault();
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
  }

  /** 指针是不是在局里能按的控件上 */
  private overControl(x: number, y: number): boolean {
    if (this.hud.paused) return true;
    for (const id of ['pack-0', 'pack-1', 'pack-2', 'pack-3', 'case-0', 'case-1']) {
      const p = this.ui.find(id);
      if (p !== null && p.visible && x >= p.x && x < p.x + p.width && y >= p.y && y < p.y + p.height) return true;
    }
    return false;
  }

  private readInput(raid: Raid): Input {
    const inp = this.input;
    const k = this.keys;
    inp.moveX = (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0);
    inp.moveY = (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0) - (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0);
    const g = this.r.camera.screenToGround(this.mouse.x, this.mouse.y, this.cssW, this.cssH, 1.2);
    inp.aimX = g ? g[0] : raid.player.x + 1;
    inp.aimY = g ? g[2] : raid.player.y;
    inp.fire = this.mouse.down;
    inp.interact = k.has('KeyE');
    inp.dash = this.edge.dash;
    inp.reload = this.edge.reload;
    inp.medkit = this.edge.medkit;
    inp.decoy = this.edge.decoy;
    inp.drop = this.edge.drop;
    inp.seal = this.edge.seal;
    inp.unseal = this.edge.unseal;
    return inp;
  }

  private clearEdges(): void {
    const e = this.edge;
    e.dash = e.reload = e.medkit = e.decoy = false;
    e.drop = e.seal = e.unseal = -1;
  }

  // ───────────────────────── 每帧 ─────────────────────────

  private layout(): void {
    const w = this.canvas.clientWidth || 1280;
    const h = this.canvas.clientHeight || 720;
    if (w === this.cssW && h === this.cssH) return;
    this.cssW = w;
    this.cssH = h;
    this.scale = Math.min(1.8, Math.max(0.7, Math.min(w / 1280, h / 720)));
    this.ui.resize(w, h, this.scale);
    this.hud.resize(w, h, this.scale);
    this.screens.resize(w, h, this.scale);
    if (this.mode === 'hideout') this.showHideout();
  }

  /** 事件 → 上中的提示（声音和特效在 fx.ts） */
  private announce(raid: Raid, events: readonly RaidEvent[]): void {
    const now = this.time;
    const known = (id: AnomalyId): boolean => this.meta.codex.includes(id);
    for (const ev of events) {
      switch (ev.type) {
        case 'pickup': {
          const a = ANOMALIES[ev.id];
          const big = a.tier === 'disaster' || a.tier === 'apex';
          const status = ev.sealed ? t('已封入隔离箱') : t('已收容');
          const base = t('{status} {code} {name}（{value}）', { status, code: a.code, name: t(a.name), value: a.value.toLocaleString('en-US') });
          const red = known(ev.id) ? '' : t(' —— 规程 [数据删除]：{hint}', { hint: t(a.hint) });
          const breach = big ? t('　收容失效，回收队出发了！') : '';
          this.hud.toast(`${base}${red}${breach}`, now, big ? 'bad' : 'good', big ? 6 : 4.5);
          break;
        }
        case 'deny':
          this.hud.toast(
            ev.reason === 'packFull'
              ? t('背包和隔离箱都满了：Shift+数字丢下一件，或者数字键把一件放进隔离箱。')
              : ev.reason === 'caseFull'
                ? t('隔离箱满了：Z / X 先取一件出来。')
                : ev.reason === 'unsealable'
                  ? t('它不肯进隔离箱。')
                  : ev.reason === 'elevatorLocked'
                    ? t('电梯没通电：去东南角配电室拉闸。')
                    : t('货运门已封死。'),
            now,
            'warn',
          );
          break;
        case 'dashDenied':
          this.hud.toast(t('铅锚把你钉在地上：冲不出去。'), now, 'warn', 1.6);
          break;
        case 'scream':
          this.hud.toast(t('你停下了——尖叫金像尖啸，{count} 个守卫朝你赶来。', { count: ev.pulled }), now, 'bad', 3.4);
          break;
        case 'freeze':
          this.hud.toast(t('你停下了——霜冻心核把你冻住了。'), now, 'bad', 2.4);
          break;
        case 'meltdown':
          this.hud.toast(t('过载核芯熔毁！打得太密了：停火才散热。'), now, 'bad', 3.4);
          break;
        case 'strikeWarn':
          this.hud.toast(t('被盯得太久：天罚落向你脚下，走开！'), now, 'bad', 2);
          break;
        case 'homingBlast':
          this.hud.toast(t('归巢信标等不及了：它炸了，也没了。'), now, 'bad', 3.4);
          break;
        case 'wave':
          this.hud.toast(
            ev.reason === 'watch'
              ? t('贪婪怀表替你叫来了一队增援。')
              : ev.reason === 'heli'
                ? t('螺旋桨声引来了追兵：守住机坪！')
                : ev.reason === 'switch'
                  ? t('全区警报：所有人都在找你。')
                  : t('收容失效：回收队正朝你赶来。'),
            now,
            'warn',
            3.4,
          );
          break;
        case 'alarm':
          this.hud.toast(t('电闸拉下：电梯通电。全区警报，货运门封死。'), now, 'bad', 4);
          break;
        case 'hurt':
          if (ev.back) this.hud.toast(t('背后中弹：逆向重力盒让它疼了一倍。'), now, 'bad', 1.8);
          break;
        case 'exfilStart':
          this.hud.toast(t('{exfil}：待够时间就走。', { exfil: t(EXFIL_NAME[ev.id]) }), now, 'good', 2);
          break;
        case 'over':
          this.hud.toast(ev.extracted ? t('撤离成功，带出 {value}。', { value: haulValue(raid.over!.kept).toLocaleString('en-US') }) : t('信号中断。'), now, ev.extracted ? 'good' : 'bad', 3);
          break;
        default:
          break;
      }
    }
  }

  /** 一帧：由入口的帧循环调 */
  frame(clock: FrameClock): void {
    this.clock = clock;
    this.time = clock.fxTime;
    const dt = clock.fxDt;
    this.layout();
    const raid = this.raid;
    if (this.mode === 'raid' && raid !== null) {
      this.acc = this.hud.paused ? 0 : Math.min(0.25, this.acc + clock.dt);
      this.r.camera.update(this.cssW / Math.max(1, this.cssH));
      while (this.acc >= DT) {
        this.acc -= DT;
        let input: Input;
        if (this.stress > 0) this.keepStress(raid);
        if (this.pilot !== null) input = this.pilot.think();
        else {
          input = this.readInput(raid);
          if (this.override !== null) {
            if (raid.time < this.override.until) Object.assign(input, this.override.input);
            else this.override = null;
          }
        }
        step(raid, input);
        this.clearEdges();
        this.fx.onEvents(raid, raid.events);
        this.announce(raid, raid.events);
        this.actors.afterTick(raid);
        if (raid.over !== null) break;
      }
      const alpha = raid.over === null ? this.acc / DT : 1;
      this.level.syncRaid(raid, this.time);
      this.actors.render(raid, alpha, dt, this.time);
      this.fx.render(raid, alpha, dt, this.time);
      this.hud.sync(raid, this.time, dt);
      // 镜头：跟着主角，朝准星偏一点
      const p = this.actors.playerPos;
      const look = 1.6;
      const tx = p[0] + Math.cos(raid.player.aim) * look;
      const ty = p[2] + Math.sin(raid.player.aim) * look;
      const k = Math.min(1, dt * 9);
      this.camX += (tx - this.camX) * k;
      this.camY += (ty - this.camY) * k;
      if (raid.over !== null) {
        this.hud.paused = false;
        this.overT += dt;
        if (this.overT >= 1.8) this.endRaid();
      }
    } else {
      this.r.edgeTint.strength = 0;
      this.r.camera.shake[0] = this.r.camera.shake[1] = 0;
    }
    this.r.camera.target = [this.camX, 0, this.camY];
    // 定格（入口的 ?t=，时钟不走）：震屏是随机数，停住时归零，同一个定格每次截出来一样
    if (dt === 0) this.r.camera.shake[0] = this.r.camera.shake[1] = 0;
    this.ui.update(dt, this.time);
    this.r.ui.submit(this.ui.draw());
    this.r.updateFx(dt);
    this.r.render(this.time);
    this.framesDrawn++;
  }

  // ───────────────────────── 调试接口 ─────────────────────────

  api(): GameApi {
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const g = this;
    return {
      state: () => {
        const raid = g.raid;
        return {
          mode: g.mode,
          tab: g.screens.tab,
          paused: g.hud.paused,
          frames: g.framesDrawn,
          // 画质档（入口建渲染器时开的）："high auto:desktop · off"、"low q=low · 3D ×1.00"……；没开 = null
          quality: g.r.quality?.label ?? null,
          meta: g.meta,
          sounds: g.sound.played,
          raid:
            raid === null
              ? null
              : {
                  seed: raid.seed,
                  time: raid.time,
                  shots: raid.stats.shots,
                  player: { x: raid.player.x, y: raid.player.y, aim: raid.player.aim, reloading: raid.player.reloading, hp: raid.player.hp, frozen: raid.player.frozen, heat: raid.player.heat, still: raid.player.still, ammo: raid.player.ammo },
                  pack: raid.pack.map((i) => i.id),
                  sealed: raid.sealed.map((i) => i.id),
                  pods: raid.pods.map((p) => ({ x: p.x, y: p.y, anomaly: p.anomaly, opened: p.opened })),
                  enemies: raid.enemies.length,
                  visibleEnemies: raid.enemies.filter((e) => e.visible).length,
                  cash: raid.cash,
                  kills: raid.stats.kills,
                  penalty: raid.stats.penalty,
                  exfil: raid.exfil,
                  over: raid.over,
                  exfils: raid.map.exfils,
                  powerSwitch: raid.map.powerSwitch,
                },
        };
      },
      start: (seed, pods) => g.startRaid(seed, pods),
      teleport: (x, y) => {
        if (g.raid === null) return;
        g.raid.player.x = x;
        g.raid.player.y = y;
        g.actors.afterTick(g.raid);
        g.actors.afterTick(g.raid);
        g.camX = x;
        g.camY = y;
      },
      give: (id) => {
        if (g.raid !== null) g.raid.pack.push({ uid: g.raid.nextUid++, id, fuse: 110 });
      },
      hold: (input, seconds) => {
        if (g.raid !== null) g.override = { input, until: g.raid.time + seconds };
      },
      spawn: (kind, x, y) => (g.raid !== null ? spawnEnemy(g.raid, kind, x, y).id : -1),
      clearEnemies: () => {
        if (g.raid !== null) for (const e of g.raid.enemies) e.hp = 0;
      },
      bot: (plan) => {
        g.pilot = plan !== null && g.raid !== null ? new Bot(g.raid, plan, g.raid.seed) : null;
      },
      tap: (id) => {
        const probe = g.ui.find(id);
        if (probe === null || !probe.visible || probe.disabled) return false;
        const x = probe.x + probe.width / 2;
        const y = probe.y + probe.height / 2;
        g.ui.pointer({ type: 'down', id: 99, x, y, device: 'mouse', time: g.time });
        g.ui.pointer({ type: 'up', id: 99, x, y, device: 'mouse', time: g.time + 0.05 });
        return true;
      },
      tab: (t) => {
        g.screens.tab = t;
        if (g.mode === 'hideout') g.showHideout();
      },
      grant: (cash, codex) => {
        g.meta.cash += cash;
        if (codex) for (const id of codex) if (!g.meta.codex.includes(id)) g.meta.codex.push(id);
        if (g.mode === 'hideout') g.showHideout();
      },
      get raid() {
        return g.raid;
      },
      get meta() {
        return g.meta;
      },
      get mode() {
        return g.mode;
      },
    };
  }
}
