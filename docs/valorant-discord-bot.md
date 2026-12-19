# Valorant Tournament Discord Bot

This Discord.js v14 bot manages Valorant team rosters, match channels, randomized match formats and turn order, captain-only map vetoes, and automatic voice-channel moves.

## Start the bot

The bot token is stored as the `DISCORD_TOKEN` Replit Secret. Start the **Valorant Tournament Bot** workflow, or run:

```sh
pnpm --filter @workspace/api-server run bot:dev
```

By default, slash commands are registered globally. For faster command updates while developing, set the non-secret environment variable `DISCORD_GUILD_ID` to the server ID. Remove it to return to global registration.

## Discord application setup

1. Create an application and bot in the Discord Developer Portal.
2. Enable the **Server Members Intent**, **Message Content Intent** (required for `/purge` media/link filters), and **Voice States Intent** under Bot settings. The bot requests the `Guilds`, `GuildMembers`, `GuildVoiceStates`, `GuildMessages`, and `MessageContent` gateway intents.
3. Invite it with the `bot` and `applications.commands` OAuth scopes. Grant it **Manage Channels**, **Manage Roles**, **Move Members**, **Manage Messages**, **Read Message History**, **View Channels**, **Send Messages**, **Embed Links**, and **Use Application Commands** permissions.
4. Add the bot token to Replit Secrets as `DISCORD_TOKEN`. Never put the token in source code or commit it.

## Commands

Organizer commands require the Discord **Manage Server** permission (or the configured tournament manager role for tournament commands):

- `/manager-set role` — *(Manage Server only)* designate a server role that can access and use all tournament commands (`/createteam`, `/addteam`, `/removeteam`, `/creatematch`, `/startmatch`, `/endmatch`, `/disqualifymatch`, `/removematch`).
- `/createteam team_name` — create an empty team record.
- `/addteam team_name team_members [team_captain]` — add mentioned members to the roster and optionally set or update the captain. Existing members are retained, updates are allowed even during an active match (refreshing live attendance embeds automatically), and a player cannot be on multiple teams.
- `/removeteam team_name` — delete a team that has no saved matches.
- `/creatematch team_a team_b game_type` — create a match category, two team voice channels, and a text channel (`veto-room` for Valorant or `match-room` for Other).
- `/endmatch match_id score_team_a score_team_b` — record a non-tied final score in the match's `veto-room`, archive a check-in `.txt` log to the database for `/history`, and update both teams' wins/losses.
- `/disqualifymatch match_id dq_team [reason]` — disqualify a participant team, archive any check-in `.txt` log not already saved, and award the opponent the default win. Requires **Administrator**, **Manage Channels**, or the configured tournament manager role.
- `/removematch match_id` — delete the match channels. Completed and disqualified records stay saved for history and stats; an in-progress match record is removed.
- `/purge amount [user] [contains]` — *(Manage Server only)* bulk-delete up to `amount` (1–100) matching messages from the current channel, optionally filtered by user and/or media/link type (`all`, `files`, `images`, `gifs`, `links`). Skips pinned messages and messages older than 14 days, then posts a public confirmation message.
- `/massgrantrole role users` — *(Manage Server only)* grant a server role to up to 50 mentioned users (or user IDs) at once, respecting role hierarchy, and post a summary embed.

Roster commands:

- `/teamlist` — show the registered teams and their roster counts.
- `/teaminfo [team_name]` — show a team's captain and members. Leave the option blank to look up your own team.
- `/leaderboard` — show the top 10 teams by wins, with win rate as the tiebreaker.
- `/history [team_name]` — browse completed and disqualified matches 5 per page with **Previous / Next** buttons, plus **Log** buttons to download each match's saved check-in `.txt` file.

`team_name`, `team_a`, and `team_b` offer autocomplete suggestions from this server's saved teams.

`/startmatch match_id` — start the map veto inside that match's `veto-room`. The captain of the coinflip winner or a server organizer can start it. The captain whose turn it is must make each dropdown selection.

Veto sequences:

- **Bo1:** six alternating bans; the final remaining map is the decider.
- **Bo3:** two alternating bans, two alternating picks, then two alternating bans; the final remaining map is the decider.
- **Bo7:** six alternating picks; the final remaining map is the decider.

Once the veto is complete, the bot posts the schedule and moves all roster members who are currently in a voice channel to their team's match voice channel. Players not connected to voice are skipped.

`/endmatch` accepts the final series score and rejects ties. `/disqualifymatch` can be used on an in-progress or completed match, but not a match already disqualified. If it reverses a completed result, the previous win/loss is removed before the default result is applied. The original score is retained in the history record as voided.

## Data and recovery

When `DATABASE_URL` is configured, teams and matches are stored persistently in PostgreSQL (`bot_state` table), surviving container restarts and redeployments. When `DATABASE_URL` is omitted, they are stored locally in `artifacts/api-server/data/valorant-bot-state.json` (and automatically seeded into an empty `bot_state` table if you later enable PostgreSQL). Older state versions are migrated automatically and backed up before being rewritten. Existing player rosters are retained; assign a captain to each existing team with `/addteam` before creating a match. Completed and disqualified records remain after `/removematch` deletes their channels, so leaderboard and history data are preserved. Local JSON state files are excluded from Git. Channel creation and deletion require the bot's **Manage Channels** permission; voice moves require **Move Members** and a role hierarchy that permits moving those players.
