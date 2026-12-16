import type { Match } from "./store";

export function formatDiscordShortTime(unixSeconds: number): string {
  return `<t:${Math.floor(unixSeconds)}:t>`;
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
