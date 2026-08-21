import { Client } from "discord.js-selfbot-youtsuho-v13";
import { config } from "dotenv";
import { PhoneBot, RtpBridge } from "yealink-t21p-client";
import prism from "prism-media";
import { PassThrough, Readable } from "stream";

const Config = {
    guild_id: '1468069536904511582',
};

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

const client = new Client();
let currentBridge: RtpBridge | null = null;
let currentConnection: any = null;
let outgoingCall = false;

client.on('debug', console.log);

client.once('ready', async () => {
    console.log(`Logged in as ${client.user?.username}`);

    // Fetch all relationships (friends, incoming/outgoing requests)
    console.log('[READY] Fetching relationships...');
    await client.relationships.fetch();
    const friends = client.relationships.friendCache;
    const incoming = client.relationships.incomingCache;
    console.log(`[READY] ${friends.size} friends, ${incoming.size} pending requests`);

    // Auto-accept incoming friend requests with delay
    for (const [id] of incoming) {
        try {
            await client.relationships.addFriend(id);
            console.log(`[FRIEND] Accepted request from ${id}`);
            await new Promise(r => setTimeout(r, 2000));
        } catch (err) {
            console.error(`[FRIEND] Failed to accept ${id}:`, err);
        }
    }

    await phone.http.start();
    console.log('Phone HTTP server started, waiting for calls...');
});

// Auto-accept new friend requests as they come in
client.on('relationshipAdd', async (userId: string, type: number) => {
    // type 3 = PENDING_INCOMING
    if (type === 3) {
        console.log(`[FRIEND] Incoming request from ${userId}, accepting...`);
        try {
            await client.relationships.addFriend(userId);
            console.log(`[FRIEND] Accepted request from ${userId}`);
        } catch (err) {
            console.error(`[FRIEND] Failed to accept ${userId}:`, err);
        }
    }
});

client.login(BOT_TOKEN);

// Phone -> Discord: phone dials a handle, DM-call that user
phone.on('call', async (incomingCall) => {
    const destination = incomingCall.destination;
    console.log(`[INCOMING] Destination: ${destination}`);

    const handle = destination.replace(/^sip:/i, '').split('@')[0];
    if (!handle) {
        console.log('[CALL] Could not parse handle from destination');
        return;
    }

    console.log(`[CALL] Looking up "${handle}"`);
    try {
        // Look up user from friend list
        const friends = client.relationships.friendCache;
        const friend = friends.find((user: any) =>
            user.username.toLowerCase() === handle.toLowerCase() ||
            user.displayName?.toLowerCase() === handle.toLowerCase()
        );
        if (!friend) {
            console.log(`[CALL] "${handle}" not found in friends list`);
            return;
        }

        console.log(`[CALL] Calling ${friend.username} (${friend.id})`);
        outgoingCall = true;

        console.log(`[CALL] Opening DM channel...`);
        const dm = await friend.createDM();
        console.log(`[CALL] Ringing ${friend.username} via DM call...`);

        await dm.ring();
        console.log(`[CALL] Ring sent, waiting for call to establish...`);

        await new Promise(r => setTimeout(r, 2000));

        console.log(`[CALL] Joining voice...`);

        // Use selfbot's native voice manager (supports DAVE/E2EE)
        const connection = await client.voice.joinChannel(dm as any);

        console.log(`[VOICE-CONN] Status: ${connection.status}`);
        console.log(`[CALL] Voice connection established with ${friend.username}`);

        currentConnection = connection;

        // Answer the SIP call now that voice is connected
        const bridge = incomingCall.answer();
        currentBridge = bridge;

        console.log(`[CALL] SIP call answered, bridging audio...`);

        fuseAudio(bridge, connection, friend.username);
    } catch (err: any) {
        console.error('[CALL] Failed:', err);
        const msg = err?.message || String(err);
        console.error(`[CALL] ${msg}`);
        await phone.http.pushMessage(`Call failed: ${msg}`, 'Critical').catch(() => {});
        cleanup();
    }
});

phone.on('hangup', () => {
    console.log('[HANGUP] Phone hung up');
    currentConnection?.disconnect();
    cleanup();
});

