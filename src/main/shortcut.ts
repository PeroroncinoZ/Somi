import { Accelerator, type ShortcutStatus } from '../shared/schemas';

export interface GlobalShortcutLike {
  register(accelerator: string, callback: () => void): boolean;
  unregister(accelerator: string): void;
}

/**
 * Registers the global show/hide shortcut and reports failure visibly. A
 * failed registration keeps the previous working shortcut when there was one,
 * so the user is never left without a way back.
 */
export class ShortcutManager {
  private current: string | null = null;
  private status: ShortcutStatus = { accelerator: '', registered: false, error: null };

  constructor(
    private readonly gs: GlobalShortcutLike,
    private readonly onTrigger: () => void,
  ) {}

  get state(): ShortcutStatus {
    return this.status;
  }

  apply(accelerator: string): ShortcutStatus {
    const valid = Accelerator.safeParse(accelerator);
    if (!valid.success) {
      this.status = { accelerator, registered: this.current !== null, error: `"${accelerator}" is not a valid shortcut.` };
      return this.status;
    }
    if (accelerator === this.current) return this.status;
    const previous = this.current;
    if (previous) this.gs.unregister(previous);
    let ok: boolean;
    try {
      ok = this.gs.register(accelerator, this.onTrigger);
    } catch {
      ok = false;
    }
    if (ok) {
      this.current = accelerator;
      this.status = { accelerator, registered: true, error: null };
      return this.status;
    }
    // Restore the previous shortcut if the new one could not be registered.
    let restored = false;
    if (previous) {
      try {
        restored = this.gs.register(previous, this.onTrigger);
      } catch {
        restored = false;
      }
    }
    this.current = restored ? previous : null;
    this.status = {
      accelerator: restored && previous ? previous : accelerator,
      registered: restored,
      error:
        `Could not register ${accelerator}; another app or the system may be using it. ` +
        (restored ? `Kept ${previous}.` : 'Choose a different shortcut in Settings. The menu bar still works.'),
    };
    return this.status;
  }

  dispose(): void {
    if (this.current) this.gs.unregister(this.current);
    this.current = null;
  }
}
