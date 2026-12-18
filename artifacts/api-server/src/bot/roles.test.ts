import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  extractUserIds,
  formatMassGrantListField,
  validateRoleForMassGrant,
  type RoleGrantValidationInput,
} from "./roles";

function makeValidationInput(
  overrides: Partial<RoleGrantValidationInput> = {},
): RoleGrantValidationInput {
  return {
    roleId: "role-1",
    guildId: "guild-1",
    roleName: "Competitor",
    managed: false,
    rolePosition: 5,
    botHasManageRoles: true,
    botHighestPosition: 10,
    callerIsOwnerOrBypass: false,
    callerHighestPosition: 8,
    ...overrides,
  };
}

describe("extractUserIds", () => {
  it("parses mentions, nickname mentions, and standalone snowflake IDs without duplicates", () => {
    const input =
      "<@111111111111111111> <@!222222222222222222>, 333333333333333333 <@111111111111111111>";
    assert.deepEqual(extractUserIds(input), [
      "111111111111111111",
      "222222222222222222",
      "333333333333333333",
    ]);
  });

  it("ignores role mentions, channel mentions, timestamps, and short numbers", () => {
    const input =
      "Role <@&999999999999999999> channel <#888888888888888888> <t:176000000000000000:t> players: 42 and <@!123456789012345678>";
    assert.deepEqual(extractUserIds(input), ["123456789012345678"]);
  });
});

describe("validateRoleForMassGrant", () => {
  it("allows valid assignable roles below both bot and caller highest roles", () => {
    assert.deepEqual(validateRoleForMassGrant(makeValidationInput()), {
      ok: true,
    });
  });

  it("rejects @everyone, managed roles, and missing Manage Roles permission", () => {
    const missingPerm = validateRoleForMassGrant(
      makeValidationInput({ botHasManageRoles: false }),
    );
    assert.equal(missingPerm.ok, false);

    const everyone = validateRoleForMassGrant(
      makeValidationInput({ roleId: "guild-1", guildId: "guild-1" }),
    );
    assert.equal(everyone.ok, false);

    const managed = validateRoleForMassGrant(
      makeValidationInput({ managed: true }),
    );
    assert.equal(managed.ok, false);
  });

  it("rejects roles at or above bot or caller hierarchy unless caller is owner or bypass", () => {
    const aboveBot = validateRoleForMassGrant(
      makeValidationInput({ botHighestPosition: 5, rolePosition: 5 }),
    );
    assert.equal(aboveBot.ok, false);

    const aboveCaller = validateRoleForMassGrant(
      makeValidationInput({ callerHighestPosition: 5, rolePosition: 5 }),
    );
    assert.equal(aboveCaller.ok, false);

    const ownerBypass = validateRoleForMassGrant(
      makeValidationInput({
        callerIsOwnerOrBypass: true,
        callerHighestPosition: 1,
        rolePosition: 5,
      }),
    );
    assert.deepEqual(ownerBypass, { ok: true });
  });
});

describe("formatMassGrantListField", () => {
  it("returns emptyLabel when list is empty and truncates safely within maxLength", () => {
    assert.equal(formatMassGrantListField([], "None"), "None");

    const many = Array.from(
      { length: 60 },
      (_, idx) => `<@${100000000000000000 + idx}>`,
    );
    const formatted = formatMassGrantListField(many, "None", ", ", 200);
    assert.ok(formatted.length <= 200);
    assert.match(formatted, /\.\.\.and \d+ more$/);
  });
});
