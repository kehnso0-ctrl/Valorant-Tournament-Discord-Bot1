import { randomInt, randomUUID } from "node:crypto";
import {
  ActionRowBuilder,
  ApplicationCommandOptionType,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  EmbedBuilder,
  PermissionFlagsBits,
  StringSelectMenuBuilder,
  type AutocompleteInteraction,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type Guild,
  type StringSelectMenuInteraction,
} from "discord.js";
import { logger } from "../lib/logger";
import {
  buildCheckinLogRecord,
  filterMatchesForAutocomplete,
  formatCheckedInPlayerLine,
  formatDiscordShortTime,
} from "./attendance";
import {
  HISTORY_PAGE_SIZE,
  buildHistoryLogCustomId,
  buildHistoryPageCustomId,
  paginateMatches,
  parseHistoryLogCustomId,
  parseHistoryPageCustomId,
} from "./history";
import {
  describePurgedMessageTypes,
  formatPurgeResultMessage,
  isMessageEligibleForPurge,
  isWithinBulkDeleteWindow,
  type PurgeContentFilter,
  type PurgeableMessageLike,
} from "./purge";
import {
  MAX_MASS_GRANT_USERS,
  extractUserIds,
  formatMassGrantListField,
  validateRoleForMassGrant,
} from "./roles";
import {
  canUseDisqualifyCommand,
  canUseServerAdminCommand,
  canUseTournamentCommand,
  isBypassUser,
  validateManagerRoleSelection,
} from "./permissions";
import {
  getState,
  updateState,
  type BotState,
  type GameType,
  type Match,
  type MatchFormat,
  type MatchStatus,
  type Team,
  type VetoActionKind,
} from "./store";

export const MAP_POOL = [
  "Ascent",
  "Bind",
  "Haven",
  "Icebox",
  "Lotus",
  "Pearl",
  "Sunset",
] as const;

const FORMAT_CHOICES: MatchFormat[] = ["bo1", "bo3", "bo7"];

const ACTION_KINDS: Record<MatchFormat, VetoActionKind[]> = {
  bo1: ["ban", "ban", "ban", "ban", "ban", "ban"],
  bo3: ["ban", "ban", "pick", "pick", "ban", "ban"],
  bo7: ["pick", "pick", "pick", "pick", "pick", "pick"],
};

function normalizeName(value: string): string {
  return value.trim().toLocaleLowerCase();
}

function findTeam(
  teams: Team[],
  guildId: string,
  teamName: string,
): Team | undefined {
  return teams.find(
    (team) =>
      team.guild_id === guildId &&
      normalizeName(team.team_name) === normalizeName(teamName),
  );
}

function findMatch(
  matches: Match[],
  guildId: string,
  matchId: string,
): Match | undefined {
  return matches.find(
    (match) =>
      match.guild_id === guildId &&
      match.match_id.toLocaleLowerCase() === matchId.trim().toLocaleLowerCase(),
  );
}

function getMemberRoleIds(interaction: ChatInputCommandInteraction): string[] {
  const roles = interaction.member?.roles;
  if (!roles) return [];
  if (Array.isArray(roles)) return roles;
  if ("cache" in roles) return [...roles.cache.keys()];
  return [];
}

function hasManageGuildOrBypass(interaction: ChatInputCommandInteraction): boolean {
  return canUseServerAdminCommand({
    userId: interaction.user.id,
    hasManageGuild: Boolean(
      interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild),
    ),
  });
}

async function isTournamentOrganizer(
  interaction: ChatInputCommandInteraction,
  guildId: string,
  existingState?: BotState,
): Promise<boolean> {
  if (hasManageGuildOrBypass(interaction)) return true;
  const state = existingState ?? (await getState());
  return canUseTournamentCommand({
    userId: interaction.user.id,
    hasManageGuild: false,
    memberRoleIds: getMemberRoleIds(interaction),
    managerRoleId: state.managerRoles?.[guildId] ?? null,
  });
}

async function replyError(
  interaction: ChatInputCommandInteraction,
  content: string,
): Promise<void> {
  await interaction.reply({ content, ephemeral: true });
}

function requireServerAdmin(interaction: ChatInputCommandInteraction): boolean {
  if (hasManageGuildOrBypass(interaction)) return true;
  void replyError(interaction, "You need the Manage Server permission to use this command.");
  return false;
}

async function requireTournamentOrganizer(
  interaction: ChatInputCommandInteraction,
  guildId: string,
): Promise<boolean> {
  if (await isTournamentOrganizer(interaction, guildId)) return true;
  await replyError(
    interaction,
    "You need the Manage Server permission or the configured tournament manager role to use this command.",
  );
  return false;
}

function getGuildId(interaction: ChatInputCommandInteraction): string | null {
  return interaction.guildId ?? null;
}

export async function handleAutocomplete(
  interaction: AutocompleteInteraction,
): Promise<void> {
  const focused = interaction.options.getFocused(true);
  if (!interaction.guildId || focused.type !== ApplicationCommandOptionType.String) {
    await interaction.respond([]);
    return;
  }

  const state = await getState();
  if (focused.name === "match_id") {
    const matches = filterMatchesForAutocomplete(
      state.matches,
      interaction.guildId,
      interaction.commandName,
      String(focused.value),
    );
    await interaction.respond(
      matches.map((match) => ({
        name: `${match.match_id} · ${match.team_a} vs ${match.team_b} (${match.gameType === "other" ? "OTHER" : match.format.toUpperCase()})`.slice(
          0,
          100,
        ),
        value: match.match_id,
      })),
    );
    return;
  }

  if (focused.name === "dq_team") {
    const query = String(focused.value).trim().toLocaleLowerCase();
    const choices = state.teams
      .filter(
        (team) =>
          team.guild_id === interaction.guildId &&
          team.team_name.toLocaleLowerCase().includes(query),
      )
      .sort((a, b) => a.team_name.localeCompare(b.team_name))
      .slice(0, 25)
      .map((team) => ({ name: team.team_name, value: team.team_name }));
    await interaction.respond(choices);
    return;
  }

  const teamOptionNames = new Set(["team_name", "team_a", "team_b"]);
  if (!teamOptionNames.has(focused.name)) {
    await interaction.respond([]);
    return;
  }

  const query = String(focused.value).trim().toLocaleLowerCase();
  const choices = state.teams
    .filter(
      (team) =>
        team.guild_id === interaction.guildId &&
        team.team_name.toLocaleLowerCase().includes(query),
    )
    .sort((a, b) => a.team_name.localeCompare(b.team_name))
    .slice(0, 25)
    .map((team) => ({ name: team.team_name, value: team.team_name }));

  await interaction.respond(choices);
}

export async function handleSlashCommand(
  interaction: ChatInputCommandInteraction,
): Promise<void> {
  const guildId = getGuildId(interaction);
  if (!guildId || !interaction.guild) {
    await replyError(interaction, "This command can only be used inside a server.");
    return;
  }

  switch (interaction.commandName) {
    case "createteam":
      await createTeam(interaction, guildId);
      return;
    case "addteam":
      await addTeam(interaction, interaction.guild, guildId);
      return;
    case "removeteam":
      await removeTeam(interaction, guildId);
      return;
    case "teamlist":
      await listTeams(interaction, guildId);
      return;
    case "teaminfo":
      await showTeamInfo(interaction, guildId);
      return;
    case "creatematch":
      await createMatch(interaction, interaction.guild, guildId);
      return;
    case "startmatch":
      await startMatch(interaction, interaction.guild, guildId);
      return;
    case "checkin":
      await checkIn(interaction, interaction.guild, guildId);
      return;
    case "endmatch":
      await endMatch(interaction, interaction.guild, guildId);
      return;
    case "leaderboard":
      await showLeaderboard(interaction, guildId);
      return;
    case "history":
      await showHistory(interaction, guildId);
      return;
    case "disqualifymatch":
      await disqualifyMatch(interaction, interaction.guild, guildId);
      return;
    case "removematch":
      await removeMatch(interaction, interaction.guild, guildId);
      return;
    case "purge":
      await purgeMessages(interaction, interaction.guild);
      return;
    case "massgrantrole":
      await massGrantRole(interaction, interaction.guild);
      return;
    case "manager-set":
      await managerSet(interaction, interaction.guild, guildId);
      return;
    default:
      await replyError(interaction, "That command is not supported.");
  }
}

async function createTeam(
  interaction: ChatInputCommandInteraction,
  guildId: string,
): Promise<void> {
  if (!(await requireTournamentOrganizer(interaction, guildId))) return;
  const teamName = interaction.options.getString("team_name", true).trim();
  if (!teamName) {
    await replyError(interaction, "Team name cannot be blank.");
    return;
  }

  const result = await updateState((state) => {
    if (findTeam(state.teams, guildId, teamName)) return "exists";
    state.teams.push({
      guild_id: guildId,
      team_name: teamName,
      captain_id: "",
      member_ids: [],
      wins: 0,
      losses: 0,
      created_at: new Date().toISOString(),
    });
    return "created";
  });

  await interaction.reply({
    content:
      result === "created"
        ? `Team **${teamName}** created. Next, use \`/addteam\` to set its captain and roster.`
        : `A team named **${teamName}** already exists.`,
    ephemeral: true,
  });
}