// Discord -> Phone: someone DM-calls the selfbot, ring the physical phone
client.on('callCreate', async (call) => {
    if (outgoingCall) {
        outgoingCall = false;
        return;
    }

    console.log(`[CALL CREATE] channel=${call.channelId}`);

    const channel = call.channel;
    if (!channel || channel.type !== 'DM') {
        console.log('[CALL CREATE] Not a DM channel');
        return;
    }

    const caller = channel.recipient;
    if (!caller) {
        console.log('[CALL CREATE] No recipient found');
        return;
    }

    const callerName = caller.displayName || caller.username;
    console.log(`[INCOMING DISCORD CALL] From ${callerName}`);

    let bridge: RtpBridge;
    try {
        bridge = await phone.ring(callerName);
    } catch (err) {
        console.error(`[RING] Phone rejected call from ${callerName}:`, err);
        return;
    }
    currentBridge = bridge;
    console.log(`[RING] Phone ringing for ${callerName}...`);

    const onAnswer = async (state: string) => {
        console.log(`[STATE] Phone state: ${state}`);

        if (state === 'OnHook') {
            phone.removeListener('stateChange', onAnswer);
            console.log(`[HANGUP] Phone hung up, leaving Discord call`);
            currentConnection?.disconnect();
            cleanup();
            return;
        }

        if (state !== 'OffHook') return;
        phone.removeListener('stateChange', onAnswer);

        console.log(`[ANSWER] Phone picked up, joining Discord call`);
        try {
            const connection = await client.voice.joinChannel(channel as any);

            console.log(`[VOICE-CONN] Status: ${connection.status}`);
            console.log(`[CALL] Voice connection ready with ${callerName}`);

            currentConnection = connection;
            fuseAudio(bridge, connection, callerName);
        } catch (err) {
            console.error('[CALL] Failed to join Discord call:', err);
        }
    };

    phone.on('stateChange', onAnswer);

    phone.once('hangup', () => {
        phone.removeListener('stateChange', onAnswer);
    });
});

function cleanup() {
    if (currentConnection) {
        currentConnection.disconnect();
        currentConnection = null;
    }
    if (currentBridge) {
        currentBridge.close();
        currentBridge = null;
    }
}

function fuseAudio(bridge: RtpBridge, connection: any, callerName: string) {
    console.log(`[FUSE] Bridging audio with ${callerName}...`);

    // === 1. Phone -> Discord DM ===
    const phoneAudio = new PassThrough();
    let phonePackets = 0;
    bridge.on('audio', (payload: Buffer) => {
        if (phonePackets++ % 100 === 0) console.log(`[FUSE] ${phonePackets} packets from phone`);
        phoneAudio.write(payload);
    });

    const toDiscordPcm = new prism.FFmpeg({
        args: [
            '-probesize', '32', '-analyzeduration', '0', '-fflags', 'nobuffer', '-flags', 'low_delay',
            '-f', 'mulaw', '-ar', '8000', '-ac', '1', '-i', '-',
            '-f', 's16le', '-ar', '48000', '-ac', '2'
        ]
    });
    toDiscordPcm.on('error', err => console.error('[FUSE] FFmpeg phone->discord:', err));

    phoneAudio.pipe(toDiscordPcm);

    // Use selfbot's native playAudio
    connection.playAudio(toDiscordPcm, { type: 'converted', volume: false });

    // === 2. Discord DM -> Phone ===
    const toPhoneMulaw = new prism.FFmpeg({
        args: [
            '-probesize', '32', '-analyzeduration', '0', '-fflags', 'nobuffer', '-flags', 'low_delay',
            '-f', 's16le', '-ar', '48000', '-ac', '2', '-i', '-',
            '-f', 'mulaw', '-ar', '8000', '-ac', '1'
        ]
    });
    toPhoneMulaw.on('error', err => console.error('[FUSE] FFmpeg discord->phone:', err));

    let chunkBuffer = Buffer.alloc(0);
    toPhoneMulaw.on('data', (chunk) => {
        chunkBuffer = Buffer.concat([chunkBuffer, chunk]);
        while (chunkBuffer.length >= 160) {
            const frame = chunkBuffer.subarray(0, 160);
            chunkBuffer = chunkBuffer.subarray(160);
            bridge.sendAudio(frame);
        }
    });

    const activeUsers = new Map<string, Readable>();

    // Subscribe to speaking users via selfbot's native receiver
    connection.on('speaking', (user: any, speaking: any) => {
        if (speaking) {
            if (activeUsers.has(user.id)) return;
            console.log(`[FUSE] Subscribing to user ${user.username}`);
            const userStream = connection.receiver.createStream(user, {
                mode: 'pcm',
                end: 'manual',
            });
            userStream.pipe(toPhoneMulaw);
            activeUsers.set(user.id, userStream);
        } else {
            // Stopped speaking — remove so we resubscribe on next speak
            const stream = activeUsers.get(user.id);
            if (stream) {
                stream.unpipe(toPhoneMulaw);
                activeUsers.delete(user.id);
            }
        }
    });

    // Detect users leaving the call — end phone when all gone
    const onVoiceState = (packet: any) => {
        if (packet.t !== 'VOICE_STATE_UPDATE') return;
        const d = packet.d;
        if (d.user_id === client.user?.id) return;

        // For DM calls: if the other person's channel_id changed or became null, they left
        if (connection.channel.type === 'DM') {
            if (d.channel_id !== String(connection.channel.id)) {
                console.log(`[FUSE] Other user left DM call, ending phone connection`);
                connection.disconnect();
                bridge.close();
                currentBridge = null;
                currentConnection = null;
            }
        }
    };
    client.on('raw', onVoiceState);

    connection.on('closing', () => {
        console.log(`[FUSE] Call with ${callerName} ended`);
        client.off('raw', onVoiceState);
        phoneAudio.end();
        toDiscordPcm.destroy();
        for (const [uid, stream] of activeUsers) {
            stream.unpipe(toPhoneMulaw);
        }
        activeUsers.clear();
        bridge.close();
        currentBridge = null;
        currentConnection = null;
    });
}
