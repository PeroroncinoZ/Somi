import { z } from 'zod';

/**
 * Electron accelerator syntax, restricted to printable modifier+key combos.
 * Registration success is still checked at runtime by the shortcut manager.
 */
export const Accelerator = z
  .string()
  .max(64)
  .regex(
    /^((CommandOrControl|CmdOrCtrl|Command|Cmd|Control|Ctrl|Alt|Option|Shift|Super|Meta)\+)+([A-Z0-9]|F([1-9]|1[0-9]|2[0-4])|Space|Tab|Enter|Escape|Up|Down|Left|Right|Plus|[`\-=[\];',./\\])$/,
    'expected an accelerator such as CommandOrControl+Shift+Space',
  );