function extractMentionedIds(value: string): string[] {
  const ids = [...value.matchAll(/<@!?(\d+)>/g)].map((match) => match[1]);
  return [...new Set(ids)];
}

async function addTeam(
  interaction: ChatInputCommandInteraction,
  guild: Guild,
  guildId: string,
): Promise<void> {
  if (!(await requireTournamentOrganizer(interaction, guildId))) return;
  const teamName = interaction.options.getString("team_name", true);
  const memberText = interaction.options.getString("team_members", true);
  const captain = interaction.options.getUser("team_captain", false);
  const mentionedIds = extractMentionedIds(memberText);

  if (mentionedIds.length === 0) {
    await replyError(
      interaction,
      "Mention at least one player in `team_members` (for example, @Player1 @Player2).",
    );
    return;
  }
  if (captain?.bot) {
    await replyError(interaction, "A bot cannot be assigned as team captain.");
    return;
  }

  const rosterIds = [...new Set([...(captain ? [captain.id] : []), ...mentionedIds])];
  if (rosterIds.length > 25) {
    await replyError(interaction, "A team roster can contain at most 25 players.");
    return;
  }

  await interaction.deferReply({ ephemeral: true });
  for (const userId of rosterIds) {
    try {
      const member = await guild.members.fetch(userId);
      if (member.user.bot) {
        await interaction.editReply("Bots cannot be assigned to a tournament roster.");
        return;
      }
    } catch {
      await interaction.editReply(
        "Every captain and roster member must currently be a member of this Discord server.",
      );
      return;
    }
  }

  const result = await updateState((state) => {
    const team = findTeam(state.teams, guildId, teamName);
    if (!team) return { kind: "missing-team" as const };

    const rosterSet = new Set(team.member_ids);
    for (const userId of rosterIds) {
      const anotherTeam = state.teams.find(
        (candidate) =>
          candidate.guild_id === guildId &&
          candidate.team_name !== team.team_name &&
          (candidate.captain_id === userId || candidate.member_ids.includes(userId)),
      );
      if (anotherTeam) return { kind: "other-team" as const };
      rosterSet.add(userId);
    }

    if (captain) {
      team.captain_id = captain.id;
    }
    team.member_ids = [...rosterSet];

    const activeOtherMatches = state.matches
      .filter(
        (match) =>
          match.guild_id === guildId &&
          match.status === "in_progress" &&
          match.gameType === "other" &&
          match.attendanceMessage &&
          [match.team_a, match.team_b].some(
            (name) => normalizeName(name) === normalizeName(team.team_name),
          ),
      )
      .map((match) => {
        const teamA = findTeam(state.teams, guildId, match.team_a);
        const teamB = findTeam(state.teams, guildId, match.team_b);
        return teamA && teamB ? { match, teamA, teamB } : null;
      })
      .filter((entry): entry is { match: Match; teamA: Team; teamB: Team } => entry !== null);

    return {
      kind: "updated" as const,
      hasCaptain: Boolean(team.captain_id),
      teamName: team.team_name,
      activeOtherMatches,
    };
  });

  if (result.kind === "missing-team") {
    await interaction.editReply({
      content: `Team **${teamName}** was not found. Create it with \`/createteam\` first.`,
      allowedMentions: { parse: [] },
    });
    return;
  }
  if (result.kind === "other-team") {
    await interaction.editReply({
      content: "At least one roster member is already assigned to another team.",
      allowedMentions: { parse: [] },
    });
    return;
  }

  let refreshedCount = 0;
  for (const { match, teamA, teamB } of result.activeOtherMatches) {
    if (!match.attendanceMessage) continue;
    try {
      const channel = await guild.channels.fetch(match.attendanceMessage.channelId);
      if (channel?.isTextBased()) {
        const message = await channel.messages.fetch(match.attendanceMessage.messageId);
        await message.edit({
          embeds: [buildAttendanceEmbed(match, teamA, teamB)],
          allowedMentions: { parse: [] },
        });
        refreshedCount += 1;
      }
    } catch (error) {
      logger.warn(
        { err: error, matchId: match.match_id },
        "Could not refresh attendance embed after /addteam",
      );
    }
  }

  const parts = [
    captain
      ? `Captain set to <@${captain.id}>. Added/updated ${rosterIds.length} player(s) on **${result.teamName}**.`
      : `Added/updated ${rosterIds.length} player(s) on **${result.teamName}** (captain unchanged).`,
    "Existing roster members were kept.",
  ];
  if (!result.hasCaptain) {
    parts.push("Assign a captain with `/addteam` before creating a match.");
  }
  if (refreshedCount > 0) {
    parts.push("Active match attendance list updated.");
  }

  await interaction.editReply({
    content: parts.join(" "),
    allowedMentions: { parse: [] },
  });
}

async function removeTeam(
  interaction: ChatInputCommandInteraction,
  guildId: string,
): Promise<void> {
  if (!(await requireTournamentOrganizer(interaction, guildId))) return;
  const teamName = interaction.options.getString("team_name", true);
  const result = await updateState((state) => {
    const team = findTeam(state.teams, guildId, teamName);
    if (!team) return "missing-team";
    if (
      state.matches.some(
        (match) =>
          match.guild_id === guildId &&
          [match.team_a, match.team_b].some(
            (name) => normalizeName(name) === normalizeName(team.team_name),
          ),
      )
    ) {
      return "has-matches";
    }
    state.teams = state.teams.filter((candidate) => candidate !== team);
    return "removed";
  });

  const messages = {
    "missing-team": `Team **${teamName}** was not found.`,
    "has-matches": "Remove the team's saved matches before deleting the team.",
    removed: `Team **${teamName}** deleted.`,
  } as const;
  await interaction.reply({ content: messages[result], ephemeral: true });
}

function splitLines(lines: string[], maxLength: number): string[] {
  const pages: string[] = [];
  let page = "";
  for (const line of lines) {
    if (page && page.length + line.length + 1 > maxLength) {
      pages.push(page);
      page = "";
    }
    page = page ? `${page}\n${line}` : line;
  }
  if (page) pages.push(page);
  return pages;
}

async function listTeams(
  interaction: ChatInputCommandInteraction,
  guildId: string,
): Promise<void> {
  const state = await getState();
  const teams = state.teams
    .filter((team) => team.guild_id === guildId)
    .sort((a, b) => a.team_name.localeCompare(b.team_name));

  if (teams.length === 0) {
    await interaction.reply({
      embeds: [
        new EmbedBuilder()
          .setColor(0xff4655)
          .setTitle("Tournament Teams")
          .setDescription("No teams are registered yet. An organizer can create one with `/createteam`."),
      ],
    });
    return;
  }

  const lines = teams.map(
    (team) =>
      `• **${team.team_name}** — ${team.member_ids.length} rostered; captain ${team.captain_id ? `<@${team.captain_id}>` : "not assigned"}`,
  );
  const pages = splitLines(lines, 3900);
  for (let index = 0; index < pages.length; index += 10) {
    const embeds = pages.slice(index, index + 10).map((description, pageIndex) => {
      const pageNumber = index + pageIndex + 1;
      const pageCount = pages.length;
      return new EmbedBuilder()
        .setColor(0xff4655)
        .setTitle(pageCount > 1 ? `Tournament Teams (${pageNumber}/${pageCount})` : "Tournament Teams")
        .setDescription(description);
    });

    if (index === 0) {
      await interaction.reply({ embeds, allowedMentions: { parse: [] } });
    } else {
      await interaction.followUp({ embeds, allowedMentions: { parse: [] } });
    }
  }
}

async function showTeamInfo(
  interaction: ChatInputCommandInteraction,
  guildId: string,
): Promise<void> {
  const requestedName = interaction.options.getString("team_name");
  const state = await getState();
  const team = requestedName
    ? findTeam(state.teams, guildId, requestedName)
    : state.teams.find(
        (candidate) =>
          candidate.guild_id === guildId &&
          (candidate.captain_id === interaction.user.id ||
            candidate.member_ids.includes(interaction.user.id)),
      );

  if (!team) {
    const message = requestedName
      ? `Team **${requestedName}** was not found.`
      : "You are not listed as a captain or member of a team.";
    await interaction.reply({ content: message, ephemeral: true });
    return;
  }

  const otherMembers = team.member_ids.filter((id) => id !== team.captain_id);
  const embed = new EmbedBuilder()
    .setColor(0xff4655)
    .setTitle(team.team_name)
    .addFields(
      {
        name: "Captain",
        value: team.captain_id ? `<@${team.captain_id}>` : "Not assigned",
      },
      {
        name: "Members",
        value: otherMembers.length
          ? otherMembers.map((id) => `<@${id}>`).join("\n")
          : "No other members registered.",
      },
    );
  await interaction.reply({
    embeds: [embed],
    ephemeral: true,
    allowedMentions: { parse: [] },
  });
}

function createMatchId(): string {
  return `M-${Date.now().toString(36).toUpperCase()}-${randomUUID().slice(0, 4).toUpperCase()}`;
}

