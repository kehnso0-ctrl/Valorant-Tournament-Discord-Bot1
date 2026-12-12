import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  FOURTEEN_DAYS_MS,
  formatPurgeResultMessage,
  isMessageEligibleForPurge,
  messageMatchesContentFilter,
  type PurgeableMessageLike,
} from "./purge";

const NOW = 1_760_000_000_000;

function makeMessage(
  overrides: Partial<PurgeableMessageLike> = {},
): PurgeableMessageLike {
  return {
    id: "msg-1",
    author: { id: "user-1" },
    pinned: false,
    createdTimestamp: NOW - 60_000,
    content: "",
    attachments: [],
    embeds: [],
    ...overrides,
  };
}

describe("isMessageEligibleForPurge", () => {
  it("skips pinned messages, excluded message IDs, and messages older than 14 days", () => {
    assert.equal(
      isMessageEligibleForPurge(makeMessage({ pinned: true }), { nowMs: NOW }),
      false,
    );
    assert.equal(
      isMessageEligibleForPurge(makeMessage({ id: "reply-1" }), {
        excludeMessageId: "reply-1",
        nowMs: NOW,
      }),
      false,
    );
    assert.equal(
      isMessageEligibleForPurge(
        makeMessage({ createdTimestamp: NOW - FOURTEEN_DAYS_MS }),
        { nowMs: NOW },
      ),
      false,
    );
    assert.equal(
      isMessageEligibleForPurge(makeMessage(), { nowMs: NOW }),
      true,
    );
  });

  it("filters by targetUserId when specified", () => {
    const msg = makeMessage({ author: { id: "user-a" } });
    assert.equal(
      isMessageEligibleForPurge(msg, { targetUserId: "user-a", nowMs: NOW }),
      true,
    );
    assert.equal(
      isMessageEligibleForPurge(msg, { targetUserId: "user-b", nowMs: NOW }),
      false,
    );
  });
});

describe("messageMatchesContentFilter", () => {
  it("matches files/attachments", () => {
    const pdfMsg = makeMessage({
      attachments: [{ name: "rules.pdf", contentType: "application/pdf" }],
    });
    const textMsg = makeMessage({ content: "just text" });
    assert.equal(messageMatchesContentFilter(pdfMsg, "files"), true);
    assert.equal(messageMatchesContentFilter(textMsg, "files"), false);
  });

  it("matches images and excludes plain gifs from images", () => {
    const pngMsg = makeMessage({
      attachments: [{ name: "bracket.png", contentType: "image/png" }],
    });
    const gifMsg = makeMessage({
      attachments: [{ name: "dance.gif", contentType: "image/gif" }],
    });
    const embedImgMsg = makeMessage({
      embeds: [{ type: "image", image: { url: "https://example.com/pic.jpg" } }],
    });

    assert.equal(messageMatchesContentFilter(pngMsg, "images"), true);
    assert.equal(messageMatchesContentFilter(gifMsg, "images"), false);
    assert.equal(messageMatchesContentFilter(embedImgMsg, "images"), true);
  });

  it("matches gifs from attachments, gifv embeds, and tenor/giphy links", () => {
    const gifAttachment = makeMessage({
      attachments: [{ name: "wave.gif", contentType: "image/gif" }],
    });
    const tenorMsg = makeMessage({
      content: "https://tenor.com/view/valorant-ace-gif-12345",
    });
    const gifvEmbed = makeMessage({
      embeds: [{ type: "gifv", url: "https://tenor.com/view/test" }],
    });
    const pngMsg = makeMessage({
      attachments: [{ name: "photo.png", contentType: "image/png" }],
    });

    assert.equal(messageMatchesContentFilter(gifAttachment, "gifs"), true);
    assert.equal(messageMatchesContentFilter(tenorMsg, "gifs"), true);
    assert.equal(messageMatchesContentFilter(gifvEmbed, "gifs"), true);
    assert.equal(messageMatchesContentFilter(pngMsg, "gifs"), false);
  });

  it("matches links", () => {
    const linkMsg = makeMessage({ content: "Check https://playvalorant.com out" });
    const plainMsg = makeMessage({ content: "No links here" });
    assert.equal(messageMatchesContentFilter(linkMsg, "links"), true);
    assert.equal(messageMatchesContentFilter(plainMsg, "links"), false);
  });

  it("matches all media/attachment/link types under 'all'", () => {
    assert.equal(
      messageMatchesContentFilter(
        makeMessage({ attachments: [{ name: "log.txt", contentType: "text/plain" }] }),
        "all",
      ),
      true,
    );
    assert.equal(
      messageMatchesContentFilter(
        makeMessage({ content: "https://example.com" }),
        "all",
      ),
      true,
    );
    assert.equal(
      messageMatchesContentFilter(makeMessage({ content: "hello world" }), "all"),
      false,
    );
  });
});

describe("formatPurgeResultMessage", () => {
  it("formats zero, singular, and plural counts with exact user and message types", () => {
    assert.match(formatPurgeResultMessage(0), /No eligible messages/);
    assert.match(formatPurgeResultMessage(0, "123", "gifs"), /<@123> containing \*\*GIFs\*\*/);
    assert.equal(
      formatPurgeResultMessage(1),
      "Successfully purged **1** message from this channel (**all message types**).",
    );
    assert.equal(
      formatPurgeResultMessage(5, "999", "images"),
      "Successfully purged **5** messages from <@999> containing **images**.",
    );
    assert.equal(
      formatPurgeResultMessage(3, "999", "all", [
        makeMessage({ attachments: [{ name: "a.png", contentType: "image/png" }] }),
        makeMessage({ content: "https://example.com" }),
      ]),
      "Successfully purged **3** messages from <@999> containing **images and links**.",
    );
  });
});
