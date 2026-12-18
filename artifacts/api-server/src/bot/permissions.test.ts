import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  canUseDisqualifyCommand,
  canUseServerAdminCommand,
  canUseTournamentCommand,
  hasConfiguredManagerRole,
  validateManagerRoleSelection,
} from "./permissions";

describe("tournament manager role permissions", () => {
  it("grants tournament and disqualify commands to members with the configured manager role", () => {
    const ctx = {
      userId: "user-123",
      hasManageGuild: false,
      hasAdministrator: false,
      hasManageChannels: false,
      memberRoleIds: ["role-member", "role-manager"],
      managerRoleId: "role-manager",
    };

    assert.equal(hasConfiguredManagerRole(ctx.memberRoleIds, ctx.managerRoleId), true);
    assert.equal(canUseTournamentCommand(ctx), true);
    assert.equal(canUseDisqualifyCommand(ctx), true);
    assert.equal(canUseServerAdminCommand(ctx), false);
  });

  it("denies tournament and disqualify commands when member lacks permissions and manager role", () => {
    const ctx = {
      userId: "user-456",
      hasManageGuild: false,
      hasAdministrator: false,
      hasManageChannels: false,
      memberRoleIds: ["role-member"],
      managerRoleId: "role-manager",
    };

    assert.equal(canUseTournamentCommand(ctx), false);
    assert.equal(canUseDisqualifyCommand(ctx), false);
    assert.equal(canUseServerAdminCommand(ctx), false);
  });

  it("allows Manage Server and bypass users regardless of configured manager role", () => {
    assert.equal(
      canUseTournamentCommand({
        userId: "user-789",
        hasManageGuild: true,
        memberRoleIds: [],
        managerRoleId: null,
      }),
      true,
    );
    assert.equal(
      canUseServerAdminCommand({
        userId: "770459337835282453",
        hasManageGuild: false,
      }),
      true,
    );
    assert.equal(
      canUseTournamentCommand({
        userId: "770459337835282453",
        hasManageGuild: false,
        memberRoleIds: [],
        managerRoleId: null,
      }),
      true,
    );
  });
});

describe("validateManagerRoleSelection", () => {
  it("rejects @everyone and managed roles while allowing standard roles", () => {
    assert.deepEqual(
      validateManagerRoleSelection("guild-1", "guild-1", false, "@everyone"),
      {
        ok: false,
        reason: "Cannot set **@everyone** as the tournament manager role.",
      },
    );
    assert.deepEqual(
      validateManagerRoleSelection("role-bot", "guild-1", true, "Bot Role"),
      {
        ok: false,
        reason:
          "Cannot set **Bot Role** because it is managed by an integration or bot.",
      },
    );
    assert.deepEqual(
      validateManagerRoleSelection("role-to", "guild-1", false, "TO"),
      { ok: true },
    );
  });
});