function createVetoState(): Match["veto_state"] {
  return {
    started: false,
    action_index: 0,
    remaining_maps: [...MAP_POOL],
    steps: [],
    message_id: null,
  };
}

function getAnnouncementEmbed(
  match: Match,
  teamA: Team,
  teamB: Team,
): EmbedBuilder {
  return new EmbedBuilder()
    .setColor(0xff4655)
    .setTitle(`Tournament Match · ${match.match_id}`)
    .setDescription(`**${match.team_a}** vs **${match.team_b}**`)
    .addFields(
      { name: "Format", value: match.format.toUpperCase(), inline: true },
      {
        name: "Coinflip winner / first turn",
        value: `**${match.first_turn_team}**`,
        inline: true,
      },
      {
        name: "Captains",
        value: `<@${teamA.captain_id}> · <@${teamB.captain_id}>`,
      },
      {
        name: "Start the veto",
        value: `Run \`/startmatch match_id:${match.match_id}\` in this channel.`,
      },
    );
}

function getTeamRosterIds(team: Team): string[] {
  return [...new Set([team.captain_id, ...team.member_ids].filter(Boolean))];
}

function formatTeamAttendanceField(
  team: Team,
  checkedInUserIds: string[],
  checkedInTimestamps?: Record<string, number>,
): string {
  const checkedInSet = new Set(checkedInUserIds);
  const rosterIds = getTeamRosterIds(team);
  const checkedIn = rosterIds.filter((id) => checkedInSet.has(id));
  const notCheckedIn = rosterIds.filter((id) => !checkedInSet.has(id));

  const checkedInText =
    checkedIn.length > 0
      ? checkedIn
          .map((id) => formatCheckedInPlayerLine(id, checkedInTimestamps))
          .join("\n")
      : "None";
  const notCheckedInText =
    notCheckedIn.length > 0
      ? notCheckedIn.map((id) => `<@${id}>`).join("\n")
      : "None";

  return `**Checked In:**\n${checkedInText}\n\n**Not Checked In:**\n${notCheckedInText}`;
}

function buildAttendanceEmbed(
  match: Match,
  teamA: Team,
  teamB: Team,
): EmbedBuilder {
  return new EmbedBuilder()
    .setColor(0x5865f2)
    .setTitle(`Match Attendance · ${match.match_id}`)
    .setDescription(
      `**${match.team_a}** vs **${match.team_b}**\nPlayers on either roster can run \`/checkin\` to mark themselves ready.\nRun \`/startmatch match_id:${match.match_id}\` in <#${match.veto_channel_id}> when ready to move players to voice.`,
    )
    .addFields(
      {
        name: match.team_a,
        value: formatTeamAttendanceField(
          teamA,
          match.checkedInUserIds,
          match.checkedInTimestamps,
        ),
      },
      {
        name: match.team_b,
        value: formatTeamAttendanceField(
          teamB,
          match.checkedInUserIds,
          match.checkedInTimestamps,
        ),
      },
    );
}

async function createMatch(
  interaction: ChatInputCommandInteraction,
  guild: Guild,
  guildId: string,
): Promise<void> {
  if (!(await requireTournamentOrganizer(interaction, guildId))) return;
  const teamAInput = interaction.options.getString("team_a", true);
  const teamBInput = interaction.options.getString("team_b", true);
  const gameTypeInput = interaction.options.getString("game_type", true);
  const gameType: GameType = gameTypeInput === "other" ? "other" : "valorant";
  const state = await getState();
  const teamA = findTeam(state.teams, guildId, teamAInput);
  const teamB = findTeam(state.teams, guildId, teamBInput);

  if (!teamA || !teamB) {
    await replyError(interaction, "Both teams must exist before creating a match.");
    return;
  }
  if (normalizeName(teamA.team_name) === normalizeName(teamB.team_name)) {
    await replyError(interaction, "Choose two different teams.");
    return;
  }
  if (!teamA.captain_id || !teamB.captain_id) {
    await replyError(
      interaction,
      "Assign a captain to each team with `/addteam` before creating a match.",
    );
    return;
  }
  if (
    state.matches.some(
      (match) =>
        match.guild_id === guildId &&
        match.status === "in_progress" &&
        [match.team_a, match.team_b].some(
          (name) =>
            normalizeName(name) === normalizeName(teamA.team_name) ||
            normalizeName(name) === normalizeName(teamB.team_name),
        ),
    )
  ) {
    await replyError(interaction, "One or both teams already have an active match.");
    return;
  }

  await interaction.deferReply({ ephemeral: true });
  const matchId = createMatchId();
  const firstTurnTeam =
    randomInt(0, 2) === 0 ? teamA.team_name : teamB.team_name;
  const format = FORMAT_CHOICES[randomInt(0, FORMAT_CHOICES.length)];
  let categoryId: string | null = null;
  let teamAVoiceId: string | null = null;
  let teamBVoiceId: string | null = null;
  let vetoChannelId: string | null = null;
  let saved = false;

  try {
    const category = await guild.channels.create({
      name: `TOURNAMENT MATCH: ${matchId}`,
      type: ChannelType.GuildCategory,
    });
    categoryId = category.id;

    const teamAVoice = await guild.channels.create({
      name: `${teamA.team_name} VC`,
      type: ChannelType.GuildVoice,
      parent: category.id,
    });
    teamAVoiceId = teamAVoice.id;

    const teamBVoice = await guild.channels.create({
      name: `${teamB.team_name} VC`,
      type: ChannelType.GuildVoice,
      parent: category.id,
    });
    teamBVoiceId = teamBVoice.id;

    const vetoChannel = await guild.channels.create({
      name: gameType === "other" ? "match-room" : "veto-room",
      type: ChannelType.GuildText,
      parent: category.id,
    });
    vetoChannelId = vetoChannel.id;

    const match: Match = {
      match_id: matchId,
      guild_id: guildId,
      team_a: teamA.team_name,
      team_b: teamB.team_name,
      first_turn_team: firstTurnTeam,
      format,
      category_id: category.id,
      veto_channel_id: vetoChannel.id,
      team_a_vc_id: teamAVoice.id,
      team_b_vc_id: teamBVoice.id,
      status: "in_progress",
      score_team_a: 0,
      score_team_b: 0,
      winner: "",
      completed_at: null,
      disqualified_team: null,
      disqualification_reason: null,
      previous_result: null,
      channels_deleted: false,
      gameType,
      checkedInUserIds: [],
      checkedInTimestamps: {},
      checkedInUsernames: {},
      checkinLog: null,
      attendanceMessage: null,
      veto_state: createVetoState(),
      created_at: new Date().toISOString(),
    };

    await updateState((currentState) => {
      currentState.matches.push(match);
    });
    saved = true;

    if (gameType === "other") {
      const postedMessage = await vetoChannel.send({
        embeds: [buildAttendanceEmbed(match, teamA, teamB)],
        allowedMentions: { parse: [] },
      });
      await updateState((currentState) => {
        const currentMatch = findMatch(currentState.matches, guildId, matchId);
        if (currentMatch) {
          currentMatch.attendanceMessage = {
            channelId: vetoChannel.id,
            messageId: postedMessage.id,
          };
        }
      });
      await interaction.editReply(
        `Match **${matchId}** created (**Other**). Attendance tracker posted in <#${vetoChannel.id}>.`,
      );
    } else {
      await vetoChannel.send({
        embeds: [getAnnouncementEmbed(match, teamA, teamB)],
        allowedMentions: { parse: [] },
      });
      await interaction.editReply(
        `Match **${matchId}** created as **${format.toUpperCase()}**. **${firstTurnTeam}** won the coinflip and acts first. Start it in <#${vetoChannel.id}>.`,
      );
    }
  } catch (error) {
    logger.error({ err: error, matchId }, "Failed to create match channels or announcement");
    if (saved) {
      await updateState((currentState) => {
        currentState.matches = currentState.matches.filter(
          (match) => match.match_id !== matchId,
        );
      });
    }

    const createdChannelIds = [
      vetoChannelId,
      teamBVoiceId,
      teamAVoiceId,
      categoryId,
    ].filter((channelId): channelId is string => channelId !== null);
    for (const channelId of createdChannelIds) {
      try {
        const channel = await guild.channels.fetch(channelId);
        await channel?.delete("Cleaning up an incomplete tournament match.");
      } catch (cleanupError) {
        logger.error(
          { err: cleanupError, channelId, matchId },
          "Could not clean up an incomplete match channel",
        );
      }
    }
    await interaction.editReply(
      "The match could not be created. Check the bot's Manage Channels and Send Messages permissions, then try again.",
    );
  }
}

function getActionsForMatch(match: Match): VetoActionKind[] {
  return ACTION_KINDS[match.format];
}

function getCurrentAction(
  match: Match,
): { team_name: string; kind: VetoActionKind } | null {
  const kind = getActionsForMatch(match)[match.veto_state.action_index];
  if (!kind) return null;
  const otherTeam = match.first_turn_team === match.team_a ? match.team_b : match.team_a;
  return {
    team_name:
      match.veto_state.action_index % 2 === 0
        ? match.first_turn_team
        : otherTeam,
    kind,
  };
}

