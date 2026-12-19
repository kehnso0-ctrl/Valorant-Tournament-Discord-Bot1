export const HISTORY_PAGE_SIZE = 5;
export const HISTORY_PAGE_CUSTOM_ID_PREFIX = "hist:";
export const HISTORY_LOG_CUSTOM_ID_PREFIX = "histlog:";

export interface PaginatedResult<T> {
  page: number;
  totalPages: number;
  totalItems: number;
  items: T[];
}

export function paginateMatches<T>(
  matches: readonly T[],
  requestedPage: number,
  pageSize: number = HISTORY_PAGE_SIZE,
): PaginatedResult<T> {
  const safePageSize = Math.max(1, Math.floor(pageSize));
  const totalItems = matches.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / safePageSize));
  const parsedPage = Number.isFinite(requestedPage)
    ? Math.floor(requestedPage)
    : 0;
  const page = Math.max(0, Math.min(totalPages - 1, parsedPage));
  const start = page * safePageSize;

  return {
    page,
    totalPages,
    totalItems,
    items: matches.slice(start, start + safePageSize),
  };
}

export interface ParsedHistoryPageButton {
  action: "prev" | "next";
  ownerId: string;
  targetPage: number;
  teamFilter: string | null;
}

export function buildHistoryPageCustomId(
  action: "prev" | "next",
  ownerId: string,
  targetPage: number,
  teamFilter?: string | null,
): string {
  const safePage = Math.max(0, Math.floor(targetPage));
  const cleanFilter = (teamFilter ?? "").trim();
  const base = `${HISTORY_PAGE_CUSTOM_ID_PREFIX}${action}:${ownerId}:${safePage}:`;
  const remaining = Math.max(0, 100 - base.length);
  return `${base}${cleanFilter.slice(0, remaining)}`;
}

export function parseHistoryPageCustomId(
  customId: string,
): ParsedHistoryPageButton | null {
  if (!customId.startsWith(HISTORY_PAGE_CUSTOM_ID_PREFIX)) return null;
  const rest = customId.slice(HISTORY_PAGE_CUSTOM_ID_PREFIX.length);
  const firstColon = rest.indexOf(":");
  if (firstColon === -1) return null;
  const action = rest.slice(0, firstColon);
  if (action !== "prev" && action !== "next") return null;

  const afterAction = rest.slice(firstColon + 1);
  const secondColon = afterAction.indexOf(":");
  if (secondColon === -1) return null;
  const ownerId = afterAction.slice(0, secondColon);
  if (!/^\d{5,25}$/.test(ownerId)) return null;

  const afterOwner = afterAction.slice(secondColon + 1);
  const thirdColon = afterOwner.indexOf(":");
  if (thirdColon === -1) return null;
  const pageText = afterOwner.slice(0, thirdColon);
  if (!/^\d+$/.test(pageText)) return null;
  const targetPage = Number.parseInt(pageText, 10);
  if (!Number.isSafeInteger(targetPage) || targetPage < 0) return null;

  const rawFilter = afterOwner.slice(thirdColon + 1).trim();
  return {
    action,
    ownerId,
    targetPage,
    teamFilter: rawFilter.length > 0 ? rawFilter : null,
  };
}

export interface ParsedHistoryLogButton {
  ownerId: string;
  matchId: string;
}

export function buildHistoryLogCustomId(
  ownerId: string,
  matchId: string,
): string {
  const base = `${HISTORY_LOG_CUSTOM_ID_PREFIX}${ownerId}:`;
  const remaining = Math.max(0, 100 - base.length);
  return `${base}${matchId.trim().slice(0, remaining)}`;
}

export function parseHistoryLogCustomId(
  customId: string,
): ParsedHistoryLogButton | null {
  if (!customId.startsWith(HISTORY_LOG_CUSTOM_ID_PREFIX)) return null;
  const rest = customId.slice(HISTORY_LOG_CUSTOM_ID_PREFIX.length);
  const firstColon = rest.indexOf(":");
  if (firstColon === -1) return null;

  const ownerId = rest.slice(0, firstColon);
  const matchId = rest.slice(firstColon + 1).trim();
  if (!/^\d{5,25}$/.test(ownerId) || !matchId) return null;

  return { ownerId, matchId };
}
