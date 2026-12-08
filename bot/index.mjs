// CherryCloud Discord bot (discord.js) — pm2 persistent.
// Outbound REST + gateway WSS to discord.com. Set DISCORD_BOT_TOKEN for full login.
import { Client, GatewayIntentBits } from "discord.js";

const token = process.env.DISCORD_BOT_TOKEN;
const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent],
});

client.once("ready", () => {
  console.log(`[cherrybot] logged in as ${client.user?.tag} — gateway WSS established`);
});

client.on("messageCreate", async (m) => {
  if (m.content === "!ping") await m.reply("CherryCloud bot online");
  if (m.content === "!status") await m.reply(`up ${process.uptime().toFixed(0)}s on ${process.platform}`);
});

if (!token) {
  console.error("[cherrybot] DISCORD_BOT_TOKEN not set — gateway login will not start.");
  console.error("[cherrybot] Outbound reachability is still testable: curl https://discord.com/api/v10/gateway");
  process.exit(0);
}
client.login(token).catch((e) => {
  console.error("[cherrybot] login failed:", e.message);
  process.exit(1);
});