function getTeamForVetoTurn(state: Awaited<ReturnType<typeof getState>>, match: Match, teamName: string): Team | undefined {
  return findTeam(state.teams, match.guild_id, teamName);
}

function makeVetoEmbed(match: Match): EmbedBuilder {
  const action = getCurrentAction(match);
  const history = match.veto_state.steps.length
    ? match.veto_state.steps
        .map(
          (step) =>
            `• **${step.team_name}** ${step.kind === "ban" ? "banned" : "picked"} ${step.map}`,
        )
        .join("\n")
    : "No maps selected yet.";

  return new EmbedBuilder()
    .setColor(0xff4655)
    .setTitle(`${match.format.toUpperCase()} Map Veto · ${match.match_id}`)
    .setDescription(
      action
        ? `**${action.team_name}** — ${action.kind === "ban" ? "ban" : "pick"} a map.`
        : "The map veto is complete.",
    )
    .addFields(
      { name: "Veto history", value: history },
      {
        name: "Maps remaining",
        value: match.veto_state.remaining_maps.join(", ") || "None",
      },
    );
}

function makeVetoComponents(match: Match): ActionRowBuilder<StringSelectMenuBuilder>[] {
  const action = getCurrentAction(match);
  if (!action) return [];
  const menu = new StringSelectMenuBuilder()
    .setCustomId(`veto:${match.match_id}`)
    .setPlaceholder(`${action.team_name}: ${action.kind} a map`)
    .setMinValues(1)
    .setMaxValues(1)
    .addOptions(
      match.veto_state.remaining_maps.map((map) => ({ label: map, value: map })),
    );
  return [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu)];
}

async function startMatch(
  interaction: ChatInputCommandInteraction,
  guild: Guild,
  guildId: string,
): Promise<void> {
  const matchId = interaction.options.getString("match_id", true);
  const state = await getState();
  const match = findMatch(state.matches, guildId, matchId);
  if (!match) {
    await replyError(interaction, `Match **${matchId}** was not found.`);
    return;
  }
  if (interaction.channelId !== match.veto_channel_id) {
    await replyError(interaction, `Run this command in <#${match.veto_channel_id}>.`);
    return;
  }
  if (match.status !== "in_progress") {
    await replyError(interaction, "This match is no longer in progress.");
    return;
  }

  if (match.gameType === "other") {
    const teamA = findTeam(state.teams, guildId, match.team_a);
    const teamB = findTeam(state.teams, guildId, match.team_b);
    const isParticipantCaptain =
      interaction.user.id === teamA?.captain_id ||
      interaction.user.id === teamB?.captain_id;

    if (
      !isParticipantCaptain &&
      !(await isTournamentOrganizer(interaction, guildId, state))
    ) {
      await replyError(
        interaction,
        "Only a participating team captain or a tournament organizer can start this match.",
      );
      return;
    }

    await interaction.deferReply();
    await moveTeamMembers(guild, match);
    await interaction.editReply({
      embeds: [
        new EmbedBuilder()
          .setColor(0x57f287)
          .setTitle(`Match Started · ${match.match_id}`)
          .setDescription(
            `**${match.team_a}** vs **${match.team_b}**\nConnected team members in voice channels have been moved to <#${match.team_a_vc_id}> and <#${match.team_b_vc_id}>.`,
          ),
      ],
      allowedMentions: { parse: [] },
    });
    logger.info(
      { matchId: match.match_id, guildId: guild.id, gameType: "other" },
      "Non-Valorant match started and voice members moved",
    );
    return;
  }

  if (match.veto_state.started) {
    await replyError(interaction, "This match's map veto has already started.");
    return;
  }

  const firstTeam = getTeamForVetoTurn(state, match, match.first_turn_team);
  if (!firstTeam?.captain_id) {
    await replyError(interaction, "The first-turn team does not have a captain assigned.");
    return;
  }
  if (
    interaction.user.id !== firstTeam.captain_id &&
    !(await isTournamentOrganizer(interaction, guildId, state))
  ) {
    await replyError(
      interaction,
      `Only ${match.first_turn_team}'s captain or a tournament organizer can start this veto.`,
    );
    return;
  }

  const reserved = await updateState((currentState) => {
    const currentMatch = findMatch(currentState.matches, guildId, match.match_id);
    if (
      !currentMatch ||
      currentMatch.status !== "in_progress" ||
      currentMatch.veto_state.started
    ) {
      return false;
    }
    currentMatch.veto_state.started = true;
    return true;
  });
  if (!reserved) {
    await replyError(interaction, "This match has already started.");
    return;
  }

  try {
    await interaction.reply({
      embeds: [makeVetoEmbed(match)],
      components: makeVetoComponents(match),
    });
    const message = await interaction.fetchReply();
    await updateState((currentState) => {
      const currentMatch = findMatch(currentState.matches, guildId, match.match_id);
      if (currentMatch?.status === "in_progress") {
        currentMatch.veto_state.message_id = message.id;
      }
    });
    logger.info({ matchId: match.match_id, guildId: guild.id }, "Match veto started");
  } catch (error) {
    await updateState((currentState) => {
      const currentMatch = findMatch(currentState.matches, guildId, match.match_id);
      if (currentMatch?.status === "in_progress") {
        currentMatch.veto_state.started = false;
        currentMatch.veto_state.message_id = null;
      }
    });
    throw error;
  }
}

async function checkIn(
  interaction: ChatInputCommandInteraction,
  guild: Guild,
  guildId: string,
): Promise<void> {
  const userId = interaction.user.id;
  const state = await getState();
  const activeOtherMatches = state.matches.filter(
    (candidate) =>
      candidate.guild_id === guildId &&
      candidate.status === "in_progress" &&
      candidate.gameType === "other",
  );

  if (activeOtherMatches.length === 0) {
    await replyError(interaction, "There is no active match currently created.");
    return;
  }

  let matchedEntry: { match: Match; team: Team; teamA: Team; teamB: Team } | null =
    null;

  for (const candidateMatch of activeOtherMatches) {
    const teamA = findTeam(state.teams, guildId, candidateMatch.team_a);
    const teamB = findTeam(state.teams, guildId, candidateMatch.team_b);
    if (!teamA || !teamB) continue;

    if (getTeamRosterIds(teamA).includes(userId)) {
      matchedEntry = { match: candidateMatch, team: teamA, teamA, teamB };
      break;
    }
    if (getTeamRosterIds(teamB).includes(userId)) {
      matchedEntry = { match: candidateMatch, team: teamB, teamA, teamB };
      break;
    }
  }

  if (!matchedEntry) {
    await replyError(
      interaction,
      "Only members of a participating team can use /checkin.",
    );
    return;
  }

  if (matchedEntry.match.checkedInUserIds.includes(userId)) {
    await replyError(
      interaction,
      `You are already checked in for **${matchedEntry.team.team_name}**.`,
    );
    return;
  }

  await interaction.deferReply({ ephemeral: true });

  const updateResult = await updateState((currentState) => {
    const currentMatch = findMatch(
      currentState.matches,
      guildId,
      matchedEntry.match.match_id,
    );
    if (
      !currentMatch ||
      currentMatch.status !== "in_progress" ||
      currentMatch.gameType !== "other"
    ) {
      return { kind: "no-active-match" as const };
    }

    const currentTeamA = findTeam(currentState.teams, guildId, currentMatch.team_a);
    const currentTeamB = findTeam(currentState.teams, guildId, currentMatch.team_b);
    if (!currentTeamA || !currentTeamB) {
      return { kind: "not-member" as const };
    }

    const userTeam = getTeamRosterIds(currentTeamA).includes(userId)
      ? currentTeamA
      : getTeamRosterIds(currentTeamB).includes(userId)
        ? currentTeamB
        : null;
    if (!userTeam) {
      return { kind: "not-member" as const };
    }

    if (currentMatch.checkedInUserIds.includes(userId)) {
      return {
        kind: "already-checked-in" as const,
        teamName: userTeam.team_name,
      };
    }

    const checkedInAt = Math.floor(Date.now() / 1000);
    currentMatch.checkedInUserIds.push(userId);
    currentMatch.checkedInTimestamps ??= {};
    currentMatch.checkedInTimestamps[userId] = checkedInAt;
    currentMatch.checkedInUsernames ??= {};
    currentMatch.checkedInUsernames[userId] = interaction.user.username;
    return {
      kind: "checked-in" as const,
      match: currentMatch,
      teamName: userTeam.team_name,
      teamA: currentTeamA,
      teamB: currentTeamB,
      checkedInAt,
    };
  });

  if (updateResult.kind === "no-active-match") {
    await interaction.editReply("There is no active match currently created.");
    return;
  }
  if (updateResult.kind === "not-member") {
    await interaction.editReply("Only members of a participating team can use /checkin.");
    return;
  }
  if (updateResult.kind === "already-checked-in") {
    await interaction.editReply(
      `You are already checked in for **${updateResult.teamName}**.`,
    );
    return;
  }

  const { match: updatedMatch, teamName, teamA, teamB, checkedInAt } = updateResult;
  if (updatedMatch.attendanceMessage) {
    try {
      const channel = await guild.channels.fetch(
        updatedMatch.attendanceMessage.channelId,
      );
      if (channel?.isTextBased()) {
        const message = await channel.messages.fetch(
          updatedMatch.attendanceMessage.messageId,
        );
        await message.edit({
          embeds: [buildAttendanceEmbed(updatedMatch, teamA, teamB)],
          allowedMentions: { parse: [] },
        });
      }
    } catch (error) {
      logger.warn(
        { err: error, matchId: updatedMatch.match_id },
        "Could not update attendance embed after /checkin",
      );
    }
  }

  await interaction.editReply(
    `You have successfully checked in for **${teamName}** at ${formatDiscordShortTime(checkedInAt)}.`,
  );
}

