import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  HISTORY_PAGE_SIZE,
  buildHistoryLogCustomId,
  buildHistoryPageCustomId,
  paginateMatches,
  parseHistoryLogCustomId,
  parseHistoryPageCustomId,
} from "./history";

describe("paginateMatches", () => {
  const sample = Array.from({ length: 12 }, (_, idx) => `M-${idx + 1}`);

  it("splits matches into pages of 5 by default and clamps out-of-range pages", () => {
    assert.equal(HISTORY_PAGE_SIZE, 5);

    const first = paginateMatches(sample, 0);
    assert.equal(first.page, 0);
    assert.equal(first.totalPages, 3);
    assert.equal(first.totalItems, 12);
    assert.deepEqual(first.items, ["M-1", "M-2", "M-3", "M-4", "M-5"]);

    const second = paginateMatches(sample, 1);
    assert.equal(second.page, 1);
    assert.deepEqual(second.items, ["M-6", "M-7", "M-8", "M-9", "M-10"]);

    const last = paginateMatches(sample, 99);
    assert.equal(last.page, 2);
    assert.deepEqual(last.items, ["M-11", "M-12"]);

    const negative = paginateMatches(sample, -5);
    assert.equal(negative.page, 0);
    assert.deepEqual(negative.items, ["M-1", "M-2", "M-3", "M-4", "M-5"]);
  });

  it("handles empty match lists cleanly", () => {
    const empty = paginateMatches([], 0);
    assert.equal(empty.page, 0);
    assert.equal(empty.totalPages, 1);
    assert.equal(empty.totalItems, 0);
    assert.deepEqual(empty.items, []);
  });
});

describe("history button customId helpers", () => {
  it("round-trips pagination button IDs including team filters with colons", () => {
    const id = buildHistoryPageCustomId(
      "next",
      "770459337835282453",
      2,
      "Team:Alpha",
    );
    assert.ok(id.length <= 100);
    assert.deepEqual(parseHistoryPageCustomId(id), {
      action: "next",
      ownerId: "770459337835282453",
      targetPage: 2,
      teamFilter: "Team:Alpha",
    });

    const unfiltered = buildHistoryPageCustomId("prev", "123456789012345678", 0);
    assert.deepEqual(parseHistoryPageCustomId(unfiltered), {
      action: "prev",
      ownerId: "123456789012345678",
      targetPage: 0,
      teamFilter: null,
    });
  });

  it("rejects malformed pagination button IDs", () => {
    assert.equal(parseHistoryPageCustomId("hist:indicator:123456789:0"), null);
    assert.equal(parseHistoryPageCustomId("hist:next:not-an-id:1:"), null);
    assert.equal(parseHistoryPageCustomId("other:next:123456789:1:"), null);
  });

  it("round-trips check-in log button IDs and rejects invalid ones", () => {
    const id = buildHistoryLogCustomId("770459337835282453", "M-ABC123-EF99");
    assert.ok(id.length <= 100);
    assert.deepEqual(parseHistoryLogCustomId(id), {
      ownerId: "770459337835282453",
      matchId: "M-ABC123-EF99",
    });
    assert.equal(parseHistoryLogCustomId("histlog:invalid:M-1"), null);
    assert.equal(parseHistoryLogCustomId("histlog:123456789:"), null);
  });
});
