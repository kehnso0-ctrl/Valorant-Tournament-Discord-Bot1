export const MAX_MASS_GRANT_USERS = 50;

const USER_TOKEN_RE = /(?:<@!?(\d+)>|(?<![\d@&#:])(\d{17,20})(?!\d))/g;

export function extractUserIds(input: string): string[] {
  const ids: string[] = [];
  const seen = new Set<string>();

  for (const match of input.matchAll(USER_TOKEN_RE)) {
    const id = match[1] ?? match[2];
    if (id && !seen.has(id)) {
      seen.add(id);
      ids.push(id);
    }
  }

  return ids;
}

export interface RoleGrantValidationInput {
  roleId: string;
  guildId: string;
  roleName: string;
  managed: boolean;
  rolePosition: number;
  botHasManageRoles: boolean;
  botHighestPosition: number;
  callerIsOwnerOrBypass: boolean;
  callerHighestPosition: number;
}

export type RoleGrantValidationResult =
  | { ok: true }
  | { ok: false; reason: string };

export function validateRoleForMassGrant(
  input: RoleGrantValidationInput,
): RoleGrantValidationResult {
  if (!input.botHasManageRoles) {
    return {
      ok: false,
      reason: "I need the **Manage Roles** permission to grant roles.",
    };
  }

  if (input.roleId === input.guildId) {
    return {
      ok: false,
      reason: "Cannot grant the **@everyone** role.",
    };
  }

  if (input.managed) {
    return {
      ok: false,
      reason: `Cannot grant **${input.roleName}** because it is managed by an integration or boost.`,
    };
  }

  if (input.botHighestPosition <= input.rolePosition) {
    return {
      ok: false,
      reason: `I cannot grant **${input.roleName}** because it is at or above my highest role in Server Settings → Roles.`,
    };
  }

  if (
    !input.callerIsOwnerOrBypass &&
    input.callerHighestPosition <= input.rolePosition
  ) {
    return {
      ok: false,
      reason: `You cannot grant **${input.roleName}** because it is at or above your highest role.`,
    };
  }

  return { ok: true };
}

export function formatMassGrantListField(
  entries: readonly string[],
  emptyLabel: string,
  separator: string = ", ",
  maxLength: number = 1024,
): string {
  if (entries.length === 0) return emptyLabel;

  const full = entries.join(separator);
  if (full.length <= maxLength) return full;

  const included: string[] = [];
  for (let index = 0; index < entries.length; index += 1) {
    const remaining = entries.length - index;
    const suffix = `${included.length > 0 ? "\n" : ""}...and ${remaining} more`;
    const candidate =
      (included.length > 0 ? `${included.join(separator)}${separator}` : "") +
      entries[index];
    const nextRemaining = entries.length - (index + 1);
    const nextSuffix =
      nextRemaining > 0 ? `\n...and ${nextRemaining} more` : "";

    if (candidate.length + nextSuffix.length > maxLength) {
      if (included.length === 0) {
        return `...and ${entries.length} users`.slice(0, maxLength);
      }
      return `${included.join(separator)}${suffix}`;
    }

    included.push(entries[index]);
  }

  return included.join(separator);
}