function getScheduleLines(match: Match): string[] {
  const picks = match.veto_state.steps.filter((step) => step.kind === "pick");
  const lines = picks.map(
    (step, index) => `**Map ${index + 1} — ${step.team_name}:** ${step.map}`,
  );
  const decider = match.veto_state.remaining_maps[0] ?? "Not available";
  lines.push(`**Map ${picks.length + 1} — Decider:** ${decider}`);
  return lines;
}

export async function handleVetoSelection(
  interaction: StringSelectMenuInteraction,
): Promise<void> {
  const matchId = interaction.customId.slice("veto:".length);
  const guildId = interaction.guildId;
  if (!guildId || !matchId) {
    await interaction.reply({ content: "This veto menu is invalid.", ephemeral: true });
    return;
  }

  const state = await getState();
  const match = findMatch(state.matches, guildId, matchId);
  if (!match || match.status !== "in_progress" || !match.veto_state.started) {
    await interaction.reply({
      content: "This match is not accepting veto selections.",
      ephemeral: true,
    });
    return;
  }
  if (
    interaction.channelId !== match.veto_channel_id ||
    interaction.message.id !== match.veto_state.message_id
  ) {
    await interaction.reply({
      content: "This is not the active veto menu for this match.",
      ephemeral: true,
    });
    return;
  }

  const action = getCurrentAction(match);
  if (!action) {
    await interaction.reply({ content: "The veto is already complete.", ephemeral: true });
    return;
  }
  const team = getTeamForVetoTurn(state, match, action.team_name);
  if (!team?.captain_id) {
    await interaction.reply({
      content: "The current team does not have a captain assigned.",
      ephemeral: true,
    });
    return;
  }
  if (interaction.user.id !== team.captain_id && !isBypassUser(interaction.user.id)) {
    await interaction.reply({
      content: `It is **${action.team_name}**'s turn. Only that team's captain can select a map.`,
      ephemeral: true,
    });
    return;
  }

  const selectedMap = interaction.values[0];
  if (!match.veto_state.remaining_maps.includes(selectedMap)) {
    await interaction.reply({
      content: "That map is no longer available. Use the current dropdown options.",
      ephemeral: true,
    });
    return;
  }

  const updatedMatch = await updateState((currentState) => {
    const currentMatch = findMatch(currentState.matches, guildId, matchId);
    if (
      !currentMatch ||
      currentMatch.status !== "in_progress" ||
      !currentMatch.veto_state.started
    ) {
      return null;
    }
    const currentAction = getCurrentAction(currentMatch);
    const currentTeam = currentAction
      ? getTeamForVetoTurn(currentState, currentMatch, currentAction.team_name)
      : undefined;
    if (
      !currentAction ||
      (currentTeam?.captain_id !== interaction.user.id &&
        !isBypassUser(interaction.user.id)) ||
      !currentMatch.veto_state.remaining_maps.includes(selectedMap)
    ) {
      return null;
    }

    currentMatch.veto_state.steps.push({
      team_name: currentAction.team_name,
      kind: currentAction.kind,
      map: selectedMap,
    });
    currentMatch.veto_state.remaining_maps =
      currentMatch.veto_state.remaining_maps.filter((map) => map !== selectedMap);
    currentMatch.veto_state.action_index += 1;
    if (
      currentMatch.veto_state.action_index >=
      getActionsForMatch(currentMatch).length
    ) {
    }
    return currentMatch;
  });

  if (!updatedMatch) {
    await interaction.reply({
      content: "The veto changed before your selection could be applied. Use the current dropdown.",
      ephemeral: true,
    });
    return;
  }

  const complete =
    updatedMatch.veto_state.action_index >= getActionsForMatch(updatedMatch).length;
  const embed = makeVetoEmbed(updatedMatch);
  if (complete) {
    embed
      .setTitle(`${updatedMatch.format.toUpperCase()} Final Map Schedule · ${updatedMatch.match_id}`)
      .setDescription("The veto is complete. Team members in voice will be moved to their match channels.")
      .addFields({ name: "Final schedule", value: getScheduleLines(updatedMatch).join("\n") });
  }

  await interaction.update({
    embeds: [embed],
    components: complete ? [] : makeVetoComponents(updatedMatch),
  });

  if (complete && interaction.guild) {
    await moveTeamMembers(interaction.guild, updatedMatch);
  }
}

async function moveTeamMembers(guild: Guild, match: Match): Promise<void> {
  const state = await getState();
  const teamA = findTeam(state.teams, match.guild_id, match.team_a);
  const teamB = findTeam(state.teams, match.guild_id, match.team_b);
  const rosters = [
    { ids: teamA?.member_ids ?? [], channelId: match.team_a_vc_id },
    { ids: teamB?.member_ids ?? [], channelId: match.team_b_vc_id },
  ];

  for (const roster of rosters) {
    for (const userId of roster.ids) {
      try {
        const member = await guild.members.fetch(userId);
        if (!member.voice.channelId) continue;
        await member.voice.setChannel(roster.channelId, `Moving roster after ${match.match_id} veto`);
      } catch {
        // Missing members and voice permissions should not stop the rest of the roster moving.
      }
    }
  }
}

function getWinRate(team: Team): number {
  const games = team.wins + team.losses;
  return games === 0 ? 0 : (team.wins / games) * 100;
}

async function showLeaderboard(
  interaction: ChatInputCommandInteraction,
  guildId: string,
): Promise<void> {
  const state = await getState();
  const teams = state.teams
    .filter((team) => team.guild_id === guildId)
    .sort(
      (a, b) =>
        b.wins - a.wins ||
        getWinRate(b) - getWinRate(a) ||
        a.team_name.localeCompare(b.team_name),
    )
    .slice(0, 10);

  const description = teams.length
    ? teams
        .map(
          (team, index) =>
            `**${index + 1}. ${team.team_name}** — ${team.wins}-${team.losses} · ${getWinRate(team).toFixed(1)}%`,
        )
        .join("\n")
    : "No teams are registered yet.";

  await interaction.reply({
    embeds: [
      new EmbedBuilder()
        .setColor(0xff4655)
        .setTitle("Tournament Leaderboard")
        .setDescription(description),
    ],
  });
}

function getHistoryMatches(
  allMatches: readonly Match[],
  guildId: string,
  requestedTeam: string | null,
): Match[] {
  return allMatches
    .filter(
      (match) =>
        match.guild_id === guildId &&
        (match.status === "completed" || match.status === "disqualified") &&
        (!requestedTeam ||
          normalizeName(match.team_a) === normalizeName(requestedTeam) ||
          normalizeName(match.team_b) === normalizeName(requestedTeam)),
    )
    .sort((a, b) =>
      (b.completed_at ?? b.created_at).localeCompare(a.completed_at ?? a.created_at),
    );
}

