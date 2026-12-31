import { describe, expect, it } from 'vitest';
import { BackdropClick, wrapFocus } from '@/ui/tool/backdrop';

describe('Klick neben ein Fenster', () => {
  const click = (pressed: boolean, released: boolean) => {
    const backdrop = new BackdropClick();
    backdrop.press(pressed);
    backdrop.release(released);
    // Der Browser meldet den Klick am gemeinsamen Vorfahren, also immer am Hintergrund.
    return backdrop.take(true);
  };

  it('gilt nur, wenn Drücken und Loslassen auf dem Hintergrund lagen', () => {
    expect(click(true, true)).toBe(true);
    expect(click(false, true), 'Text markiert und draußen losgelassen').toBe(false);
    expect(click(true, false), 'draußen gedrückt und im Fenster losgelassen').toBe(false);
  });

  it('gilt einmal, und nicht für einen Klick im Fenster', () => {
    const backdrop = new BackdropClick();
    backdrop.press(true);
    backdrop.release(true);
    expect(backdrop.take(false)).toBe(false);
    expect(backdrop.take(true)).toBe(false);
  });
});

describe('Der Fokus bleibt im Fenster', () => {
  it('springt nur am Rand, sonst macht es der Browser', () => {
    expect(wrapFocus(3, 1, false)).toBeNull();
    expect(wrapFocus(3, 2, false)).toBe(0);
    expect(wrapFocus(3, 0, true)).toBe(2);
    expect(wrapFocus(3, 0, false)).toBeNull();
  });

  it('holt ihn von außen herein', () => {
    expect(wrapFocus(3, -1, false)).toBe(0);
    expect(wrapFocus(3, -1, true)).toBe(2);
    expect(wrapFocus(0, -1, false)).toBeNull();
  });
});
