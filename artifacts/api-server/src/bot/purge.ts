export type PurgeContentFilter = "all" | "files" | "images" | "gifs" | "links";

export const FOURTEEN_DAYS_MS = 14 * 24 * 60 * 60 * 1000;
export const BULK_DELETE_SAFETY_BUFFER_MS = 60 * 1000;

export interface PurgeAttachmentLike {
  contentType?: string | null;
  name?: string | null;
  url?: string | null;
}

export interface PurgeEmbedLike {
  data?: {
    type?: string | null;
    url?: string | null;
    image?: { url?: string | null } | null;
    thumbnail?: { url?: string | null } | null;
    video?: { url?: string | null } | null;
  };
  type?: string | null;
  url?: string | null;
  image?: { url?: string | null } | null;
  thumbnail?: { url?: string | null } | null;
  video?: { url?: string | null } | null;
}

export interface PurgeableMessageLike {
  id: string;
  author: { id: string };
  pinned: boolean;
  createdTimestamp: number;
  content: string;
  attachments: Iterable<PurgeAttachmentLike> | Map<string, PurgeAttachmentLike>;
  embeds: readonly PurgeEmbedLike[];
}

const IMAGE_EXTENSION_RE = /\.(png|jpe?g|webp|bmp|avif|tiff?)(\?.*)?$/i;
const GIF_EXTENSION_RE = /\.gifv?(\?.*)?$/i;
const GIF_HOST_RE = /https?:\/\/(?:[^\s/]+\.)?(?:tenor\.com|giphy\.com|gfycat\.com|media\.tenor\.com|media\d*\.giphy\.com)\b/i;
const URL_RE = /https?:\/\/[^\s<>()]+/i;

function getAttachmentList(
  attachments: PurgeableMessageLike["attachments"],
): PurgeAttachmentLike[] {
  if (attachments instanceof Map) {
    return [...attachments.values()];
  }
  return [...attachments];
}

function getEmbedFields(embed: PurgeEmbedLike) {
  return {
    type: embed.data?.type ?? embed.type ?? null,
    url: embed.data?.url ?? embed.url ?? null,
    imageUrl: embed.data?.image?.url ?? embed.image?.url ?? null,
    thumbnailUrl: embed.data?.thumbnail?.url ?? embed.thumbnail?.url ?? null,
    videoUrl: embed.data?.video?.url ?? embed.video?.url ?? null,
  };
}

export function isWithinBulkDeleteWindow(
  createdTimestamp: number,
  nowMs: number = Date.now(),
): boolean {
  return nowMs - createdTimestamp < FOURTEEN_DAYS_MS - BULK_DELETE_SAFETY_BUFFER_MS;
}

export function messageHasFiles(message: PurgeableMessageLike): boolean {
  return getAttachmentList(message.attachments).length > 0;
}

export function messageHasImages(message: PurgeableMessageLike): boolean {
  const attachments = getAttachmentList(message.attachments);
  if (
    attachments.some((attachment) => {
      const contentType = attachment.contentType?.toLowerCase() ?? "";
      if (contentType.startsWith("image/") && contentType !== "image/gif") {
        return true;
      }
      const nameOrUrl = attachment.name ?? attachment.url ?? "";
      return IMAGE_EXTENSION_RE.test(nameOrUrl);
    })
  ) {
    return true;
  }

  for (const rawEmbed of message.embeds) {
    const embed = getEmbedFields(rawEmbed);
    if (embed.type === "image") return true;
    const urls = [embed.imageUrl, embed.thumbnailUrl, embed.url].filter(
      (u): u is string => Boolean(u),
    );
    if (urls.some((url) => IMAGE_EXTENSION_RE.test(url))) {
      return true;
    }
  }

  return URL_RE.test(message.content) && IMAGE_EXTENSION_RE.test(message.content);
}

export function messageHasGifs(message: PurgeableMessageLike): boolean {
  const attachments = getAttachmentList(message.attachments);
  if (
    attachments.some((attachment) => {
      const contentType = attachment.contentType?.toLowerCase() ?? "";
      if (contentType === "image/gif") return true;
      const nameOrUrl = attachment.name ?? attachment.url ?? "";
      return GIF_EXTENSION_RE.test(nameOrUrl);
    })
  ) {
    return true;
  }

  for (const rawEmbed of message.embeds) {
    const embed = getEmbedFields(rawEmbed);
    if (embed.type === "gifv") return true;
    const urls = [
      embed.url,
      embed.imageUrl,
      embed.thumbnailUrl,
      embed.videoUrl,
    ].filter((u): u is string => Boolean(u));
    if (urls.some((url) => GIF_EXTENSION_RE.test(url) || GIF_HOST_RE.test(url))) {
      return true;
    }
  }

  return GIF_HOST_RE.test(message.content) || (URL_RE.test(message.content) && GIF_EXTENSION_RE.test(message.content));
}

