export const BYPASS_USER_IDS = new Set(["770459337835282453"]);

export interface PermissionContext {
  userId: string;
  hasManageGuild: boolean;
  hasAdministrator: boolean;
  hasManageChannels: boolean;
  memberRoleIds: readonly string[];
  managerRoleId: string | null;
}

export function isBypassUser(userId: string): boolean {
  return BYPASS_USER_IDS.has(userId);
}

export function hasConfiguredManagerRole(
  memberRoleIds: readonly string[],
  managerRoleId: string | null | undefined,
): boolean {
  if (!managerRoleId) return false;
  return memberRoleIds.includes(managerRoleId);
}

export function canUseServerAdminCommand(
  ctx: Pick<PermissionContext, "userId" | "hasManageGuild">,
): boolean {
  return isBypassUser(ctx.userId) || ctx.hasManageGuild;
}

export function canUseTournamentCommand(
  ctx: Pick<
    PermissionContext,
    "userId" | "hasManageGuild" | "memberRoleIds" | "managerRoleId"
  >,
): boolean {
  return (
    canUseServerAdminCommand(ctx) ||
    hasConfiguredManagerRole(ctx.memberRoleIds, ctx.managerRoleId)
  );
}

export function canUseDisqualifyCommand(
  ctx: Pick<
    PermissionContext,
    | "userId"
    | "hasAdministrator"
    | "hasManageChannels"
    | "memberRoleIds"
    | "managerRoleId"
  >,
): boolean {
  return (
    isBypassUser(ctx.userId) ||
    ctx.hasAdministrator ||
    ctx.hasManageChannels ||
    hasConfiguredManagerRole(ctx.memberRoleIds, ctx.managerRoleId)
  );
}

export function validateManagerRoleSelection(
  roleId: string,
  guildId: string,
  managed: boolean,
  roleName: string,
): { ok: true } | { ok: false; reason: string } {
  if (roleId === guildId) {
    return {
      ok: false,
      reason: "Cannot set **@everyone** as the tournament manager role.",
    };
  }

  if (managed) {
    return {
      ok: false,
      reason: `Cannot set **${roleName}** because it is managed by an integration or bot.`,
    };
  }

  return { ok: true };
}