function formatHistoryMatch(match: Match): string {
  const date = new Date(match.completed_at ?? match.created_at).toLocaleString(
    "en-US",
    { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" },
  );
  const logLine = match.checkinLog
    ? `\n**Check-in log:** Saved (\`${match.checkinLog.filename}\`) — use the button below`
    : "";
  if (match.status === "disqualified") {
    const previousScore = match.previous_result
      ? `\nVoided score: ${match.team_a} ${match.previous_result.score_team_a} - ${match.previous_result.score_team_b} ${match.team_b}`
      : "";
    const reason = match.disqualification_reason
      ? `\nReason: ${match.disqualification_reason}`
      : "";
    return `**Default winner:** ${match.winner}\n**Disqualified:** ${match.disqualified_team ?? "Unknown team"}${reason}${previousScore}\n**Date (UTC):** ${date}${logLine}`;
  }
  return `**Winner:** ${match.winner}\n**Score:** ${match.team_a} ${match.score_team_a} - ${match.score_team_b} ${match.team_b}\n**Date (UTC):** ${date}${logLine}`;
}

function buildHistoryPayload(
  allMatches: readonly Match[],
  guildId: string,
  ownerId: string,
  requestedTeam: string | null,
  requestedPage: number,
): {
  embeds: EmbedBuilder[];
  components: ActionRowBuilder<ButtonBuilder>[];
  allowedMentions: { parse: [] };
} {
  const matches = getHistoryMatches(allMatches, guildId, requestedTeam);
  if (matches.length === 0) {
    return {
      embeds: [
        new EmbedBuilder()
          .setColor(0xff4655)
          .setTitle("Match History")
          .setDescription(
            requestedTeam
              ? `No completed or disqualified matches found for **${requestedTeam}**.`
              : "No completed or disqualified matches have been recorded yet.",
          ),
      ],
      components: [],
      allowedMentions: { parse: [] },
    };
  }

  const paged = paginateMatches(matches, requestedPage, HISTORY_PAGE_SIZE);
  const title = requestedTeam
    ? `Match History · ${requestedTeam}`
    : "Match History";

  const embed = new EmbedBuilder()
    .setColor(0xff4655)
    .setTitle(title)
    .setFooter({
      text: `Page ${paged.page + 1} of ${paged.totalPages} · ${paged.totalItems} match${paged.totalItems === 1 ? "" : "es"}`,
    });

  for (const match of paged.items) {
    embed.addFields({
      name: `${match.match_id} · ${match.format.toUpperCase()} · ${match.team_a} vs ${match.team_b}`,
      value: formatHistoryMatch(match),
    });
  }

  const navRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(
        buildHistoryPageCustomId("prev", ownerId, paged.page - 1, requestedTeam),
      )
      .setLabel("Previous")
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(paged.page <= 0),
    new ButtonBuilder()
      .setCustomId(`hist:indicator:${ownerId}:${paged.page}`)
      .setLabel(`Page ${paged.page + 1} / ${paged.totalPages}`)
      .setStyle(ButtonStyle.Primary)
      .setDisabled(true),
    new ButtonBuilder()
      .setCustomId(
        buildHistoryPageCustomId("next", ownerId, paged.page + 1, requestedTeam),
      )
      .setLabel("Next")
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(paged.page >= paged.totalPages - 1),
  );

  const components: ActionRowBuilder<ButtonBuilder>[] = [navRow];

  const logButtons = paged.items
    .filter((match) => Boolean(match.checkinLog))
    .slice(0, 5)
    .map((match) =>
      new ButtonBuilder()
        .setCustomId(buildHistoryLogCustomId(ownerId, match.match_id))
        .setLabel(`Log ${match.match_id}`.slice(0, 80))
        .setStyle(ButtonStyle.Secondary),
    );

  if (logButtons.length > 0) {
    components.push(new ActionRowBuilder<ButtonBuilder>().addComponents(...logButtons));
  }

  return {
    embeds: [embed],
    components,
    allowedMentions: { parse: [] },
  };
}

async function showHistory(
  interaction: ChatInputCommandInteraction,
  guildId: string,
): Promise<void> {
  const requestedTeam = interaction.options.getString("team_name")?.trim() || null;
  const state = await getState();
  await interaction.reply(
    buildHistoryPayload(
      state.matches,
      guildId,
      interaction.user.id,
      requestedTeam,
      0,
    ),
  );
}

export async function handleHistoryButton(
  interaction: ButtonInteraction,
): Promise<void> {
  const guildId = interaction.guildId;
  const parsed = parseHistoryPageCustomId(interaction.customId);
  if (!guildId || !parsed) {
    await interaction.reply({
      content: "This history button is no longer valid.",
      ephemeral: true,
    });
    return;
  }

  if (interaction.user.id !== parsed.ownerId) {
    await interaction.reply({
      content: "Only the user who ran `/history` can use these buttons.",
      ephemeral: true,
    });
    return;
  }

  const state = await getState();
  await interaction.update(
    buildHistoryPayload(
      state.matches,
      guildId,
      parsed.ownerId,
      parsed.teamFilter,
      parsed.targetPage,
    ),
  );
}

export async function handleHistoryLogButton(
  interaction: ButtonInteraction,
): Promise<void> {
  const guildId = interaction.guildId;
  const parsed = parseHistoryLogCustomId(interaction.customId);
  if (!guildId || !parsed) {
    await interaction.reply({
      content: "This check-in log button is no longer valid.",
      ephemeral: true,
    });
    return;
  }

  if (interaction.user.id !== parsed.ownerId) {
    await interaction.reply({
      content: "Only the user who ran `/history` can download this check-in log.",
      ephemeral: true,
    });
    return;
  }

  const state = await getState();
  const match = findMatch(state.matches, guildId, parsed.matchId);
  if (!match?.checkinLog) {
    await interaction.reply({
      content: `No saved check-in log was found for match **${parsed.matchId}**.`,
      ephemeral: true,
    });
    return;
  }

  const attachment = new AttachmentBuilder(
    Buffer.from(match.checkinLog.content, "utf8"),
    { name: match.checkinLog.filename },
  );

  await interaction.reply({
    content: `Check-in log for **${match.match_id}** (${match.team_a} vs ${match.team_b}):`,
    files: [attachment],
    ephemeral: true,
    allowedMentions: { parse: [] },
  });
}

async function endMatch(
  interaction: ChatInputCommandInteraction,
  guild: Guild,
  guildId: string,
): Promise<void> {
  if (!(await requireTournamentOrganizer(interaction, guildId))) return;
  const matchId = interaction.options.getString("match_id", true);
  const scoreA = interaction.options.getInteger("score_team_a", true);
  const scoreB = interaction.options.getInteger("score_team_b", true);
  if (scoreA === scoreB) {
    await replyError(interaction, "A match score cannot be tied. Enter the final winning score.");
    return;
  }

  await interaction.deferReply({ ephemeral: true });
  const result = await updateState((state) => {
    const match = findMatch(state.matches, guildId, matchId);
    if (!match) return { kind: "missing" as const };
    if (match.status !== "in_progress") {
      return { kind: "not-in-progress" as const };
    }
    const teamA = findTeam(state.teams, guildId, match.team_a);
    const teamB = findTeam(state.teams, guildId, match.team_b);
    if (!teamA || !teamB) return { kind: "missing-team" as const };

    const winner = scoreA > scoreB ? teamA : teamB;
    const loser = winner === teamA ? teamB : teamA;
    const completedAt = new Date().toISOString();
    match.checkinLog = buildCheckinLogRecord(
      match,
      teamA,
      teamB,
      `Completed — ${winner.team_name} won (${scoreA}-${scoreB})`,
      completedAt,
    );
    winner.wins += 1;
    loser.losses += 1;
    match.score_team_a = scoreA;
    match.score_team_b = scoreB;
    match.winner = winner.team_name;
    match.status = "completed";
    match.completed_at = completedAt;
    match.gameType = null;
    match.checkedInUserIds = [];
    match.checkedInTimestamps = {};
    match.checkedInUsernames = {};
    match.attendanceMessage = null;
    return { kind: "completed" as const, match };
  });

  if (result.kind === "missing") {
    await interaction.editReply(`Match **${matchId}** was not found.`);
    return;
  }
  if (result.kind === "not-in-progress") {
    await interaction.editReply("Only an in-progress match can be ended.");
    return;
  }
  if (result.kind === "missing-team") {
    await interaction.editReply("The match's teams could not be found; no result was recorded.");
    return;
  }

  const match = result.match;
  const embed = new EmbedBuilder()
    .setColor(0x57f287)
    .setTitle(`Match Result · ${match.match_id} · ${match.format.toUpperCase()}`)
    .addFields(
      {
        name: "Final score",
        value: `**${match.team_a}** ${scoreA} - ${scoreB} **${match.team_b}**`,
      },
      { name: "Winner", value: `🏆 **${match.winner}**` },
      {
        name: "Cleanup",
        value: `An administrator can run \`/removematch match_id:${match.match_id}\` to delete the match channels.`,
      },
    );

  try {
    const channel = await guild.channels.fetch(match.veto_channel_id);
    if (!channel?.isTextBased() || !("send" in channel)) {
      throw new Error("The match veto channel is missing or is not a text channel.");
    }
    await channel.send({ embeds: [embed], allowedMentions: { parse: [] } });
    await interaction.editReply(
      `Result saved. **${match.winner}** won; team records were updated and check-in log \`${match.checkinLog?.filename ?? ""}\` was archived to \`/history\`.`,
    );
  } catch (error) {
    logger.error({ err: error, matchId }, "Could not post the match result embed");
    await interaction.editReply(
      `Result saved, team records updated, and check-in log \`${match.checkinLog?.filename ?? ""}\` archived to \`/history\`, but the result embed could not be posted to the match's veto-room.`,
    );
  }
}

async function canDisqualify(
  interaction: ChatInputCommandInteraction,
  guildId: string,
): Promise<boolean> {
  const hasAdministrator = Boolean(
    interaction.memberPermissions?.has(PermissionFlagsBits.Administrator),
  );
  const hasManageChannels = Boolean(
    interaction.memberPermissions?.has(PermissionFlagsBits.ManageChannels),
  );
  if (isBypassUser(interaction.user.id) || hasAdministrator || hasManageChannels) {
    return true;
  }
  const state = await getState();
  return canUseDisqualifyCommand({
    userId: interaction.user.id,
    hasAdministrator: false,
    hasManageChannels: false,
    memberRoleIds: getMemberRoleIds(interaction),
    managerRoleId: state.managerRoles?.[guildId] ?? null,
  });
}

