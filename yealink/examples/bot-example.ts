import { PhoneBot, IncomingCall } from "../src";
import { spawn } from "child_process";

// 1. Initialize the bot with phone credentials and local interface
const bot = new PhoneBot({
  phone: {
    host: "192.168.10.2",
    push: { username: "admin", password: "password" }
  },
  localIp: "192.168.10.1",
  sipPort: 5060,
  rtpPortStart: 10000
});

async function main() {
  console.log("PhoneBot is listening for incoming SIP calls...");

  // Event: The user picked up the Yealink handset and dialed
  bot.on("call", (call: IncomingCall) => {
    console.log(`Incoming call from ${call.callerId}`);
    
    // Answer the call and establish RTP bridge
    const rtpBridge = call.answer();
    console.log("Call answered! Audio bridging ready.");

    // Handle incoming audio payload (G.711u) from phone
    rtpBridge.on("audio", (payload: Buffer) => {
      // e.g., stream to Discord / Google Speech to Text
    });

    // Example: Drop call after 10 seconds
    setTimeout(() => {
      call.hangUp();
      rtpBridge.close();
      console.log("Hung up.");
    }, 10000);
  });

  // Example: Make the Yealink ring programmatically
  // const bridge = await bot.ring("Discord User");
  // bridge.sendAudio(myAudioBuffer, seq++, Date.now());
}

main().catch(console.error);
