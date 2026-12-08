// pm2 process file for HOST-level bots (optional). Inside containers, the
// template ships /opt/cherrybot + pm2 already; run: pm2 start /opt/cherrybot/ecosystem.config.cjs
module.exports = {
  apps: [
    { name: "cherrybot-js", script: "bot/index.mjs", autorestart: true, max_restarts: 50, env: { DISCORD_BOT_TOKEN: process.env.DISCORD_BOT_TOKEN ?? "" } },
    { name: "cherrybot-py", script: "bot/bot.py", interpreter: "python3", autorestart: true, max_restarts: 50, env: { DISCORD_BOT_TOKEN: process.env.DISCORD_BOT_TOKEN ?? "" } },
  ],
};
