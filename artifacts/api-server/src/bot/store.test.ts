import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parsePostgresConfig, tryCreatePostgresStateStore } from "./postgres";
import { normalizeStateValue } from "./store";

describe("parsePostgresConfig", () => {
  it("enables TLS with rejectUnauthorized=false by default for external hosts like Neon or Supabase", () => {
    const neonUrl =
      "postgresql://neondb_owner:secret@ep-cool-forest-123456.us-east-2.aws.neon.tech/neondb?sslmode=require";
    const config = parsePostgresConfig(neonUrl, {});
    assert.equal(config.host, "ep-cool-forest-123456.us-east-2.aws.neon.tech");
    assert.deepEqual(config.ssl, { rejectUnauthorized: false });
  });

  it("unwraps psql command prefixes and surrounding quotes", () => {
    const wrapped =
      "psql 'postgresql://neondb_owner:secret@ep-cool-forest-123456.us-east-2.aws.neon.tech/neondb?sslmode=require'";
    const config = parsePostgresConfig(wrapped, {});
    assert.equal(config.host, "ep-cool-forest-123456.us-east-2.aws.neon.tech");
    assert.ok(config.connectionString.startsWith("postgresql://"));
  });

  it("enables strict CA verification when sslmode=verify-full or DATABASE_SSL_REJECT_UNAUTHORIZED=true", () => {
    const url = "postgresql://user:pass@db.example.com:5432/bot";
    assert.deepEqual(
      parsePostgresConfig(url, { DATABASE_SSL_REJECT_UNAUTHORIZED: "true" }).ssl,
      { rejectUnauthorized: true },
    );
    assert.deepEqual(
      parsePostgresConfig(`${url}?sslmode=verify-full`, {}).ssl,
      { rejectUnauthorized: true },
    );
  });

  it("disables SSL for localhost or when sslmode=disable is set", () => {
    assert.equal(
      parsePostgresConfig("postgres://postgres:pass@localhost:5432/bot", {}).ssl,
      undefined,
    );
    assert.equal(
      parsePostgresConfig(
        "postgresql://user:pass@db.example.com:5432/bot?sslmode=disable",
        {},
      ).ssl,
      undefined,
    );
  });

  it("rejects empty or non-PostgreSQL URLs", () => {
    assert.throws(() => parsePostgresConfig(""));
    assert.throws(() => parsePostgresConfig("https://xyz.supabase.co"));
    assert.throws(() => parsePostgresConfig("mysql://user:pass@host/db"));
    assert.throws(() => parsePostgresConfig("not-a-url"));
  });
});

describe("tryCreatePostgresStateStore", () => {
  it("returns null and reports reason when DATABASE_URL is an https:// URL instead of throwing", () => {
    let capturedReason = "";
    const store = tryCreatePostgresStateStore(
      "https://example-project.supabase.co",
      {},
      (reason) => {
        capturedReason = reason;
      },
    );
    assert.equal(store, null);
    assert.match(capturedReason, /received https:/);
  });

  it("returns null cleanly when DATABASE_URL is blank or unset", () => {
    assert.equal(tryCreatePostgresStateStore(undefined, {}), null);
    assert.equal(tryCreatePostgresStateStore("   ", {}), null);
  });
});

describe("normalizeStateValue", () => {
  it("returns an empty v3 state when database row is null or undefined", () => {
    const empty = normalizeStateValue(null);
    assert.equal(empty.migrated, false);
    assert.deepEqual(empty.state, {
      version: 3,
      teams: [],
      matches: [],
      managerRoles: {},
    });
  });

  it("normalizes missing optional match and managerRoles fields on valid v3 state", () => {
    const normalized = normalizeStateValue({
      version: 3,
      teams: [],
      matches: [
        {
          match_id: "M-1",
          guild_id: "guild-1",
          team_a: "Alpha",
          team_b: "Beta",
          first_turn_team: "Alpha",
          format: "bo3",
          category_id: "cat-1",
          veto_channel_id: "ch-1",
          team_a_vc_id: "vc-a",
          team_b_vc_id: "vc-b",
          status: "in_progress",
          score_team_a: 0,
          score_team_b: 0,
          winner: "",
          completed_at: null,
          disqualified_team: null,
          disqualification_reason: null,
          previous_result: null,
          channels_deleted: false,
          veto_state: {
            started: false,
            action_index: 0,
            remaining_maps: ["Ascent"],
            steps: [],
            message_id: null,
          },
          created_at: "2026-01-01T00:00:00.000Z",
        },
      ],
    });

    assert.equal(normalized.migrated, false);
    assert.deepEqual(normalized.state.managerRoles, {});
    assert.equal(normalized.state.matches[0].gameType, "valorant");
    assert.deepEqual(normalized.state.matches[0].checkedInUserIds, []);
    assert.deepEqual(normalized.state.matches[0].checkedInTimestamps, {});
    assert.deepEqual(normalized.state.matches[0].checkedInUsernames, {});
    assert.equal(normalized.state.matches[0].checkinLog, null);
    assert.equal(normalized.state.matches[0].attendanceMessage, null);
  });

  it("preserves configured managerRoles per guild and saved checkinLog records", () => {
    const normalized = normalizeStateValue({
      version: 3,
      teams: [],
      matches: [
        {
          match_id: "M-LOG",
          guild_id: "guild-1",
          team_a: "Alpha",
          team_b: "Beta",
          first_turn_team: "Alpha",
          format: "bo3",
          category_id: "cat-1",
          veto_channel_id: "ch-1",
          team_a_vc_id: "vc-a",
          team_b_vc_id: "vc-b",
          status: "completed",
          score_team_a: 2,
          score_team_b: 0,
          winner: "Alpha",
          completed_at: "2026-12-18T18:50:00.000Z",
          disqualified_team: null,
          disqualification_reason: null,
          previous_result: null,
          channels_deleted: false,
          checkedInUserIds: [],
          checkedInTimestamps: {},
          checkedInUsernames: { u1: "alice_val" },
          checkinLog: {
            filename: "checkin-M-LOG.txt",
            content: "Match Check-In Log\n",
            createdAt: "2026-12-18T18:50:00.000Z",
          },
          veto_state: {
            started: false,
            action_index: 0,
            remaining_maps: ["Ascent"],
            steps: [],
            message_id: null,
          },
          created_at: "2026-12-18T18:00:00.000Z",
        },
      ],
      managerRoles: { "guild-1": "role-99" },
    });
    assert.deepEqual(normalized.state.managerRoles, { "guild-1": "role-99" });
    assert.deepEqual(normalized.state.matches[0].checkedInUsernames, {
      u1: "alice_val",
    });
    assert.deepEqual(normalized.state.matches[0].checkinLog, {
      filename: "checkin-M-LOG.txt",
      content: "Match Check-In Log\n",
      createdAt: "2026-12-18T18:50:00.000Z",
    });
  });
});
