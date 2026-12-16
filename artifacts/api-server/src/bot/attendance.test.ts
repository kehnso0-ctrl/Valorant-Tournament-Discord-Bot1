import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  filterMatchesForAutocomplete,
  formatCheckedInPlayerLine,
  formatDiscordShortTime,
  isMatchStartableForAutocomplete,
} from "./attendance";
import type { Match } from "./store";

function makeMatch(overrides: Partial<Match> = {}): Match {
  return {
    match_id: "M-100",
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
    gameType: "valorant",
    checkedInUserIds: [],
    checkedInTimestamps: {},
    attendanceMessage: null,
    veto_state: {
      started: false,
      action_index: 0,
      remaining_maps: ["Ascent"],
      steps: [],
      message_id: null,
    },
    created_at: "2026-12-16T10:00:00.000Z",
    ...overrides,
  };
}

describe("Discord check-in timestamp formatting", () => {
  it("formats short time markdown using unix seconds", () => {
    assert.equal(formatDiscordShortTime(1765891168.9), "<t:1765891168:t>");
  });

  it("formats checked-in player line with timestamp when present and falls back cleanly", () => {
    assert.equal(
      formatCheckedInPlayerLine("111", { "111": 1765891168 }),
      "<@111> — <t:1765891168:t>",
    );
    assert.equal(formatCheckedInPlayerLine("222", {}), "<@222>");
  });
});

describe("/startmatch autocomplete filtering", () => {
  it("excludes started Valorant vetoes and completed/disqualified matches while keeping unstarted and other matches", () => {
    const unstartedValorant = makeMatch({
      match_id: "M-VAL-NEW",
      gameType: "valorant",
      veto_state: {
        started: false,
        action_index: 0,
        remaining_maps: ["Ascent"],
        steps: [],
        message_id: null,
      },
      created_at: "2026-12-16T10:03:00.000Z",
    });
    const startedValorant = makeMatch({
      match_id: "M-VAL-STARTED",
      gameType: "valorant",
      veto_state: {
        started: true,
        action_index: 1,
        remaining_maps: ["Bind"],
        steps: [],
        message_id: "msg-1",
      },
      created_at: "2026-12-16T10:04:00.000Z",
    });
    const activeOther = makeMatch({
      match_id: "M-MLBB",
      gameType: "other",
      created_at: "2026-12-16T10:02:00.000Z",
    });
    const completedMatch = makeMatch({
      match_id: "M-DONE",
      status: "completed",
      created_at: "2026-12-16T10:05:00.000Z",
    });
    const otherGuildMatch = makeMatch({
      match_id: "M-OTHER-GUILD",
      guild_id: "guild-2",
    });

    assert.equal(isMatchStartableForAutocomplete(unstartedValorant, "guild-1"), true);
    assert.equal(isMatchStartableForAutocomplete(startedValorant, "guild-1"), false);
    assert.equal(isMatchStartableForAutocomplete(activeOther, "guild-1"), true);
    assert.equal(isMatchStartableForAutocomplete(completedMatch, "guild-1"), false);
    assert.equal(isMatchStartableForAutocomplete(otherGuildMatch, "guild-1"), false);

    const results = filterMatchesForAutocomplete(
      [
        activeOther,
        startedValorant,
        unstartedValorant,
        completedMatch,
        otherGuildMatch,
      ],
      "guild-1",
      "startmatch",
      "",
    );
    assert.deepEqual(
      results.map((m) => m.match_id),
      ["M-VAL-NEW", "M-MLBB"],
    );

    const filteredByTeam = filterMatchesForAutocomplete(
      [activeOther, unstartedValorant],
      "guild-1",
      "startmatch",
      "mlbb",
    );
    assert.deepEqual(
      filteredByTeam.map((m) => m.match_id),
      ["M-MLBB"],
    );
  });
});
