import { describe, expect, it } from 'vitest';
import { ShortcutManager, type GlobalShortcutLike } from '../../src/main/shortcut';

class FakeGlobalShortcut implements GlobalShortcutLike {
  taken = new Set<string>();
  registered = new Set<string>();
  register(a: string) {
    if (this.taken.has(a)) return false;
    this.registered.add(a);
    return true;
  }
  unregister(a: string) {
    this.registered.delete(a);
  }
}

describe('ShortcutManager', () => {
  it('registers the default shortcut', () => {
    const gs = new FakeGlobalShortcut();
    const m = new ShortcutManager(gs, () => {});
    expect(m.apply('CommandOrControl+Shift+Space')).toEqual({ accelerator: 'CommandOrControl+Shift+Space', registered: true, error: null });
  });

  it('makes a startup registration failure visible, then recovers with another shortcut', () => {
    const gs = new FakeGlobalShortcut();
    gs.taken.add('CommandOrControl+Shift+Space');
    const m = new ShortcutManager(gs, () => {});
    const failed = m.apply('CommandOrControl+Shift+Space');
    expect(failed.registered).toBe(false);
    expect(failed.error).toMatch(/Could not register/);
    const fixed = m.apply('CommandOrControl+Alt+S');
    expect(fixed).toEqual({ accelerator: 'CommandOrControl+Alt+S', registered: true, error: null });
    expect(gs.registered.has('CommandOrControl+Alt+S')).toBe(true);
  });

  it('keeps the previous working shortcut when a new one fails', () => {
    const gs = new FakeGlobalShortcut();
    const m = new ShortcutManager(gs, () => {});
    m.apply('CommandOrControl+Shift+Space');
    gs.taken.add('CommandOrControl+Shift+K');
    const s = m.apply('CommandOrControl+Shift+K');
    expect(s.registered).toBe(true);
    expect(s.accelerator).toBe('CommandOrControl+Shift+Space');
    expect(s.error).toMatch(/Kept CommandOrControl\+Shift\+Space/);
    expect(gs.registered.has('CommandOrControl+Shift+Space')).toBe(true);
  });

  it('rejects syntactically invalid accelerators without touching registration', () => {
    const gs = new FakeGlobalShortcut();
    const m = new ShortcutManager(gs, () => {});
    m.apply('CommandOrControl+Shift+Space');
    expect(m.apply('Space').error).toMatch(/not a valid shortcut/);
    expect(gs.registered.has('CommandOrControl+Shift+Space')).toBe(true);
  });

  it('treats a throwing register call as a failure', () => {
    const m = new ShortcutManager({ register: () => { throw new Error('bad'); }, unregister: () => {} }, () => {});
    expect(m.apply('CommandOrControl+Shift+Space').registered).toBe(false);
  });
});