async function disqualifyMatch(
  interaction: ChatInputCommandInteraction,
  _guild: Guild,
  guildId: string,
): Promise<void> {
  if (!(await canDisqualify(interaction, guildId))) {
    await replyError(
      interaction,
      "You need Administrator, Manage Channels, or the configured tournament manager role to disqualify a match.",
    );
    return;
  }

  const matchId = interaction.options.getString("match_id", true);
  const disqualifiedTeamName = interaction.options.getString("dq_team", true);
  const reason = interaction.options.getString("reason")?.trim() || null;
  await interaction.deferReply();

  const result = await updateState((state) => {
    const match = findMatch(state.matches, guildId, matchId);
    if (!match) return { kind: "missing" as const };
    if (match.status === "disqualified") return { kind: "already-disqualified" as const };
    if (match.status !== "in_progress" && match.status !== "completed") {
      return { kind: "invalid-status" as const };
    }

    const teamA = findTeam(state.teams, guildId, match.team_a);
    const teamB = findTeam(state.teams, guildId, match.team_b);
    const dqTeam = findTeam(state.teams, guildId, disqualifiedTeamName);
    if (!teamA || !teamB || !dqTeam) return { kind: "missing-team" as const };
    if (
      normalizeName(dqTeam.team_name) !== normalizeName(teamA.team_name) &&
      normalizeName(dqTeam.team_name) !== normalizeName(teamB.team_name)
    ) {
      return { kind: "not-in-match" as const };
    }

    const winner = dqTeam === teamA ? teamB : teamA;
    let previousResult: Match["previous_result"] = null;
    if (match.status === "completed") {
      const previousWinner =
        normalizeName(match.winner) === normalizeName(teamA.team_name)
          ? teamA
          : normalizeName(match.winner) === normalizeName(teamB.team_name)
            ? teamB
            : null;
      if (!previousWinner) return { kind: "invalid-previous-result" as const };
      const previousLoser = previousWinner === teamA ? teamB : teamA;
      if (previousWinner.wins < 1 || previousLoser.losses < 1) {
        return { kind: "stats-inconsistent" as const };
      }

      previousResult = {
        score_team_a: match.score_team_a,
        score_team_b: match.score_team_b,
        winner: match.winner,
      };
      previousWinner.wins -= 1;
      previousLoser.losses -= 1;
    }

    const completedAt = new Date().toISOString();
    if (!match.checkinLog) {
      match.checkinLog = buildCheckinLogRecord(
        match,
        teamA,
        teamB,
        `Disqualified — ${dqTeam.team_name} disqualified; ${winner.team_name} awarded win`,
        completedAt,
      );
    }

    winner.wins += 1;
    dqTeam.losses += 1;
    match.status = "disqualified";
    match.score_team_a = 0;
    match.score_team_b = 0;
    match.winner = winner.team_name;
    match.completed_at = completedAt;
    match.disqualified_team = dqTeam.team_name;
    match.disqualification_reason = reason;
    match.previous_result = previousResult;
    match.gameType = null;
    match.checkedInUserIds = [];
    match.checkedInTimestamps = {};
    match.checkedInUsernames = {};
    match.attendanceMessage = null;
    return { kind: "disqualified" as const, match };
  });

  if (result.kind === "missing") {
    await interaction.editReply(`Match **${matchId}** was not found.`);
    return;
  }
  if (result.kind === "already-disqualified") {
    await interaction.editReply("This match is already marked as disqualified; stats were not changed again.");
    return;
  }
  if (result.kind === "invalid-status") {
    await interaction.editReply("This match cannot be disqualified from its current status.");
    return;
  }
  if (result.kind === "missing-team") {
    await interaction.editReply("The match's teams could not be found; no stats were changed.");
    return;
  }
  if (result.kind === "not-in-match") {
    await interaction.editReply("Choose Team A or Team B from this match as the disqualified team.");
    return;
  }
  if (result.kind === "invalid-previous-result") {
    await interaction.editReply("The completed match has no valid recorded winner; no stats were changed.");
    return;
  }
  if (result.kind === "stats-inconsistent") {
    await interaction.editReply("Team records do not match the saved result; no stats were changed.");
    return;
  }

  const match = result.match;
  const embed = new EmbedBuilder()
    .setColor(0xed4245)
    .setTitle(`Match Disqualification · ${match.match_id}`)
    .setDescription(`**${match.disqualified_team}** has been disqualified from this match.`)
    .addFields(
      { name: "Format", value: match.format.toUpperCase(), inline: true },
      { name: "Default winner", value: `🏆 **${match.winner}**`, inline: true },
      {
        name: "Reason",
        value: match.disqualification_reason ?? "No reason provided.",
      },
    );
  if (match.previous_result) {
    embed.addFields({
      name: "Prior result voided",
      value: `${match.team_a} ${match.previous_result.score_team_a} - ${match.previous_result.score_team_b} ${match.team_b}`,
    });
  }
  await interaction.editReply({ embeds: [embed], allowedMentions: { parse: [] } });
}

function isUnknownChannelError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    Number(error.code) === 10003
  );
}

async function deleteIfPresent(guild: Guild, channelId: string): Promise<void> {
  try {
    const channel = await guild.channels.fetch(channelId);
    if (channel) await channel.delete("Tournament match cleanup.");
  } catch (error) {
    if (!isUnknownChannelError(error)) throw error;
  }
}

async function removeMatch(
  interaction: ChatInputCommandInteraction,
  guild: Guild,
  guildId: string,
): Promise<void> {
  if (!(await requireTournamentOrganizer(interaction, guildId))) return;
  const matchId = interaction.options.getString("match_id", true);
  const match = findMatch((await getState()).matches, guildId, matchId);
  if (!match) {
    await replyError(interaction, `Match **${matchId}** was not found.`);
    return;
  }

  await interaction.deferReply({ ephemeral: true });
  try {
    await deleteIfPresent(guild, match.team_a_vc_id);
    await deleteIfPresent(guild, match.team_b_vc_id);
    await deleteIfPresent(guild, match.veto_channel_id);
    await deleteIfPresent(guild, match.category_id);
    const cleanupResult = await updateState((state) => {
      const currentMatch = findMatch(state.matches, guildId, match.match_id);
      if (!currentMatch) return "removed";
      currentMatch.channels_deleted = true;
      if (
        currentMatch.status === "completed" ||
        currentMatch.status === "disqualified"
      ) {
        return "history-retained";
      }
      state.matches = state.matches.filter(
        (candidate) =>
          candidate.match_id !== match.match_id ||
          candidate.guild_id !== guildId,
      );
      return "removed";
    });
    await interaction.editReply(
      cleanupResult === "history-retained"
        ? `Match **${match.match_id}** channels were removed; its result remains in match history.`
        : `Match **${match.match_id}** and its generated channels were removed.`,
    );
  } catch (error) {
    logger.error({ err: error, matchId: match.match_id }, "Failed to remove match channels");
    await interaction.editReply(
      "Some match channels could not be deleted. The saved match remains so cleanup can be retried.",
    );
  }
}

const MAX_PURGE_SCAN_PAGES = 10;

