/**
 * Minimal demo of the base client -- not a connector, just proof the
 * pieces work end to end. Run with `npm run dev` after filling in your
 * phone's IP and push credentials below (or wire up dotenv yourself).
 */
import { YealinkClient } from "../src";

async function main() {
  const client = new YealinkClient({
    phone: {
      host: process.env.YEALINK_HOST ?? "192.168.1.50",
      push: {
        username: process.env.YEALINK_PUSH_USER ?? "Yealink",
        password: process.env.YEALINK_PUSH_PASS ?? "456",
      },
    },
    eventServer: {
      port: Number(process.env.YEALINK_EVENT_PORT ?? 4567),
      path: "/yealink/events",
    },
  });

  client.on("listening", (addr) => {
    console.log(`\n======================================================`);
    console.log(`Yealink Auto-Provisioning & Event Server Running!`);
    console.log(`Listening on http://${addr.host === '0.0.0.0' ? 'localhost' : addr.host}:${addr.port}`);
    console.log(`\nTo autoprovision your Yealink T21P E2:`);
    console.log(`1. Log into your phone's web UI (Default Username/Password: admin / admin)`);
    console.log(`2. Navigate to Settings -> Auto Provision`);
    console.log(`3. Set the 'Server URL' to http://<THIS_COMPUTER_IP>:${addr.port}`);
    console.log(`4. Click 'Confirm', then click 'Autoprovision Now'`);
    console.log(`======================================================\n`);
  });

  client.on("callStateChanged", (event) => {
    console.log("Call state changed:", {
      state: event.callState,
      from: event.callInfo?.callingPartyDirNum,
      to: event.callInfo?.calledPartyDirNum,
      type: event.callInfo?.callType,
    });
  });

  client.on("phoneEvent", (event) => {
    console.log("Raw phone event:", event.type);
  });

  client.on("parseError", (err, raw) => {
    console.warn("Could not parse phone event:", err.message, raw);
  });

  client.on("error", (err) => {
    console.error("Transport error talking to phone:", err.message);
  });

  await client.start();

  // Example push -- comment out if you don't want to hit a real phone yet.
  // await client.pushMessage("Hello from the Yealink client", "Normal");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
