// 局内的界面：左上生命和弹药、身上各条规程的读数（热量、被直视、站定、倒计时），右上时间和身家，右侧撤离点的方位，
// 下方一排背包卡和隔离箱（增益一直看得见，规程没解封的是 [数据删除]），卡上方是交互 / 撤离的读条，上中是一闪而过的提示。
// 每帧在变的数都是 Cell（改了只改实例行）；背包换了东西、提示换了字才重建树。
import { bar, box, cell, col, glyphs, row } from '@dream/ui';
import type { Cell, Rgba, Ui, UiNode } from '@dream/ui';
import { ANOMALIES, EXFIL_NAME, PLAYER, RULES, SIDEARM, exfilList, exfilOpen, has, haulValue } from '@haul/kernel';
import type { AnomalyId, ExfilId, Raid } from '@haul/kernel';
import { UI } from './look';
import { PANEL, anomalyCard, emptySlot, f, label, money, mono, para } from './uikit';

export interface HudHooks {
  seal(slot: number): void;
  unseal(slot: number): void;
  drop(slot: number): void;
}

const ARROWS = '→↘↓↙←↖↑↗';
/** 屏幕上的方向：逻辑 +x 朝右、+y 朝下 */
function arrow(dx: number, dy: number): string {
  const a = Math.atan2(dy, dx);
  return ARROWS[((Math.round(a / (Math.PI / 4)) % 8) + 8) % 8]!;
}

interface Meter {
  key: string;
  label: string;
  value: Cell<number>;
  color: Rgba;
  text?: Cell<string>;
}

export class Hud {
  private readonly hp = cell(1);
  private readonly hpLag = cell(1);
  private readonly hpText = cell('100');
  private readonly ammoText = cell('14/14');
  private readonly ammoColor = cell<Rgba>(UI.ink);
  private readonly medText = cell('×2');
  private readonly decoyText = cell('×0');
  private readonly dash = cell(1);
  private readonly cashText = cell('$0');
  private readonly haulText = cell('$0');
  private readonly timeText = cell('0:00');
  private readonly heat = cell(0);
  private readonly gaze = cell(0);
  private readonly still = cell(0);
  private readonly reflect = cell(1);
  private readonly fuseText = cell('0s');
  private readonly fuse = cell(1);
  private readonly waveText = cell('0s');
  private readonly wave = cell(1);
  private readonly progress = cell(0);
  private readonly progressText = cell('');
  private readonly navText: Record<string, Cell<string>> = {};
  private readonly veilHidden = cell(true);
  private sig = '';
  private width = 1280;
  private height = 720;
  private toastText = '';
  private toastKind: 'info' | 'warn' | 'bad' | 'good' = 'info';
  private toastUntil = 0;
  private lagHp = 1;

  constructor(
    readonly ui: Ui,
    private readonly hooks: HudHooks,
    private readonly codex: () => ReadonlySet<AnomalyId>,
  ) {}

  resize(width: number, height: number, scale: number): void {
    this.width = width / scale;
    this.height = height / scale;
    this.sig = '';
  }

  /** 上中一闪而过的提示 */
  toast(message: string, now: number, kind: 'info' | 'warn' | 'bad' | 'good' = 'info', seconds = 2.6): void {
    this.toastText = message;
    this.toastKind = kind;
    this.toastUntil = now + seconds;
  }