async function purgeMessages(
  interaction: ChatInputCommandInteraction,
  guild: Guild,
): Promise<void> {
  if (!requireServerAdmin(interaction)) return;

  const channel = interaction.channel;
  if (
    !channel ||
    channel.isDMBased() ||
    !("bulkDelete" in channel) ||
    !("messages" in channel)
  ) {
    await replyError(
      interaction,
      "This command can only be used in a server text channel that supports bulk deletion.",
    );
    return;
  }

  const botMember = await guild.members.fetchMe().catch(() => null);
  const botPermissions = botMember ? channel.permissionsFor(botMember) : null;
  if (
    botPermissions &&
    (!botPermissions.has(PermissionFlagsBits.ManageMessages) ||
      !botPermissions.has(PermissionFlagsBits.ReadMessageHistory))
  ) {
    await replyError(
      interaction,
      "I need the Manage Messages and Read Message History permissions in this channel to purge messages.",
    );
    return;
  }

  const amount = interaction.options.getInteger("amount", true);
  const targetUser = interaction.options.getUser("user");
  const contentFilter = interaction.options.getString(
    "contains",
  ) as PurgeContentFilter | null;

  await interaction.deferReply();

  try {
    const replyMessage = await interaction.fetchReply();
    const matchedMessages: PurgeableMessageLike[] = [];
    let beforeId: string | undefined;
    const nowMs = Date.now();

    for (let page = 0; page < MAX_PURGE_SCAN_PAGES; page += 1) {
      const batch = await channel.messages.fetch({
        limit: 100,
        ...(beforeId ? { before: beforeId } : {}),
      });
      if (batch.size === 0) break;

      let reachedOlderThanFourteenDays = false;
      for (const message of batch.values()) {
        if (!isWithinBulkDeleteWindow(message.createdTimestamp, nowMs)) {
          reachedOlderThanFourteenDays = true;
          continue;
        }
        if (
          isMessageEligibleForPurge(message, {
            targetUserId: targetUser?.id,
            contentFilter,
            excludeMessageId: replyMessage.id,
            nowMs,
          })
        ) {
          matchedMessages.push(message);
          if (matchedMessages.length >= amount) break;
        }
      }

      if (
        matchedMessages.length >= amount ||
        reachedOlderThanFourteenDays ||
        batch.size < 100
      ) {
        break;
      }
      beforeId = batch.last()?.id;
      if (!beforeId) break;
    }

    const targetMessages = matchedMessages.slice(0, amount);
    const deletedMessages: PurgeableMessageLike[] = [];
    const matchedById = new Map(targetMessages.map((msg) => [msg.id, msg]));

    for (let offset = 0; offset < targetMessages.length; offset += 100) {
      const chunkIds = targetMessages.slice(offset, offset + 100).map((msg) => msg.id);
      const deleted = await channel.bulkDelete(chunkIds, true);
      for (const deletedId of deleted.keys()) {
        const original = matchedById.get(deletedId);
        if (original) deletedMessages.push(original);
      }
    }

    const deletedCount = deletedMessages.length;
    const freshGuild = await guild.fetch().catch(() => guild);
    const serverIconUrl =
      freshGuild.iconURL({ size: 256 }) ?? guild.iconURL({ size: 256 });
    const exactTypeLabel = describePurgedMessageTypes(
      contentFilter,
      deletedMessages,
    );

    const embed = new EmbedBuilder()
      .setColor(deletedCount > 0 ? 0x57f287 : 0xfee75c)
      .setTitle(deletedCount > 0 ? "Messages Purged" : "No Messages Purged")
      .setDescription(
        formatPurgeResultMessage(
          deletedCount,
          targetUser?.id,
          contentFilter,
          deletedMessages,
        ),
      )
      .addFields(
        { name: "Messages Purged", value: String(deletedCount), inline: true },
        {
          name: "User",
          value: targetUser ? `<@${targetUser.id}>` : "All users",
          inline: true,
        },
        { name: "Message Type", value: exactTypeLabel, inline: true },
      )
      .setFooter({
        text: freshGuild.name,
        ...(serverIconUrl ? { iconURL: serverIconUrl } : {}),
      })
      .setTimestamp();

    if (serverIconUrl) {
      embed.setThumbnail(serverIconUrl);
    }

    await interaction.editReply({
      content: "",
      embeds: [embed],
      allowedMentions: { parse: [] },
    });

    logger.info(
      {
        guildId: guild.id,
        channelId: channel.id,
        requestedAmount: amount,
        deletedCount,
        targetUserId: targetUser?.id,
        contentFilter: contentFilter ?? undefined,
        exactTypeLabel,
      },
      "Channel purge completed",
    );
  } catch (error) {
    logger.error(
      { err: error, guildId: guild.id, channelId: channel.id },
      "Failed to purge channel messages",
    );
    await interaction.editReply({
      content:
        "Could not purge messages in this channel. Verify that I have Manage Messages and Read Message History permissions.",
      allowedMentions: { parse: [] },
    });
  }
}

async function massGrantRole(
  interaction: ChatInputCommandInteraction,
  guild: Guild,
): Promise<void> {
  if (!requireServerAdmin(interaction)) return;

  const rawRole = interaction.options.getRole("role", true);
  const usersInput = interaction.options.getString("users", true);
  const userIds = extractUserIds(usersInput);

  if (userIds.length === 0) {
    await replyError(
      interaction,
      "Mention at least one user or provide valid user IDs (for example, @User1 @User2).",
    );
    return;
  }

  if (userIds.length > MAX_MASS_GRANT_USERS) {
    await replyError(
      interaction,
      `You can grant a role to at most ${MAX_MASS_GRANT_USERS} users at once (found ${userIds.length}).`,
    );
    return;
  }

  await interaction.deferReply();

  const role = await guild.roles.fetch(rawRole.id).catch(() => null);
  if (!role) {
    await interaction.editReply("That role could not be found in this server.");
    return;
  }

  const [botMember, callerMember] = await Promise.all([
    guild.members.fetchMe().catch(() => null),
    guild.members.fetch(interaction.user.id).catch(() => null),
  ]);

  const validation = validateRoleForMassGrant({
    roleId: role.id,
    guildId: guild.id,
    roleName: role.name,
    managed: role.managed,
    rolePosition: role.position,
    botHasManageRoles: Boolean(
      botMember?.permissions.has(PermissionFlagsBits.ManageRoles),
    ),
    botHighestPosition: botMember?.roles.highest.position ?? -1,
    callerIsOwnerOrBypass:
      isBypassUser(interaction.user.id) || interaction.user.id === guild.ownerId,
    callerHighestPosition: callerMember?.roles.highest.position ?? -1,
  });

  if (!validation.ok) {
    await interaction.editReply({
      content: validation.reason,
      allowedMentions: { parse: [] },
    });
    return;
  }

  const granted: string[] = [];
  const alreadyHad: string[] = [];
  const failed: string[] = [];

  for (const userId of userIds) {
    const member = await guild.members.fetch(userId).catch(() => null);
    if (!member) {
      failed.push(`<@${userId}> (not in server)`);
      continue;
    }

    if (member.roles.cache.has(role.id)) {
      alreadyHad.push(`<@${userId}>`);
      continue;
    }

    try {
      await member.roles.add(
        role,
        `Mass role grant by ${interaction.user.tag} (${interaction.user.id})`,
      );
      granted.push(`<@${userId}>`);
    } catch (error) {
      logger.warn(
        { err: error, guildId: guild.id, roleId: role.id, userId },
        "Failed to grant role to member in /massgrantrole",
      );
      failed.push(`<@${userId}> (permission or API error)`);
    }
  }

  const freshGuild = await guild.fetch().catch(() => guild);
  const serverIconUrl =
    freshGuild.iconURL({ size: 256 }) ?? guild.iconURL({ size: 256 });

  const embedColor =
    granted.length > 0 ? 0x57f287 : failed.length > 0 ? 0xed4245 : 0xfee75c;

  const embed = new EmbedBuilder()
    .setColor(embedColor)
    .setTitle("Mass Role Grant")
    .setDescription(
      `Granted <@&${role.id}> to **${granted.length}** of **${userIds.length}** user(s).`,
    )
    .addFields({
      name: `Granted (${granted.length})`,
      value: formatMassGrantListField(granted, "None"),
    });

  if (alreadyHad.length > 0) {
    embed.addFields({
      name: `Already Had Role (${alreadyHad.length})`,
      value: formatMassGrantListField(alreadyHad, "None"),
    });
  }

  if (failed.length > 0) {
    embed.addFields({
      name: `Failed (${failed.length})`,
      value: formatMassGrantListField(failed, "None", "\n"),
    });
  }

  embed
    .setFooter({
      text: freshGuild.name,
      ...(serverIconUrl ? { iconURL: serverIconUrl } : {}),
    })
    .setTimestamp();

  if (serverIconUrl) {
    embed.setThumbnail(serverIconUrl);
  }

  await interaction.editReply({
    embeds: [embed],
    allowedMentions: { parse: [] },
  });

  logger.info(
    {
      guildId: guild.id,
      roleId: role.id,
      requestedCount: userIds.length,
      grantedCount: granted.length,
      alreadyHadCount: alreadyHad.length,
      failedCount: failed.length,
    },
    "Mass role grant completed",
  );
}

async function managerSet(
  interaction: ChatInputCommandInteraction,
  guild: Guild,
  guildId: string,
): Promise<void> {
  if (!requireServerAdmin(interaction)) return;

  const rawRole = interaction.options.getRole("role", true);
  const validation = validateManagerRoleSelection(
    rawRole.id,
    guildId,
    Boolean(rawRole.managed),
    rawRole.name,
  );
  if (!validation.ok) {
    await replyError(interaction, validation.reason);
    return;
  }

  await interaction.deferReply();

  const previousRoleId = await updateState((state) => {
    state.managerRoles ??= {};
    const previous = state.managerRoles[guildId] ?? null;
    state.managerRoles[guildId] = rawRole.id;
    return previous;
  });

  const freshGuild = await guild.fetch().catch(() => guild);
  const serverIconUrl =
    freshGuild.iconURL({ size: 256 }) ?? guild.iconURL({ size: 256 });

  const embed = new EmbedBuilder()
    .setColor(0x57f287)
    .setTitle("Tournament Manager Role Updated")
    .setDescription(
      `Members with <@&${rawRole.id}> now have permission to use all tournament commands.`,
    )
    .addFields(
      { name: "Manager Role", value: `<@&${rawRole.id}>`, inline: true },
      {
        name: "Previous Role",
        value: previousRoleId ? `<@&${previousRoleId}>` : "None",
        inline: true,
      },
      {
        name: "Tournament Commands Granted",
        value:
          "`/createteam`, `/addteam`, `/removeteam`, `/creatematch`, `/startmatch`, `/endmatch`, `/disqualifymatch`, `/removematch`, `/teamlist`, `/teaminfo`, `/leaderboard`, `/history`",
      },
    )
    .setFooter({
      text: freshGuild.name,
      ...(serverIconUrl ? { iconURL: serverIconUrl } : {}),
    })
    .setTimestamp();

  if (serverIconUrl) {
    embed.setThumbnail(serverIconUrl);
  }

  await interaction.editReply({
    embeds: [embed],
    allowedMentions: { parse: [] },
  });

  logger.info(
    {
      guildId,
      managerRoleId: rawRole.id,
      previousManagerRoleId: previousRoleId ?? undefined,
      updatedBy: interaction.user.id,
    },
    "Tournament manager role updated",
  );
}
