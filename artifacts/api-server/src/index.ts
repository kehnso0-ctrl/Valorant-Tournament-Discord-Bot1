import app from "./app";
import { startBot } from "./bot/index";
import { logger } from "./lib/logger";

const rawPort = process.env["PORT"] ?? "3000";
const port = Number(rawPort);

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

app.listen(port, "0.0.0.0", (err) => {
  if (err) {
    logger.error({ err }, "Error listening on port");
    process.exit(1);
  }

  logger.info({ port, host: "0.0.0.0" }, "Server listening");

  if (process.env.DISCORD_TOKEN) {
    startBot().catch((botErr) => {
      logger.error({ err: botErr }, "Failed to start Discord bot");
    });
  } else {
    logger.info(
      "DISCORD_TOKEN is not set — API server running without Discord bot",
    );
  }
});