export function messageHasLinks(message: PurgeableMessageLike): boolean {
  return URL_RE.test(message.content);
}

export function messageMatchesContentFilter(
  message: PurgeableMessageLike,
  filter: PurgeContentFilter,
): boolean {
  switch (filter) {
    case "files":
      return messageHasFiles(message);
    case "images":
      return messageHasImages(message);
    case "gifs":
      return messageHasGifs(message);
    case "links":
      return messageHasLinks(message);
    case "all":
      return (
        messageHasFiles(message) ||
        messageHasImages(message) ||
        messageHasGifs(message) ||
        messageHasLinks(message)
      );
  }
}

export function isMessageEligibleForPurge(
  message: PurgeableMessageLike,
  options: {
    targetUserId?: string;
    contentFilter?: PurgeContentFilter | null;
    excludeMessageId?: string;
    nowMs?: number;
  },
): boolean {
  if (options.excludeMessageId && message.id === options.excludeMessageId) {
    return false;
  }
  if (message.pinned) {
    return false;
  }
  if (!isWithinBulkDeleteWindow(message.createdTimestamp, options.nowMs)) {
    return false;
  }
  if (options.targetUserId && message.author.id !== options.targetUserId) {
    return false;
  }
  if (
    options.contentFilter &&
    !messageMatchesContentFilter(message, options.contentFilter)
  ) {
    return false;
  }
  return true;
}

export function getPurgeContentTypeLabel(
  filter?: PurgeContentFilter | null,
): string {
  switch (filter) {
    case "files":
      return "files & attachments";
    case "images":
      return "images";
    case "gifs":
      return "GIFs";
    case "links":
      return "links";
    case "all":
      return "attachments, files, images, GIFs, or links";
    default:
      return "all message types";
  }
}

export function describePurgedMessageTypes(
  filter: PurgeContentFilter | null | undefined,
  purgedMessages: readonly PurgeableMessageLike[] = [],
): string {
  if (filter && filter !== "all") {
    return getPurgeContentTypeLabel(filter);
  }

  if (filter === "all" && purgedMessages.length > 0) {
    const detected: string[] = [];
    const hasNonMediaFiles = purgedMessages.some(
      (msg) =>
        messageHasFiles(msg) &&
        !messageHasImages(msg) &&
        !messageHasGifs(msg),
    );
    if (hasNonMediaFiles) detected.push("files & attachments");
    if (purgedMessages.some(messageHasImages)) detected.push("images");
    if (purgedMessages.some(messageHasGifs)) detected.push("GIFs");
    if (purgedMessages.some(messageHasLinks)) detected.push("links");

    if (detected.length === 1) return detected[0];
    if (detected.length === 2) return `${detected[0]} and ${detected[1]}`;
    if (detected.length > 2) {
      return `${detected.slice(0, -1).join(", ")}, and ${detected[detected.length - 1]}`;
    }
  }

  return getPurgeContentTypeLabel(filter);
}

export function formatPurgeResultMessage(
  deletedCount: number,
  targetUserId?: string,
  contentFilter?: PurgeContentFilter | null,
  purgedMessages: readonly PurgeableMessageLike[] = [],
): string {
  const typeLabel = describePurgedMessageTypes(contentFilter, purgedMessages);
  const targetLabel = targetUserId ? `<@${targetUserId}>` : "this channel";

  if (deletedCount === 0) {
    const filterSuffix = contentFilter ? ` containing **${typeLabel}**` : "";
    return `No eligible messages from ${targetLabel}${filterSuffix} matched your purge filters (pinned messages and messages older than 14 days are skipped).`;
  }

  const noun = deletedCount === 1 ? "message" : "messages";
  if (contentFilter) {
    return `Successfully purged **${deletedCount}** ${noun} from ${targetLabel} containing **${typeLabel}**.`;
  }
  return `Successfully purged **${deletedCount}** ${noun} from ${targetLabel} (**${typeLabel}**).`;
}
