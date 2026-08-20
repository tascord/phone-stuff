import * as dgram from "dgram";
import { EventEmitter } from "events";

export class RtpBridge extends EventEmitter {
  private socket: dgram.Socket;
  public remoteIp: string;
  public remotePort: number;
  public localPort: number;

  private sentPackets = 0;
  private receivedPackets = 0;

  private pacerTimer: NodeJS.Timeout | null = null;
  private sequence = 1;
  private timestamp = 0;
  private silenceBuffer = Buffer.alloc(160, 0xff); // 160 bytes @ 8000Hz G.711u silence
  
  private audioQueue: Buffer[] = [];

  constructor(remoteIp: string, remotePort: number, localPort: number = 10000) {
    super();
    this.remoteIp = remoteIp;
    this.remotePort = remotePort;
    this.localPort = localPort;
    this.socket = dgram.createSocket("udp4");

    console.log(`[RtpBridge Initialized] Local UDP port: ${localPort} -> Remote Target: ${remoteIp}:${remotePort}`);

    this.socket.on("message", (msg, rinfo) => {
      this.receivedPackets++;
      if (this.receivedPackets === 1 || this.receivedPackets % 100 === 0) {
        console.log(`[RtpBridge Inbound] Received ${this.receivedPackets} packets from phone (${rinfo.address}:${rinfo.port})`);
      }
      // Basic RTP header is 12 bytes.
      if (msg.length > 12) {
        const payload = msg.subarray(12);
        this.emit("audio", payload);
      }
    });

    this.socket.on("error", (err) => {
      console.error("[RtpBridge Socket Error]", err);
      this.emit("error", err);
    });

    this.socket.bind(localPort);

    // Immediately start sending RTP packets every 20ms (paced)
    this.startPacer();
  }

  private startPacer() {
    if (this.pacerTimer) return;
    this.pacerTimer = setInterval(() => {
      let payload: Buffer = this.silenceBuffer;
      if (this.audioQueue.length > 0) {
        payload = this.audioQueue.shift() as Buffer;
      }
      this.sendRtpPacket(payload);
    }, 20);
  }

  private stopPacer() {
    if (this.pacerTimer) {
      clearInterval(this.pacerTimer);
      this.pacerTimer = null;
    }
  }

  /**
   * Queue raw audio payload (e.g., G.711u) to be sent to the phone.
   */
  public sendAudio(payload: Buffer) {
    this.audioQueue.push(payload);
    // Keep max 1 second of buffer (50 packets * 20ms) to avoid latency build-up
    if (this.audioQueue.length > 50) {
      this.audioQueue.shift();
    }
  }

  private sendRtpPacket(payload: Buffer, payloadType: number = 0) {
    const rtpHeader = Buffer.alloc(12);
    // V=2, P=0, X=0, CC=0 -> 0x80
    rtpHeader[0] = 0x80;
    // M=0, PT=payloadType
    rtpHeader[1] = payloadType;
    rtpHeader.writeUInt16BE(this.sequence % 65536, 2);
    rtpHeader.writeUInt32BE(this.timestamp, 4);
    rtpHeader.writeUInt32BE(0x12345678, 8); // SSRC

    this.sequence++;
    this.timestamp += payload.length;

    const packet = Buffer.concat([rtpHeader, payload]);
    this.sentPackets++;
    if (this.sentPackets === 1 || this.sentPackets % 250 === 0) {
      console.log(`[RtpBridge Outbound] Sent ${this.sentPackets} packets to phone (${this.remoteIp}:${this.remotePort})`);
    }
    this.socket.send(packet, this.remotePort, this.remoteIp, (err) => {
      if (err) {
        console.error("[RtpBridge Send Error]", err.message);
      }
    });
  }

  public close() {
    this.stopPacer();
    console.log(`[RtpBridge Closed] Total sent: ${this.sentPackets}, Total received: ${this.receivedPackets}`);
    try {
      this.socket.close();
    } catch (e) {}
  }
}

