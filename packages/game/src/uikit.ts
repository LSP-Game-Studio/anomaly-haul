// 界面的小零件：字体、按钮、面板的外观、奇物卡。局内的 HUD 和局外的各屏都用它们搭（@dream/ui 的树，显卡画，整页没有 DOM）。
import { isSourceLanguage, t } from '@dream/i18n';
import { box, col, row, text } from '@dream/ui';
import type { Font, Look, Rgba, UiNode } from '@dream/ui';
import { ANOMALIES, TIER_LABEL } from '@haul/kernel';
import type { AnomalyId } from '@haul/kernel';
import { FONT, MONO, TIER_LOOK, UI } from './look';

export const f = (size: number, weight = 400): Font => ({ family: FONT, size, weight });
export const mono = (size: number, weight = 600): Font => ({ family: MONO, size, weight });

/** glyphs 节点能用的字（每帧在变的读数） */
export const GLYPHS = '0123456789$,.:/%+-×sm ↑↗→↘↓↙←↖';

export const PANEL: Look = { fill: UI.panel, radius: 10, border: { width: 1, color: UI.panelEdge } };
export const CARD: Look = { fill: UI.card, radius: 8, border: { width: 1, color: UI.cardEdge } };

export const money = (n: number): string => `$${Math.round(n).toLocaleString('en-US')}`;

export function label(content: string, size: number, color: Rgba = UI.ink, weight = 400, extra: Partial<Parameters<typeof text>[1]> = {}): UiNode {
  return text(content, { font: f(size, weight), color, wrap: false, ...extra });
}

export function para(content: string, size: number, color: Rgba = UI.inkSoft, maxLines?: number): UiNode {
  return text(content, { font: f(size), color, wrap: true, ...(maxLines !== undefined ? { maxLines } : {}) });
}

export function button(id: string, caption: string, onTap: () => void, o: { primary?: boolean; disabled?: boolean; size?: number; width?: number; height?: number } = {}): UiNode {
  const base = o.primary ? UI.primary : UI.button;
  const size = o.size ?? 15;
  return box(
    {
      id,
      onTap,
      disabled: o.disabled === true,
      look: { fill: base, radius: 8, border: { width: 1, color: o.primary ? UI.accent : UI.cardEdge } },
      states: { hover: { fill: o.primary ? UI.primaryHover : UI.buttonHover }, press: { fill: o.primary ? UI.primaryPress : UI.buttonPress }, disabled: { fill: UI.disabled, border: { width: 1, color: UI.panelEdge } } },
      layout: { padding: [0, 16], height: o.height ?? 40, justify: 'center', align: 'center', ...(o.width !== undefined ? { width: o.width } : {}) },
    },
    [label(caption, size, o.disabled ? UI.inkDim : UI.ink, 700)],
  );
}

/** [数据删除] 的黑条 */
export function redacted(width: number, size: number): UiNode {
  return row({ layout: { gap: 6, align: 'center' } }, [box({ look: { fill: UI.redact, radius: 2, border: { width: 1, color: UI.cardEdge } }, layout: { width, height: size + 3 } }), label(t('[数据删除]'), size, UI.inkDim, 700)]);
}

export interface AnomalyCardOptions {
  id: AnomalyId;
  /** 规程解封了没有（带出去过） */
  known: boolean;
  width: number;
  /** 字的大小（卡的密度）：局内的小、图鉴的大 */
  size?: number;
  /** 卡脚的一行（按键提示、状态） */
  footer?: UiNode | null;
  /** 角标（"新解封""隔离箱"） */
  tag?: { text: string; color: Rgba } | null;
  dim?: boolean;
  key?: string;
  nodeId?: string;
  onTap?: () => void;
}

/** 一张奇物卡：编号、名字、身价、增益、规程（没解封的规程是黑条 + 残片提示） */
export function anomalyCard(o: AnomalyCardOptions): UiNode {
  const a = ANOMALIES[o.id];
  const tier = TIER_LOOK[a.tier];
  const s = o.size ?? 11.5;
  const inner = o.width - 20;
  const compactEn = !isSourceLanguage() && o.width < 220;
  const head = compactEn
    ? row({ layout: { gap: 4, align: 'center' } }, [
        label(t(a.name), s + 1, o.dim ? UI.inkSoft : UI.ink, 800),
        box({ layout: { grow: 1 } }),
        label(money(a.value), s, UI.warn, 700),
      ])
    : row({ layout: { gap: 6, align: 'center' } }, [
        text(a.code, { font: mono(s - 1), color: tier.ui, wrap: false }),
        label(t(a.name), s + 2.5, o.dim ? UI.inkSoft : UI.ink, 800),
        box({ layout: { grow: 1 } }),
        label(money(a.value), s + 0.5, UI.warn, 700),
      ]);
  const tierLine = row({ layout: { gap: compactEn ? 5 : 6, align: 'center' } }, [
    box({ look: { fill: tier.ui, radius: 3 }, layout: { width: 6, height: 6 } }),
    ...(compactEn ? [text(a.code, { font: mono(s - 1.5), color: tier.ui, wrap: false })] : []),
    label(t(TIER_LABEL[a.tier]), s - 1, tier.ui, 700),
    ...(o.tag ? [box({ look: { fill: [o.tag.color[0], o.tag.color[1], o.tag.color[2], 0.18], radius: 4, border: { width: 1, color: o.tag.color } }, layout: { padding: [1, 6] } }, [label(o.tag.text, s - 1.5, o.tag.color, 700)])] : []),
  ]);
  const boon = row({ layout: { gap: 5 } }, [label(t('益'), s - 0.5, UI.good, 800), box({ layout: { width: inner - 20 } }, [para(t(a.boon, a.vars), s, UI.ink, 3)])]);
  const rule = o.known
    ? row({ layout: { gap: 5 } }, [label(t('规'), s - 0.5, UI.bad, 800), box({ layout: { width: inner - 20 } }, [para(t(a.rule, a.vars), s, UI.warn, 4)])])
    : col({ layout: { gap: 3 } }, [row({ layout: { gap: 5, align: 'center' } }, [label(t('规'), s - 0.5, UI.bad, 800), redacted(Math.min(90, inner - 110), s)]), box({ layout: { width: inner } }, [para(t(a.hint), s - 1, UI.inkDim, 3)])]);
  return col(
    {
      ...(o.key !== undefined ? { key: o.key } : {}),
      ...(o.nodeId !== undefined ? { id: o.nodeId } : {}),
      ...(o.onTap !== undefined ? { onTap: o.onTap, states: { hover: { fill: UI.buttonHover } } } : {}),
      look: { ...CARD, border: { width: 1, color: [tier.ui[0], tier.ui[1], tier.ui[2], o.dim ? 0.25 : 0.6] } },
      layout: { width: o.width, padding: [8, 10], gap: 4 },
    },
    [head, tierLine, boon, rule, ...(o.footer ? [o.footer] : [])],
  );
}

/** 空的格子 */
export function emptySlot(width: number, caption: string, hint: string, key: string): UiNode {
  return col({ key, look: { fill: UI.panelSoft, radius: 8, border: { width: 1, color: UI.panelEdge } }, layout: { width, padding: [8, 10], gap: 4, minHeight: 64, justify: 'center', align: 'center' } }, [label(caption, 13, UI.inkDim, 700), label(hint, 10.5, UI.inkDim)]);
}
