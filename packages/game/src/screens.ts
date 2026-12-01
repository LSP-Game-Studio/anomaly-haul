// 局外的界面：一块全屏的面板，三页——简报（第一次是任务说明，之后是上一局的账单）、图鉴（带出去过的奇物规程解封）、军械库。
// 右下角"潜入"开下一局。都是 @dream/ui 的树；数据（局外存档、上一局的账单）变了才重建。
import { box, col, row } from '@dream/ui';
import type { Rgba, Ui, UiNode } from '@dream/ui';
import { ANOMALIES, ANOMALY_IDS, CODEX_BONUS, EXFIL_NAME, EXFIL_NOTE, GEAR, canBuy, haulValue } from '@haul/kernel';
import type { Debrief, ExfilId, GearId, Meta, RaidResult } from '@haul/kernel';
import { ENEMIES } from '@haul/kernel';
import { UI } from './look';
import { CARD, PANEL, anomalyCard, button, label, money, para } from './uikit';

export type Tab = 'brief' | 'codex' | 'armory';

export interface ScreenHooks {
  start(): void;
  buy(id: GearId): void;
  tab(t: Tab): void;
}

export interface LastRaid {
  result: RaidResult;
  debrief: Debrief;
  kills: number;
}

const CAUSE: Record<string, string> = {
  chalice: '被嗜血圣杯喝干',
  purse: '被饥饿钱袋吃掉',
  core: '过载核芯熔毁',
  homing: '归巢信标炸开',
  eye: '天罚',
  prism: '被自己弹回来的子弹打中',
  echo: '伤害的回声',
  unknown: '放弃了行动',
};
function causeText(c: string | null): string {
  if (c === null) return '';
  if (c in ENEMIES) return `倒在${ENEMIES[c as keyof typeof ENEMIES].name}的枪下`;
  return CAUSE[c] ?? c;
}

export class Screens {
  tab: Tab = 'brief';
  private width = 1280;
  private height = 720;

  constructor(
    readonly ui: Ui,
    private readonly hooks: ScreenHooks,
  ) {}

  resize(width: number, height: number, scale: number): void {
    this.width = width / scale;
    this.height = height / scale;
  }

  render(meta: Meta, last: LastRaid | null): void {
    this.ui.render(this.tree(meta, last));
  }

  private tree(meta: Meta, last: LastRaid | null): UiNode {
    const W = this.width;
    const H = this.height;
    const pad = 22;
    const inner = Math.min(1236, W - pad * 2);
    const tabBtn = (t: Tab, caption: string): UiNode =>
      box(
        {
          id: `tab-${t}`,
          onTap: () => this.hooks.tab(t),
          look: { fill: this.tab === t ? UI.primary : UI.button, radius: 8, border: { width: 1, color: this.tab === t ? UI.accent : UI.cardEdge } },
          states: { hover: { fill: this.tab === t ? UI.primaryHover : UI.buttonHover } },
          layout: { padding: [0, 18], height: 36, justify: 'center', align: 'center' },
        },
        [label(caption, 14.5, UI.ink, 700)],
      );
    const header = row({ layout: { gap: 14, align: 'center' } }, [
      col({ layout: { gap: 2 } }, [label('异常回收局', 26, UI.ink, 800), label('SECTOR-09 · 活体奇物回收行动', 12, UI.inkSoft, 700)]),
      box({ layout: { grow: 1 } }),
      tabBtn('brief', last ? '行动结算' : '任务简报'),
      tabBtn('codex', `绝密图鉴 ${meta.codex.length}/${ANOMALY_IDS.length}`),
      tabBtn('armory', '军械库'),
      box({ layout: { width: 12 } }),
      col({ look: CARD, layout: { padding: [6, 14], gap: 1, align: 'end' } }, [label('经费', 10.5, UI.inkSoft, 700), label(money(meta.cash), 18, UI.warn, 800, { id: 'meta-cash' })]),
    ]);

    const body = this.tab === 'codex' ? this.codex(meta, inner) : this.tab === 'armory' ? this.armory(meta, inner) : last ? this.debrief(meta, last, inner) : this.briefing(inner);

    const footer = row({ layout: { gap: 14, align: 'center' } }, [
      para(`第 ${meta.raids + 1} 次潜入 · 已撤离 ${meta.extractions} 次 · 阵亡 ${meta.deaths} 次${meta.gear.length > 0 ? ` · 起装：${meta.gear.map((g) => GEAR.find((x) => x.id === g)!.name).join('、')}` : ''}`, 12, UI.inkSoft),
      box({ layout: { grow: 1 } }),
      button('start-raid', '潜入  ▶  Enter', () => this.hooks.start(), { primary: true, size: 18, height: 52, width: 230 }),
    ]);

    return box({ look: { fill: UI.veil }, layout: { width: W, height: H, align: 'center' } }, [col({ layout: { width: inner, height: H, padding: [pad, 0], gap: 14 } }, [header, box({ layout: { grow: 1 } }, [body]), footer])]);
  }

