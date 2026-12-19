import { SlashCommandBuilder } from "discord.js";

export const slashCommands = [
  new SlashCommandBuilder()
    .setName("createteam")
    .setDescription("Create a tournament team.")
    .addStringOption((option) =>
      option
        .setName("team_name")
        .setDescription("A unique team name.")
        .setRequired(true)
        .setAutocomplete(true)
        .setMinLength(1)
        .setMaxLength(32),
    ),
  new SlashCommandBuilder()
    .setName("addteam")
    .setDescription("Add roster members to a team and optionally set its captain.")
    .addStringOption((option) =>
      option
        .setName("team_name")
        .setDescription("The team to update.")
        .setRequired(true)
        .setAutocomplete(true)
        .setMaxLength(32),
    )
    .addStringOption((option) =>
      option
        .setName("team_members")
        .setDescription("Mention the team members, for example @Player1 @Player2.")
        .setRequired(true)
        .setMaxLength(1000),
    )
    .addUserOption((option) =>
      option
        .setName("team_captain")
        .setDescription("Optional: set or update the team's captain.")
        .setRequired(false),
    ),
  new SlashCommandBuilder()
    .setName("removeteam")
    .setDescription("Delete a tournament team.")
    .addStringOption((option) =>
      option
        .setName("team_name")
        .setDescription("The team to delete.")
        .setRequired(true)
        .setAutocomplete(true)
        .setMaxLength(32),
    ),
  new SlashCommandBuilder()
    .setName("teamlist")
    .setDescription("List tournament teams in this server."),
  new SlashCommandBuilder()
    .setName("teaminfo")
    .setDescription("Show a team's captain and roster, or your own team.")
    .addStringOption((option) =>
      option
        .setName("team_name")
        .setDescription("Optional team to look up.")
        .setRequired(false)
        .setAutocomplete(true)
        .setMaxLength(32),
    ),
  new SlashCommandBuilder()
    .setName("creatematch")
    .setDescription("Create a match with a random turn order and format.")
    .addStringOption((option) =>
      option
        .setName("team_a")
        .setDescription("Team A.")
        .setRequired(true)
        .setAutocomplete(true)
        .setMaxLength(32),
    )
    .addStringOption((option) =>
      option
        .setName("team_b")
        .setDescription("Team B.")
        .setRequired(true)
        .setAutocomplete(true)
        .setMaxLength(32),
    )
    .addStringOption((option) =>
      option
        .setName("game_type")
        .setDescription("The tournament game mode for this match.")
        .setRequired(true)
        .addChoices(
          { name: "Valorant", value: "valorant" },
          { name: "Other", value: "other" },
        ),
    ),
  new SlashCommandBuilder()
    .setName("startmatch")
    .setDescription("Start the match (map veto for Valorant, or voice move for Other).")
    .addStringOption((option) =>
      option
        .setName("match_id")
        .setDescription("The match ID shown when the match was created.")
        .setRequired(true)
        .setAutocomplete(true)
        .setMaxLength(32),
    ),
  new SlashCommandBuilder()
    .setName("checkin")
    .setDescription("Check in to your active non-Valorant tournament match."),
  new SlashCommandBuilder()
    .setName("endmatch")
    .setDescription("Record the final score and update the team records.")
    .addStringOption((option) =>
      option
        .setName("match_id")
        .setDescription("An in-progress match.")
        .setRequired(true)
        .setAutocomplete(true)
        .setMaxLength(32),
    )
    .addIntegerOption((option) =>
      option
        .setName("score_team_a")
        .setDescription("Team A's final score.")
        .setRequired(true)
        .setMinValue(0)
        .setMaxValue(99),
    )
    .addIntegerOption((option) =>
      option
        .setName("score_team_b")
        .setDescription("Team B's final score.")
        .setRequired(true)
        .setMinValue(0)
        .setMaxValue(99),
    ),
  new SlashCommandBuilder()
    .setName("leaderboard")
    .setDescription("Show this server's tournament standings."),
  new SlashCommandBuilder()
    .setName("history")
    .setDescription("Show recent completed or disqualified matches.")
    .addStringOption((option) =>
      option
        .setName("team_name")
        .setDescription("Optional team to filter by.")
        .setRequired(false)
        .setAutocomplete(true)
        .setMaxLength(32),
    ),
  new SlashCommandBuilder()
    .setName("disqualifymatch")
    .setDescription("Disqualify a team and award the match to its opponent.")
    .addStringOption((option) =>
      option
        .setName("match_id")
        .setDescription("The match to disqualify.")
        .setRequired(true)
        .setAutocomplete(true)
        .setMaxLength(32),
    )
    .addStringOption((option) =>
      option
        .setName("dq_team")
        .setDescription("The team being disqualified.")
        .setRequired(true)
        .setAutocomplete(true)
        .setMaxLength(32),
    )
    .addStringOption((option) =>
      option
        .setName("reason")
        .setDescription("Optional reason for the disqualification.")
        .setRequired(false)
        .setMaxLength(300),
    ),
  new SlashCommandBuilder()
    .setName("removematch")
    .setDescription("Delete a match and its generated Discord channels.")
    .addStringOption((option) =>
      option
        .setName("match_id")
        .setDescription("The match ID to clean up.")
        .setRequired(true)
        .setMaxLength(32),
    ),
  new SlashCommandBuilder()
    .setName("purge")
    .setDescription("Purge recent messages from this channel.")
    .addIntegerOption((option) =>
      option
        .setName("amount")
        .setDescription("Number of matching messages to delete (1-100).")
        .setRequired(true)
        .setMinValue(1)
        .setMaxValue(100),
    )
    .addUserOption((option) =>
      option
        .setName("user")
        .setDescription("Optional: only purge messages from this user.")
        .setRequired(false),
    )
    .addStringOption((option) =>
      option
        .setName("contains")
        .setDescription("Optional: only purge messages containing specific media or links.")
        .setRequired(false)
        .addChoices(
          { name: "All (Attachments, Files, Images, GIFs, Links)", value: "all" },
          { name: "Files & Attachments", value: "files" },
          { name: "Images", value: "images" },
          { name: "GIFs", value: "gifs" },
          { name: "Links / URLs", value: "links" },
        ),
    ),
  new SlashCommandBuilder()
    .setName("massgrantrole")
    .setDescription("Grant a role to multiple users at once.")
    .addRoleOption((option) =>
      option
        .setName("role")
        .setDescription("The role to grant to the specified users.")
        .setRequired(true),
    )
    .addStringOption((option) =>
      option
        .setName("users")
        .setDescription("Mention users (@User1 @User2) or paste user IDs (up to 50).")
        .setRequired(true)
        .setMaxLength(2000),
    ),
  new SlashCommandBuilder()
    .setName("manager-set")
    .setDescription("Set a role with access to all tournament commands.")
    .addRoleOption((option) =>
      option
        .setName("role")
        .setDescription("The role to grant access to all tournament commands.")
        .setRequired(true),
    ),
].map((command) => command.setDMPermission(false));
