import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  Client,
  Events,
  GatewayIntentBits,
  REST,
  Routes,
} from "discord.js";
import { logger } from "../lib/logger";
import { slashCommands } from "./commands";
import {
  handleAutocomplete,
  handleHistoryButton,
  handleHistoryLogButton,
  handleSlashCommand,
  handleVetoSelection,
} from "./handlers";
import {
  HISTORY_LOG_CUSTOM_ID_PREFIX,
  HISTORY_PAGE_CUSTOM_ID_PREFIX,
} from "./history";
import { closeStore, initializeState } from "./store";

export async function startBot(): Promise<Client> {
  const token = process.env.DISCORD_TOKEN;
  if (!token) {
    throw new Error(
      "DISCORD_TOKEN is missing. Set DISCORD_TOKEN in your environment before starting the bot.",
    );
  }

  const createBotClient = (includeMessageContent: boolean): Client => {
    const intents = [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildVoiceStates,
      GatewayIntentBits.GuildMembers,
      GatewayIntentBits.GuildMessages,
      ...(includeMessageContent ? [GatewayIntentBits.MessageContent] : []),
    ];

    const client = new Client({ intents });

    client.once(Events.ClientReady, async (readyClient) => {
      const rest = new REST({ version: "10" }).setToken(token);
      const guildId = process.env.DISCORD_GUILD_ID?.trim();
      const route = guildId
        ? Routes.applicationGuildCommands(readyClient.application.id, guildId)
        : Routes.applicationCommands(readyClient.application.id);

      try {
        await rest.put(route, {
          body: slashCommands.map((command) => command.toJSON()),
        });
        logger.info(
          {
            botUser: readyClient.user.tag,
            commandScope: guildId ? "guild" : "global",
            guildId: guildId || undefined,
          },
          "Valorant tournament bot is online and slash commands are registered",
        );
      } catch (error) {
        logger.error({ err: error }, "Could not register Discord slash commands");
      }
    });

    client.on(Events.InteractionCreate, async (interaction) => {
      try {
        if (interaction.isAutocomplete()) {
          await handleAutocomplete(interaction);
        } else if (interaction.isChatInputCommand()) {
          await handleSlashCommand(interaction);
        } else if (
          interaction.isStringSelectMenu() &&
          interaction.customId.startsWith("veto:")
        ) {
          await handleVetoSelection(interaction);
        } else if (interaction.isButton()) {
          if (interaction.customId.startsWith(HISTORY_PAGE_CUSTOM_ID_PREFIX)) {
            await handleHistoryButton(interaction);
          } else if (
            interaction.customId.startsWith(HISTORY_LOG_CUSTOM_ID_PREFIX)
          ) {
            await handleHistoryLogButton(interaction);
          }
        }
      } catch (error) {
        logger.error({ err: error }, "Unhandled Discord interaction error");
        if (interaction.isRepliable()) {
          const response = {
            content:
              "The command could not be completed. Check the bot logs for details.",
            ephemeral: true,
          };
          if (interaction.deferred || interaction.replied) {
            await interaction.followUp(response).catch(() => undefined);
          } else {
            await interaction.reply(response).catch(() => undefined);
          }
        }
      }
    });

    client.on(Events.Error, (error) => {
      logger.error({ err: error }, "Discord client error");
    });

    return client;
  };

  await initializeState();

  let activeClient = createBotClient(true);
  try {
    await activeClient.login(token);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message.toLowerCase().includes("disallowed intents")) {
      logger.warn(
        "Message Content Intent is not enabled in the Discord Developer Portal; reconnecting without it (/purge media/link filters will be limited until enabled).",
      );
      activeClient.destroy();
      activeClient = createBotClient(false);
      await activeClient.login(token);
    } else {
      throw error;
    }
  }

  const shutdown = () => {
    logger.info("Stopping Discord client");
    activeClient.destroy();
    void closeStore()
      .catch(() => undefined)
      .finally(() => process.exit(0));
  };

  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);

  return activeClient;
}

const currentFile = fileURLToPath(import.meta.url);
const isDirectExecution =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) === currentFile &&
  (currentFile.endsWith("/bot/index.ts") ||
    currentFile.endsWith("\\bot\\index.ts"));

if (isDirectExecution) {
  await startBot();
}
