# CherryCloud Discord bot (discord.py) — pm2 persistent alternative.
import os, asyncio

try:
    import discord
except ImportError:
    print("[cherrybot-py] discord.py not installed — run: pip install discord.py")
    raise SystemExit(0)

token = os.environ.get("DISCORD_BOT_TOKEN")
intents = discord.Intents.default()
intents.message_content = True
client = discord.Client(intents=intents)


@client.event
async def on_ready():
    print(f"[cherrybot-py] logged in as {client.user}")


@client.event
async def on_message(message):
    if message.content == "!ping":
        await message.reply("CherryCloud bot online (py)")


if not token:
    print("[cherrybot-py] DISCORD_BOT_TOKEN not set")
    raise SystemExit(0)

client.run(token)
