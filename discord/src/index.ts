import { createAudioPlayer, createDefaultAudioReceiveStreamOptions, joinVoiceChannel } from "@discordjs/voice";
import { Client, GatewayIntentBits, VoiceChannel } from "discord.js";
import { config } from "dotenv";
import { PhoneBot } from "yealink-t21p-client";

const Config = {
    guild_id: '1468069536904511582',
    channel_id: '1539893938528325632'
}

config();

const BOT_TOKEN = process.env.BOT_TOKEN;
if (!BOT_TOKEN) {
    console.error("Error: BOT_TOKEN is missing in environment or .env file.");
    process.exit(1);
}

const phone = new PhoneBot({
    phone: {
        host: process.env.YEALINK_HOST ?? "192.168.10.2",
        push: {
            username: process.env.YEALINK_PUSH_USER ?? "admin",
            password: process.env.YEALINK_PUSH_PASS ?? "admin",
        },
    },
    eventServer: {
        port: Number(process.env.YEALINK_EVENT_PORT ?? 4567),
        path: "/yealink/events",
    },
    sipPort: Number(process.env.YEALINK_SIP_PORT ?? 5060),
});

const client = new Client({
    intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.GuildVoiceStates,
        GatewayIntentBits.MessageContent,
    ],
});

client.once('ready', () => setup());

const setup = async () => {
    await phone.http.start();

    const guild = (await client.guilds.fetch()).get(Config.guild_id);
    const channel = (await guild?.fetch())?.channels.cache.get(Config.guild_id);

    if (!channel) return;
    console.log(`<📞> Bound to #${channel.name} in ${guild!.name}`);

    phone.on('hangup', async () => {
        const members = (await channel.fetch() as VoiceChannel).members;
        members.forEach(m => m.voice.disconnect());
    });

    const _out = createAudioPlayer();

    const vc = joinVoiceChannel({
        channelId: Config.channel_id,
        guildId: Config.guild_id,
        adapterCreator: channel.guild.voiceAdapterCreator,
        selfDeaf: false,
    });

    vc.subscribe(_out);

    client.on('voiceStateUpdate', async (o, n) => {
        if (n.channelId != Config.channel_id) return;
        if (o.channel?.members.size == 0 && (n.channel?.members.size ?? 0) > 0) {
            phone.ring('#phone-booth').then(r => {
                // Fuse.
            });
        }

    });

}