  /** 每帧：把读数写进 Cell；结构变了重建树 */
  sync(raid: Raid, now: number, dt: number): void {
    const p = raid.player;
    const hp = Math.max(0, p.hp / p.maxHp);
    this.lagHp = Math.max(hp, this.lagHp - dt * 0.4);
    this.hp.set(hp);
    this.hpLag.set(this.lagHp);
    this.hpText.set(String(Math.ceil(Math.max(0, p.hp))));
    this.ammoText.set(p.reloading > 0 ? '--/--' : `${p.ammo}/${SIDEARM.mag}`);
    this.ammoColor.set(p.reloading > 0 ? UI.warn : p.ammo <= 3 ? UI.bad : UI.ink);
    this.medText.set(`×${p.medkits}`);
    this.decoyText.set(`×${p.decoys}`);
    this.dash.set(1 - Math.min(1, p.dashCd / PLAYER.dashCooldown));
    this.cashText.set(money(raid.cash));
    this.haulText.set(money(haulValue([...raid.pack, ...raid.sealed])));
    this.timeText.set(`${Math.floor(raid.time / 60)}:${String(Math.floor(raid.time % 60)).padStart(2, '0')}`);
    this.heat.set(Math.min(1, p.heat));
    this.gaze.set(Math.min(1, p.gaze / RULES.eye.gazeSeconds));
    const stillLimit = Math.min(has(raid, 'idol') ? RULES.idol.stillSeconds : 99, has(raid, 'frost') ? RULES.frost.stillSeconds : 99);
    this.still.set(p.frozen > 0 ? 1 : Math.min(1, p.still / stillLimit));
    this.reflect.set(1 - Math.min(1, p.reflectCd / RULES.gravity.reflectCooldown));
    const homing = raid.pack.find((i) => i.id === 'homing');
    if (homing !== undefined) {
      this.fuse.set(Math.max(0, homing.fuse / RULES.homing.fuse));
      this.fuseText.set(`${Math.ceil(homing.fuse)}s`);
    }
    this.wave.set(Math.max(0, raid.watchT / RULES.watch.waveEvery));
    this.waveText.set(`${Math.ceil(raid.watchT)}s`);

    // 读条：撤离优先，其次交互
    let prompt = '';
    let showBar = false;
    if (raid.exfil !== null) {
      this.progress.set(Math.min(1, raid.exfil.progress / raid.exfil.need));
      this.progressText.set(`${Math.max(0, raid.exfil.need - raid.exfil.progress).toFixed(1)}s`);
      prompt = `撤离中 · ${EXFIL_NAME[raid.exfil.id]}`;
      showBar = true;
    } else if (raid.interact !== null) {
      this.progress.set(Math.min(1, raid.interact.progress / raid.interact.need));
      this.progressText.set(`${Math.max(0, raid.interact.need - raid.interact.progress).toFixed(1)}s`);
      prompt = raid.interact.kind === 'pod' ? '开启收容舱……' : raid.interact.kind === 'crate' ? '开启补给箱……' : '拉闸……';
      showBar = true;
    } else if (raid.exfilAt !== null && !exfilOpen(raid, raid.exfilAt)) {
      prompt = raid.exfilAt === 'elevator' ? '电梯没通电：去东南角配电室拉闸' : '货运门已封死（警报）';
    } else if (raid.exfilAt === 'zipline') {
      prompt = '[E] 站定按住 · 乘滑索撤离（只带得走隔离箱 + 最值钱的 2 件）';
    } else if (raid.nearby !== null) {
      const n = raid.nearby;
      if (n.kind === 'pod') {
        const a = ANOMALIES[raid.pods[n.index]!.anomaly];
        prompt = `[E] 站定按住 · 开启收容舱 ${a.code} ${a.name}`;
      } else if (n.kind === 'crate') prompt = '[E] 站定按住 · 开启补给箱（急救针 + 现金）';
      else if (n.kind === 'switch') prompt = '[E] 站定按住 · 拉闸（电梯通电，全区警报）';
      else prompt = `[E] 拾起 ${ANOMALIES[raid.drops[n.index]!.id].name}`;
    }

    // 撤离点的方位
    const navs: string[] = [];
    for (const ex of exfilList(raid)) {
      const d = Math.hypot(ex.x - p.x, ex.y - p.y);
      (this.navText[ex.id] ??= cell('')).set(`${arrow(ex.x - p.x, ex.y - p.y)} ${Math.round(d)}m`);
      navs.push(`${ex.id}:${exfilOpen(raid, ex.id) ? 1 : 0}`);
    }
    const sw = raid.map.powerSwitch;
    (this.navText.switch ??= cell('')).set(`${arrow(sw.x - p.x, sw.y - p.y)} ${Math.round(Math.hypot(sw.x - p.x, sw.y - p.y))}m`);
    const altar = raid.pods[raid.pods.length - 1]!;
    (this.navText.altar ??= cell('')).set(`${arrow(altar.x - p.x, altar.y - p.y)} ${Math.round(Math.hypot(altar.x - p.x, altar.y - p.y))}m`);

    const toast = now < this.toastUntil ? this.toastText : '';
    const frozen = p.frozen > 0;
    this.veilHidden.set(!frozen);
    const known = this.codex();
    const sig = [
      raid.pack.map((i) => `${i.id}${known.has(i.id) ? '+' : '-'}`).join(','),
      raid.sealed.map((i) => i.id).join(','),
      raid.packSlots,
      raid.caseSlots,
      prompt,
      showBar ? 1 : 0,
      toast,
      this.toastKind,
      navs.join(','),
      raid.powerOn ? 1 : 0,
      raid.alarm ? 1 : 0,
      altar.opened ? 1 : 0,
      p.decoys > 0 || raid.gear.has('decoy') ? 1 : 0,
      frozen ? 1 : 0,
    ].join('|');
    if (sig !== this.sig) {
      this.sig = sig;
      this.ui.render(this.tree(raid, prompt, showBar, toast));
    }
  }

