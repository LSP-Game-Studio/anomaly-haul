// 局外界面的换语言按钮：另一种语言是哪个；入口给了 language 才有按钮，按下去切到另一种；加了按钮别的控件不挪地方。
import { setLanguage } from '@dream/i18n';
import { createUi, fixedMeasure } from '@dream/ui';
import type { Ui } from '@dream/ui';
import { loadMeta } from '@haul/kernel';
import { afterEach, describe, expect, it } from 'vitest';
import { Screens, otherLanguage } from './screens';
import type { LanguageSwitch } from './screens';

function screens(language: LanguageSwitch | null): { ui: Ui; s: Screens } {
  const ui = createUi({ measure: fixedMeasure, glyphs: '0123456789', sprites: {} });
  ui.resize(1600, 900, 1.25);
  const s = new Screens(ui, { start: () => {}, buy: () => {}, tab: () => {}, language });
  s.resize(1600, 900, 1.25);
  s.render(loadMeta(null), null);
  ui.draw();
  return { ui, s };
}

function tap(ui: Ui, id: string): void {
  const p = ui.find(id)!;
  const x = p.x + p.width / 2;
  const y = p.y + p.height / 2;
  ui.pointer({ type: 'down', id: 1, x, y, device: 'mouse', time: 0 });
  ui.pointer({ type: 'up', id: 1, x, y, device: 'mouse', time: 0.05 });
}

afterEach(() => setLanguage('zh'));

describe('otherLanguage', () => {
  it('两种语言互换', () => {
    expect(otherLanguage('zh', ['zh', 'en'])).toBe('en');
    expect(otherLanguage('en', ['zh', 'en'])).toBe('zh');
  });
  it('不在表里的语言给第一种不同于它的', () => {
    expect(otherLanguage('fr', ['zh', 'en'])).toBe('zh');
  });
});

describe('局外的换语言按钮', () => {
  it('入口不给 language 就没有按钮', () => {
    const { ui } = screens(null);
    expect(ui.find('lang-switch')).toBeNull();
    expect(ui.find('start-raid')).not.toBeNull();
  });

  it('按下去切到另一种语言', () => {
    const picked: string[] = [];
    const { ui } = screens({ next: 'en', go: (l) => picked.push(l) });
    const p = ui.find('lang-switch');
    expect(p).not.toBeNull();
    expect(p!.visible).toBe(true);
    tap(ui, 'lang-switch');
    expect(picked).toEqual(['en']);
  });

  it('加了按钮，别的控件位置和大小都不变', () => {
    const before = screens(null).ui;
    const after = screens({ next: 'en', go: () => {} }).ui;
    for (const id of ['start-raid', 'tab-brief', 'tab-codex', 'tab-armory', 'meta-cash']) {
      const a = before.find(id)!;
      const b = after.find(id)!;
      expect([b.x, b.y, b.width, b.height], id).toEqual([a.x, a.y, a.width, a.height]);
    }
    // 按钮在"潜入"左边，同一排，不和它重叠
    const lang = after.find('lang-switch')!;
    const start = after.find('start-raid')!;
    expect(lang.x + lang.width).toBeLessThanOrEqual(start.x);
    expect(lang.y).toBeGreaterThan(start.y);
    expect(lang.y + lang.height).toBeLessThan(start.y + start.height);
  });
});
