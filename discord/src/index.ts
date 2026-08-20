import { createAudioPlayer, createAudioResource, joinVoiceChannel, StreamType, VoiceConnection, EndBehaviorType } from "@discordjs/voice";
import { Client, Events, GatewayIntentBits, VoiceChannel } from "discord.js";
import { config } from "dotenv";
import { PhoneBot, RtpBridge } from "yealink-t21p-client";
import prism from "prism-media";
import { PassThrough } from "stream";
import { Mixer } from "audio-mixer";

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

client.on('debug', console.log);
client.once('clientReady', () => setup());
client.login(BOT_TOKEN);

const setup = async () => {
    await phone.http.start();

    await client.guilds.fetch();
    const guild = client.guilds.cache.get(Config.guild_id);
    console.log("Guild:", guild?.name);
    
    const channel = guild?.channels.cache.get(Config.channel_id);
    console.log("Channel:", channel?.name);

    if (!channel) {
        console.error("Channel not found!");
        return;
    }
    console.log(`<📞> Bound to #${channel.name} in ${guild!.name} (type: ${channel.type}, isVoice: ${channel.isVoiceBased()})`);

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

    vc.on('stateChange', (oldState, newState) => {
        console.log(`Voice connection state changed from ${oldState.status} to ${newState.status}`);
    });

    vc.on('error', error => {
        console.error('Voice connection error:', error);
    });

    vc.on('debug', message => {
        console.log('Voice debug:', message);
    });

    vc.subscribe(_out);

    client.on(Events.VoiceStateUpdate, async (o, n) => {
        if (n.channelId != Config.channel_id && o.channelId != Config.channel_id) return;
        const isJoin = n.channelId == Config.channel_id && n.channelId !== o.channelId;

        console.log(`<${isJoin ? '+' : '-'}> ${(o??n).member?.displayName} / ${(channel as VoiceChannel).members.size}`)

        if ((channel as VoiceChannel).members.size == 2 && isJoin) {
            phone.ring('#phone-booth').then(r => {
                fuseAudio(r, _out, vc);
            });
        }

    });

}

/**
 * Fuses (bridges) the Yealink phone's audio stream with the Discord voice channel.
 */
function fuseAudio(bridge: RtpBridge, player: ReturnType<typeof createAudioPlayer>, vc: VoiceConnection) {
    console.log("[FUSE] Starting audio fuse...");

    player.on('stateChange', (o, n) => console.log(`[FUSE] AudioPlayer state: ${o.status} -> ${n.status}`));
    player.on('error', (err) => console.error(`[FUSE] AudioPlayer error:`, err));

    // === 1. Phone -> Discord (Transmit) ===
    const phoneAudio = new PassThrough();
    
    let phonePackets = 0;
    bridge.on('audio', (payload: Buffer) => {
        if (phonePackets++ % 100 === 0) console.log(`[FUSE] Received ${phonePackets} audio packets from Phone`);
        phoneAudio.write(payload);
    });

    const toDiscordPcm = new prism.FFmpeg({
        args: [
            '-probesize', '32', '-analyzeduration', '0', '-fflags', 'nobuffer', '-flags', 'low_delay',
            '-f', 'mulaw', '-ar', '8000', '-ac', '1', '-i', '-', 
            '-f', 's16le', '-ar', '48000', '-ac', '2'
        ]
    });
    toDiscordPcm.on('error', err => console.error('[FUSE] FFmpeg Phone->Discord Error:', err));
    toDiscordPcm.process.stderr?.on('data', d => console.log('[FUSE] FFMPEG Phone->Discord:', d.toString()));
    toDiscordPcm.process.on('exit', code => console.log('[FUSE] FFMPEG Phone->Discord Exited with code:', code));

    phoneAudio.pipe(toDiscordPcm);

    const resource = createAudioResource(toDiscordPcm, { inputType: StreamType.Raw });
    player.play(resource);

    // === 2. Discord -> Phone (Receive & Mix) ===
    const mixer = new Mixer({ channels: 2, bitDepth: 16, sampleRate: 48000 });
    
    const toPhoneMulaw = new prism.FFmpeg({
        args: [
            '-probesize', '32', '-analyzeduration', '0', '-fflags', 'nobuffer', '-flags', 'low_delay',
            '-f', 's16le', '-ar', '48000', '-ac', '2', '-i', '-', 
            '-f', 'mulaw', '-ar', '8000', '-ac', '1'
        ]
    });
    toPhoneMulaw.on('error', err => console.error('[FUSE] FFmpeg Discord->Phone Error:', err));
    toPhoneMulaw.process.stderr?.on('data', d => console.log('[FUSE] FFMPEG Discord->Phone:', d.toString()));
    toPhoneMulaw.process.on('exit', code => console.log('[FUSE] FFMPEG Discord->Phone Exited with code:', code));
    
    mixer.pipe(toPhoneMulaw);

    let chunkBuffer = Buffer.alloc(0);
    toPhoneMulaw.on('data', (chunk) => {
        chunkBuffer = Buffer.concat([chunkBuffer, chunk]);
        while (chunkBuffer.length >= 160) {
            const frame = chunkBuffer.subarray(0, 160);
            chunkBuffer = chunkBuffer.subarray(160);
            bridge.sendAudio(frame);
        }
    });

    const activeUsers = new Set<string>();
    const onSpeak = (userId: string) => {
        if (activeUsers.has(userId)) return;
        activeUsers.add(userId);
        
        console.log(`[FUSE] Subscribing to Discord user ${userId}`);
        const userStream = vc.receiver.subscribe(userId, {
            end: { behavior: EndBehaviorType.Manual }
        });

        const mixerInput = mixer.input({ channels: 2, volume: 100 });
        const opusDecoder = new prism.opus.Decoder({ rate: 48000, channels: 2, frameSize: 960 });
        opusDecoder.on('error', err => console.error('[FUSE] Opus Decoder Error:', err));
        
        userStream.pipe(opusDecoder).pipe(mixerInput);
    };

    vc.receiver.speaking.on('start', onSpeak);

    // === 3. Cleanup ===
    phone.once('hangup', () => {
        console.log("[FUSE] Hangup detected, cleaning up fuse...");
        vc.receiver.speaking.off('start', onSpeak);
        mixer.unpipe(toPhoneMulaw);
        mixer.destroy();
        phoneAudio.end();
        toDiscordPcm.destroy();
        player.stop();
        bridge.close();
    });
}