  private meters(raid: Raid): Meter[] {
    const out: Meter[] = [];
    if (has(raid, 'idol') || has(raid, 'frost')) out.push({ key: 'still', label: has(raid, 'frost') ? '站定 → 冻结' : '站定 → 尖啸', value: this.still, color: UI.bad });
    if (has(raid, 'core')) out.push({ key: 'heat', label: '核芯热量', value: this.heat, color: UI.accent });
    if (has(raid, 'eye')) out.push({ key: 'gaze', label: '被直视', value: this.gaze, color: [1, 0.35, 1, 1] });
    if (has(raid, 'gravity')) out.push({ key: 'reflect', label: '弹反充能', value: this.reflect, color: [0.7, 0.4, 1, 1] });
    if (has(raid, 'homing')) out.push({ key: 'fuse', label: '归巢倒计时', value: this.fuse, color: UI.warn, text: this.fuseText });
    if (has(raid, 'watch')) out.push({ key: 'wave', label: '下一波增援', value: this.wave, color: UI.warn, text: this.waveText });
    return out;
  }

  private tree(raid: Raid, prompt: string, showBar: boolean, toast: string): UiNode {
    const W = this.width;
    const pad = 14;
    const num = mono(14, 700);
    const known = this.codex();

    const vitals = col({ look: PANEL, layout: { inset: { left: pad, top: pad }, padding: [10, 12], gap: 7, width: 286 } }, [
      row({ layout: { gap: 8, align: 'center' } }, [
        label('生命', 12, UI.inkSoft, 700),
        bar(this.hp, { id: 'hud-hp', trail: this.hpLag, fill: UI.hp, back: UI.hpBack, radius: 4, layout: { grow: 1, height: 14 } }),
        glyphs(this.hpText, { font: num, color: UI.ink, reserve: 3, align: 'end' }),
      ]),
      row({ layout: { gap: 10, align: 'center' } }, [
        label('弹匣', 12, UI.inkSoft, 700),
        glyphs(this.ammoText, { id: 'hud-ammo', font: num, color: this.ammoColor, reserve: 5 }),
        label('急救针', 12, UI.inkSoft, 700),
        glyphs(this.medText, { id: 'hud-med', font: num, color: UI.good, reserve: 2 }),
        ...(raid.gear.has('decoy') ? [label('诱饵', 12, UI.inkSoft, 700), glyphs(this.decoyText, { font: num, color: UI.accent, reserve: 2 })] : []),
      ]),
      row({ layout: { gap: 8, align: 'center' } }, [label('冲刺', 12, has(raid, 'anchor') ? UI.bad : UI.inkSoft, 700), has(raid, 'anchor') ? label('铅锚：不能冲刺', 11.5, UI.bad, 700) : bar(this.dash, { fill: UI.accent, back: UI.barBack, radius: 3, layout: { grow: 1, height: 6 } })]),
      ...this.meters(raid).map((m) =>
        row({ key: `m-${m.key}`, layout: { gap: 8, align: 'center' } }, [
          label(m.label, 11.5, UI.warn, 700),
          bar(m.value, { id: `hud-${m.key}`, fill: m.color, back: UI.barBack, radius: 3, layout: { grow: 1, height: 8 } }),
          ...(m.text ? [glyphs(m.text, { font: mono(12, 700), color: UI.ink, reserve: 4, align: 'end' })] : []),
        ]),
      ),
    ]);

    const status = col({ look: PANEL, layout: { inset: { right: pad, top: pad }, padding: [10, 12], gap: 5, width: 226 } }, [
      row({ layout: { gap: 8, align: 'center' } }, [label('潜入时间', 12, UI.inkSoft, 700), box({ layout: { grow: 1 } }), glyphs(this.timeText, { font: num, color: UI.ink, reserve: 5, align: 'end' })]),
      row({ layout: { gap: 8, align: 'center' } }, [label('身上的奇物', 12, UI.inkSoft, 700), box({ layout: { grow: 1 } }), glyphs(this.haulText, { id: 'hud-haul', font: num, color: UI.warn, reserve: 8, align: 'end' })]),
      row({ layout: { gap: 8, align: 'center' } }, [label('现金', 12, UI.inkSoft, 700), box({ layout: { grow: 1 } }), glyphs(this.cashText, { id: 'hud-cash', font: num, color: UI.good, reserve: 8, align: 'end' })]),
      ...(raid.alarm ? [box({ look: { fill: [UI.bad[0], UI.bad[1], UI.bad[2], 0.22], radius: 4, border: { width: 1, color: UI.bad } }, layout: { padding: [3, 8], align: 'center' } }, [label('全区警报', 12, UI.bad, 800)])] : []),
    ]);

    const navRow = (key: string, name: string, color: Rgba, note: string, noteColor: Rgba): UiNode =>
      row({ key: `nav-${key}`, layout: { gap: 6, align: 'center' } }, [
        box({ look: { fill: color, radius: 4 }, layout: { width: 8, height: 8 } }),
        label(name, 12, UI.ink, 700),
        box({ layout: { grow: 1 } }),
        label(note, 10.5, noteColor, 700),
        glyphs(this.navText[key]!, { font: mono(12, 700), color: UI.ink, reserve: 6, align: 'end' }),
      ]);
    const exColor: Record<ExfilId, Rgba> = { heli: UI.good, elevator: UI.accent, zipline: UI.warn, freight: UI.inkSoft };
    const nav = col({ look: { ...PANEL, fill: UI.panelSoft }, layout: { inset: { right: pad, top: raid.alarm ? 146 : 116 }, padding: [8, 12], gap: 5, width: 226 } }, [
      label('撤离点', 11, UI.inkDim, 700),
      ...exfilList(raid).map((ex) => {
        const open = exfilOpen(raid, ex.id);
        return navRow(ex.id, EXFIL_NAME[ex.id], exColor[ex.id], open ? '可用' : ex.id === 'elevator' ? '需拉闸' : '已封', open ? UI.good : UI.bad);
      }),
      ...(!raid.powerOn ? [navRow('switch', '配电闸', UI.bad, '', UI.inkDim)] : []),
      ...(!raid.pods[raid.pods.length - 1]!.opened ? [navRow('altar', '金库祭坛', [1, 0.36, 0.63, 1], '', UI.inkDim)] : []),
    ]);

    // 背包和隔离箱
    const n = raid.packSlots + raid.caseSlots;
    const gap = 8;
    const cw = Math.min(246, (W - pad * 2 - gap * (n - 1) - 16) / n);
    const cards: UiNode[] = [];
    for (let i = 0; i < raid.packSlots; i++) {
      const it = raid.pack[i];
      if (it === undefined) cards.push(emptySlot(cw, `背包 ${i + 1}`, '空', `pack-${i}`));
      else {
        const sealable = ANOMALIES[it.id].sealable;
        cards.push(
          anomalyCard({
            id: it.id,
            known: known.has(it.id),
            width: cw,
            key: `pack-${it.uid}`,
            nodeId: `pack-${i}`,
            onTap: () => this.hooks.seal(i),
            footer: label(`[${i + 1}] ${sealable ? '放进隔离箱' : '不肯进箱'} · [Shift+${i + 1}] 丢下`, 10, UI.inkDim, 700),
          }),
        );
      }
    }
    for (let i = 0; i < raid.caseSlots; i++) {
      const it = raid.sealed[i];
      const key = i === 0 ? 'Z' : 'X';
      if (it === undefined) cards.push(emptySlot(cw, `隔离箱 ${i + 1}`, '箱里的奇物：增益和规程都停摆，阵亡也带得回', `case-${i}`));
      else cards.push(anomalyCard({ id: it.id, known: known.has(it.id), width: cw, dim: true, key: `case-${it.uid}`, nodeId: `case-${i}`, onTap: () => this.hooks.unseal(i), tag: { text: '隔离中', color: UI.accent }, footer: label(`[${key}] 取回背包`, 10, UI.inkDim, 700) }));
    }
    const deck = row({ layout: { inset: { left: pad, right: pad, bottom: pad }, gap, justify: 'center', align: 'end' } }, cards);

    const promptNode =
      prompt === ''
        ? null
        : col({ look: { ...PANEL, fill: UI.panelSoft }, layout: { inset: { left: (W - 520) / 2, bottom: 236 }, width: 520, padding: [8, 14], gap: 6, align: 'center' } }, [
            row({ layout: { gap: 10, align: 'center' } }, [label(prompt, 14, UI.ink, 700), ...(showBar ? [glyphs(this.progressText, { font: mono(14, 700), color: UI.accent, reserve: 5 })] : [])]),
            ...(showBar ? [bar(this.progress, { id: 'hud-progress', fill: UI.accent, back: UI.barBack, radius: 4, layout: { width: 480, height: 8 } })] : []),
          ]);

    const toastColor = this.toastKind === 'bad' ? UI.bad : this.toastKind === 'warn' ? UI.warn : this.toastKind === 'good' ? UI.good : UI.ink;
    const toastNode =
      toast === ''
        ? null
        : box({ id: 'hud-toast', look: { ...PANEL, border: { width: 1, color: toastColor } }, layout: { inset: { left: (W - 640) / 2, top: pad }, width: 640, padding: [9, 16], align: 'center' }, transition: { opacity: 0.15 } }, [para(toast, 14.5, toastColor)]);

    const hint = box({ layout: { inset: { left: pad, bottom: 4 } } }, [label('WASD 移动 · 鼠标瞄准 / 左键开火 · 空格冲刺 · E 交互（站定按住）· R 换弹 · Q 急救针 · G 诱饵 · 1–4 封箱 · Shift+1–4 丢下 · Z/X 取回', 9.5, UI.inkDim)]);

    const veil = box({ hidden: this.veilHidden, look: { fill: [0.3, 0.7, 1, 0.16] }, layout: { inset: { left: 0, top: 0, right: 0, bottom: 0 }, padding: [150, 0], align: 'center' } }, [label('冻  结', 40, [0.75, 0.92, 1, 0.95], 800), label('别停步——动不了、开不了枪，等它化开', 14, [0.75, 0.92, 1, 0.9], 700)]);

    return box({ layout: { width: W, height: this.height } }, [veil, vitals, status, nav, deck, hint, ...(promptNode ? [promptNode] : []), ...(toastNode ? [toastNode] : [])]);
  }
}

void f;