  private briefing(W: number): UiNode {
    const colW = (W - 16) / 2;
    const line = (head: string, text: string, color: Rgba = UI.accent): UiNode => row({ layout: { gap: 10 } }, [box({ layout: { width: 86 } }, [label(head, 13, color, 800)]), box({ layout: { width: colW - 130 } }, [para(text, 13, UI.ink)])]);
    return row({ layout: { gap: 16 } }, [
      col({ look: PANEL, layout: { width: colW, padding: [16, 18], gap: 11 } }, [
        label('这一趟怎么打', 17, UI.ink, 800),
        line('你带什么', '一把配枪、一次冲刺、两支急救针。没有别的装备——你的战斗力全在路上捡。'),
        line('捡什么', '收容舱里的活体奇物。背上就生效：每件一个增益，外加一条必须守的收容规程。', UI.good),
        line('规程', '没带出去过的奇物，规程是 [数据删除]：背上才知道它要你怎样，带出去才写进图鉴。', UI.bad),
        line('隔离箱', '放进去的奇物增益和规程一起停摆，阵亡也带得回来。只有一格，放哪件自己掂量。'),
        line('越值钱越要命', '外围是稳态奇物，金库是灾级。开灾级的舱，回收队立刻出发；身上背得越多，要同时守的规程越多。', UI.warn),
        line('阵亡', '背包里的全丢，只留隔离箱。局里捡的现金也只有撤离了才算数。', UI.bad),
      ]),
      col({ layout: { width: colW, gap: 12 } }, [
        col({ look: PANEL, layout: { padding: [14, 18], gap: 8 } }, [
          label('三条出路', 17, UI.ink, 800),
          ...(['heli', 'elevator', 'zipline'] as ExfilId[]).map((id) => row({ layout: { gap: 10 } }, [box({ layout: { width: 96 } }, [label(EXFIL_NAME[id], 13, id === 'heli' ? UI.good : id === 'elevator' ? UI.accent : UI.warn, 800)]), box({ layout: { width: colW - 150 } }, [para(EXFIL_NOTE[id], 12.5, UI.ink)])])),
        ]),
        col({ look: PANEL, layout: { padding: [14, 18], gap: 7 } }, [
          label('操作', 17, UI.ink, 800),
          para('WASD 移动 · 鼠标瞄准、左键开火 · 空格冲刺（带无敌）· R 换弹 · Q 急救针', 12.5, UI.ink),
          para('E 交互：开舱、开箱、拉闸、滑索都要站定按住；地上的奇物一按就捡', 12.5, UI.ink),
          para('1–4 把背包里那一件放进隔离箱 · Shift+1–4 丢在地上 · Z / X 从隔离箱取回', 12.5, UI.ink),
          para('敌人出手前地上有红线——线填满的那一刻开火，最后一小段不再跟人，横着走或冲刺就躲得掉。', 12.5, UI.warn),
        ]),
      ]),
    ]);
  }

