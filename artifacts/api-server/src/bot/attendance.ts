import type { CheckinLogRecord, Match, Team } from "./store";

export function formatDiscordShortTime(unixSeconds: number): string {
  return `<t:${Math.floor(unixSeconds)}:t>`;
}

export function formatUtcTimestamp(unixSeconds: number): string {
  const date = new Date(Math.floor(unixSeconds) * 1000);
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  const hours = String(date.getUTCHours()).padStart(2, "0");
  const minutes = String(date.getUTCMinutes()).padStart(2, "0");
  const seconds = String(date.getUTCSeconds()).padStart(2, "0");
  return `${year}-${month}-${day} ${hours}:${minutes}:${seconds} UTC`;
}

export function sanitizeMatchFilename(matchId: string): string {
  const cleaned = matchId.trim().replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 64);
  return `checkin-${cleaned || "match"}.txt`;
}

function getRosterIds(team: Pick<Team, "captain_id" | "member_ids">): string[] {
  return [...new Set([team.captain_id, ...team.member_ids].filter(Boolean))];
}

function sanitizeLogText(value: string): string {
  return value.replace(/[\r\n]+/g, " ").trim();
}

export function buildCheckinLogRecord(
  match: Pick<
    Match,
    | "match_id"
    | "team_a"
    | "team_b"
    | "format"
    | "checkedInUserIds"
    | "checkedInTimestamps"
    | "checkedInUsernames"
  >,
  teamA: Pick<Team, "team_name" | "captain_id" | "member_ids">,
  teamB: Pick<Team, "team_name" | "captain_id" | "member_ids">,
  outcomeLabel: string,
  nowIso: string = new Date().toISOString(),
): CheckinLogRecord {
  const checkedInSet = new Set(match.checkedInUserIds);
  const teamARoster = new Set(getRosterIds(teamA));
  const teamBRoster = new Set(getRosterIds(teamB));
  const usernames = match.checkedInUsernames ?? {};
  const timestamps = match.checkedInTimestamps ?? {};

  const checkedInLines: string[] = [];
  for (const userId of match.checkedInUserIds) {
    const rawName = usernames[userId];
    const displayName =
      typeof rawName === "string" && rawName.trim()
        ? sanitizeLogText(rawName)
        : `User ${userId}`;
    const teamLabel = teamARoster.has(userId)
      ? teamA.team_name
      : teamBRoster.has(userId)
        ? teamB.team_name
        : "Unknown team";
    const ts = timestamps[userId];
    const timeLabel =
      typeof ts === "number" && Number.isFinite(ts) && ts > 0
        ? formatUtcTimestamp(ts)
        : "Unknown time";
    checkedInLines.push(
      `- ${displayName} (ID: ${userId}) | Team: ${sanitizeLogText(teamLabel)} | Checked in: ${timeLabel}`,
    );
  }

  // Keep deterministic order by timestamp when available
  checkedInLines.sort((a, b) => {
    const idA = a.match(/\(ID: ([^)]+)\)/)?.[1] ?? "";
    const idB = b.match(/\(ID: ([^)]+)\)/)?.[1] ?? "";
    const tsA = timestamps[idA] ?? Number.MAX_SAFE_INTEGER;
    const tsB = timestamps[idB] ?? Number.MAX_SAFE_INTEGER;
    return tsA - tsB;
  });

  const notCheckedInLines: string[] = [];
  for (const team of [teamA, teamB]) {
    for (const userId of getRosterIds(team)) {
      if (!checkedInSet.has(userId)) {
        notCheckedInLines.push(
          `- ID: ${userId} | Team: ${sanitizeLogText(team.team_name)}`,
        );
      }
    }
  }

  const lines = [
    `Match Check-In Log`,
    `==================`,
    `Match ID: ${sanitizeLogText(match.match_id)}`,
    `Matchup: ${sanitizeLogText(match.team_a)} vs ${sanitizeLogText(match.team_b)}`,
    `Format: ${match.format.toUpperCase()}`,
    `Outcome: ${sanitizeLogText(outcomeLabel)}`,
    `Generated: ${nowIso}`,
    `Total Checked In: ${match.checkedInUserIds.length}`,
    ``,
    `Checked-In Players`,
    `------------------`,
    ...(checkedInLines.length > 0 ? checkedInLines : ["No players checked in."]),
  ];

  if (notCheckedInLines.length > 0) {
    lines.push(``, `Not Checked In`, `--------------`, ...notCheckedInLines);
  }

  return {
    filename: sanitizeMatchFilename(match.match_id),
    content: `${lines.join("\n")}\n`,
    createdAt: nowIso,
  };
}

export function formatCheckedInPlayerLine(
  userId: string,
  checkedInTimestamps?: Record<string, number>,
): string {
  const timestamp = checkedInTimestamps?.[userId];
  if (typeof timestamp === "number" && Number.isFinite(timestamp) && timestamp > 0) {
    return `<@${userId}> — ${formatDiscordShortTime(timestamp)}`;
  }
  return `<@${userId}>`;
}

export function isMatchStartableForAutocomplete(
  match: Pick<Match, "guild_id" | "status" | "gameType" | "veto_state">,
  guildId: string,
): boolean {
  if (match.guild_id !== guildId || match.status !== "in_progress") {
    return false;
  }
  if (match.gameType !== "other" && match.veto_state.started) {
    return false;
  }
  return true;
}

export function filterMatchesForAutocomplete(
  matches: readonly Match[],
  guildId: string,
  commandName: string,
  rawQuery: string,
): Match[] {
  const query = rawQuery.trim().toLocaleLowerCase();

  return matches
    .filter((match) => {
      if (match.guild_id !== guildId) return false;
      if (commandName === "endmatch" && match.status !== "in_progress") {
        return false;
      }
      if (
        commandName === "startmatch" &&
        !isMatchStartableForAutocomplete(match, guildId)
      ) {
        return false;
      }
      if (!query) return true;
      return (
        match.match_id.toLocaleLowerCase().includes(query) ||
        match.team_a.toLocaleLowerCase().includes(query) ||
        match.team_b.toLocaleLowerCase().includes(query)
      );
    })
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .slice(0, 25);
}
