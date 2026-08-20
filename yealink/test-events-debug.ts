import * as http from "http";

const server = http.createServer((req, res) => {
  const chunks: Buffer[] = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    const body = Buffer.concat(chunks).toString("utf8");
    console.log(`\n=================== INCOMING HTTP REQUEST ===================`);
    console.log(`Timestamp: ${new Date().toISOString()}`);
    console.log(`Method: ${req.method}`);
    console.log(`URL: ${req.url}`);
    console.log(`Remote Address: ${req.socket.remoteAddress}`);
    console.log(`Headers:`, JSON.stringify(req.headers, null, 2));
    console.log(`Body:\n${body}`);
    console.log(`=============================================================\n`);
    res.writeHead(200, { "Content-Type": "text/plain" }).end("OK");
  });
});

server.listen(4567, "0.0.0.0", () => {
  console.log("Debug event server listening on 0.0.0.0:4567 (accepting ALL paths and methods)...");
  console.log("Now pick up the handset, press speakerphone, or dial a number on the phone.");
});
