import type { Db } from '../storage/database';

export type GrantCheck = { ok: true; grantIds: string[] } | { ok: false; reason: string };

/**
 * Permission gate (separate from planner and scheduler). A write may proceed
 * only under an unrevoked, unexpired grant whose tool scope covers the
 * capability and whose task scope matches. Grants are created by the runtime
 * from user requests, never by model output or retrieved content.
 */
export function checkGrant(db: Db, taskId: string, capability: string, now: Date, resourceScope?: string, opts: { userApprovalOnly?: boolean } = {}): GrantCheck {
  const rows = db
    .prepare(
      `SELECT id, task_id, source, tool_scope, resource_scope, valid_until FROM grants
       WHERE (task_id = ? OR task_id IS NULL) AND revoked_at IS NULL`,
    )
    .all(taskId) as { id: string; task_id: string | null; source: string; tool_scope: string; resource_scope: string; valid_until: string | null }[];
  const nowIso = now.toISOString();
  const matching = rows.filter((g) => {
    if (g.valid_until && g.valid_until <= nowIso) return false;
    // Money actions (D-075): only the user's own approval of this very task counts, never a policy grant.
    if (opts.userApprovalOnly && (g.source !== 'user_approval' || g.task_id !== taskId)) return false;
    // A step that names its resource needs a grant for exactly that resource, so one step's grant
    // can't authorize another step's write in the same task (D-046: Sera's read-only lookup vs Seori's event).
    if (resourceScope !== undefined && g.resource_scope !== resourceScope) return false;
    const scopes = JSON.parse(g.tool_scope) as string[];
    return scopes.includes(capability);
  });
  if (matching.length === 0) {
    return { ok: false, reason: `No active permission covers ${capability} for this task.` };
  }
  return { ok: true, grantIds: matching.map((g) => g.id) };
}