  private debrief(meta: Meta, last: LastRaid, W: number): UiNode {
    const r = last.result;
    const d = last.debrief;
    const ok = r.extracted;
    const time = `${Math.floor(r.time / 60)}:${String(Math.floor(r.time % 60)).padStart(2, '0')}`;
    const leftW = Math.min(430, W * 0.36);
    const rightW = W - leftW - 16;
    const money2 = (name: string, v: number, color: Rgba = UI.ink): UiNode => row({ layout: { gap: 8, align: 'center' } }, [label(name, 13.5, UI.inkSoft, 700), box({ layout: { grow: 1 } }), label(money(v), 15, color, 800)]);
    const cardW = Math.min(300, (rightW - 28 - 16) / 3);
    const itemCards = (items: readonly { id: (typeof ANOMALY_IDS)[number]; uid: number }[], lost: boolean): UiNode[] =>
      items.map((it) => anomalyCard({ id: it.id, known: meta.codex.includes(it.id), width: cardW, key: `d-${it.uid}`, dim: lost, size: 11, tag: lost ? { text: '丢失', color: UI.bad } : d.unlocked.includes(it.id) ? { text: `新解封 +${money(CODEX_BONUS)}`, color: UI.good } : null }));
    return row({ layout: { gap: 16 } }, [
      col({ look: { ...PANEL, border: { width: 1, color: ok ? UI.good : UI.bad } }, layout: { width: leftW, padding: [16, 18], gap: 10 } }, [
        label(ok ? '撤离成功' : '行动失败', 26, ok ? UI.good : UI.bad, 800, { id: 'debrief-title' }),
        para(ok ? `经${EXFIL_NAME[r.exfil!]}离开 · 用时 ${time} · 击杀 ${last.kills}` : `${causeText(r.cause)} · 撑了 ${time} · 击杀 ${last.kills}`, 13, UI.ink),
        box({ look: { fill: UI.panelEdge }, layout: { height: 1 } }),
        money2('奇物变现', d.haul, UI.warn),
        money2('局内现金', d.cash, UI.good),
        money2(`科研奖金（新解封 ${d.unlocked.length} 份）`, d.research, UI.accent),
        box({ look: { fill: UI.panelEdge }, layout: { height: 1 } }),
        row({ layout: { gap: 8, align: 'center' } }, [label('入账', 16, UI.ink, 800), box({ layout: { grow: 1 } }), label(money(d.total), 24, UI.warn, 800, { id: 'debrief-total' })]),
        ...(ok ? [] : [para('背包里的东西和局里的现金都没了，只有隔离箱带了回来。', 12, UI.inkSoft)]),
        ...(r.exfil === 'zipline' && r.lost.length > 0 ? [para('滑索只带得走隔离箱和最值钱的 2 件，其余的留在了金库。', 12, UI.inkSoft)] : []),
      ]),
      col({ look: PANEL, layout: { width: rightW, padding: [14, 14], gap: 10 } }, [
        label(`带出来的（${r.kept.length} 件，${money(haulValue(r.kept))}）`, 15, UI.ink, 800),
        r.kept.length > 0 ? row({ layout: { gap: 8 } }, itemCards(r.kept.slice(0, 3), false)) : para(ok ? '空着手出来的。' : '隔离箱是空的。', 13, UI.inkSoft),
        ...(r.kept.length > 3 ? [row({ layout: { gap: 8 } }, itemCards(r.kept.slice(3, 6), false))] : []),
        ...(r.lost.length > 0 ? [label(`没带出来的（${r.lost.length} 件，${money(haulValue(r.lost))}）`, 15, UI.bad, 800), row({ layout: { gap: 8 } }, itemCards(r.lost.slice(0, 3), true))] : []),
      ]),
    ]);
  }

  private codex(meta: Meta, W: number): UiNode {
    const cols = 4;
    const gap = 8;
    const cw = (W - gap * (cols - 1)) / cols;
    const ids = [...ANOMALY_IDS].sort((a, b) => ANOMALIES[a].value - ANOMALIES[b].value);
    const rows: UiNode[] = [];
    for (let i = 0; i < ids.length; i += cols) {
      rows.push(row({ layout: { gap } }, ids.slice(i, i + cols).map((id) => anomalyCard({ id, known: meta.codex.includes(id), width: cw, size: 10.5, key: `c-${id}`, nodeId: `codex-${id}`, dim: !meta.codex.includes(id) }))));
    }
    return col({ layout: { gap } }, [para(`带出去过的奇物，规程才写得进图鉴（每份第一次带出发 ${money(CODEX_BONUS)} 科研奖金）。没解封的只有一句残片——想知道它要你守什么，背上试试。`, 12.5, UI.inkSoft), ...rows]);
  }

  private armory(meta: Meta, W: number): UiNode {
    return col({ layout: { gap: 10, width: Math.min(W, 900) } }, [
      para('军械库只卖"多一种选择"：多一格、多一只箱、多一条路。没有任何东西能让诅咒打折。', 12.5, UI.inkSoft),
      ...GEAR.map((g) => {
        const state = canBuy(meta, g.id);
        const caption = state === 'owned' ? '已装备' : state === 'codex' ? `需解封 ${g.codex} 份图鉴` : state === 'cash' ? `经费不足 ${money(g.cost)}` : `购买 ${money(g.cost)}`;
        return row({ key: g.id, look: { ...PANEL, border: { width: 1, color: state === 'owned' ? UI.good : UI.panelEdge } }, layout: { padding: [12, 16], gap: 14, align: 'center' } }, [
          col({ layout: { gap: 4, grow: 1 } }, [label(g.name, 16, state === 'owned' ? UI.good : UI.ink, 800), para(g.desc, 12.5, UI.inkSoft)]),
          button(`buy-${g.id}`, caption, () => this.hooks.buy(g.id), { disabled: state !== 'ok', primary: state === 'ok', width: 210 }),
        ]);
      }),
    ]);
  }
}
