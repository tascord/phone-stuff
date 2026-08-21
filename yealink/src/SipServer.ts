import * as sip from "sip";
import * as os from "os";
import { EventEmitter } from "events";

export interface SipCallEvent {
  request: sip.SipMessage;
  answer: (options: { localRtpPort?: number, caller?: string }) => { remoteIp: string; remotePort: number };
  hangUp: () => void;
}

export function detectLocalIp(targetHost?: string): string {
  const interfaces = os.networkInterfaces();

  if (targetHost) {
    const targetParts = targetHost.split(".");
    if (targetParts.length === 4) {
      const subnetPrefix = targetParts.slice(0, 3).join(".");
      for (const name of Object.keys(interfaces)) {
        for (const net of interfaces[name] || []) {
          if (net.family === "IPv4" && !net.internal) {
            if (net.address.startsWith(subnetPrefix)) {
              return net.address;
            }
          }
        }
      }
    }
  }

  for (const name of Object.keys(interfaces)) {
    for (const net of interfaces[name] || []) {
      if (net.family === "IPv4" && !net.internal) {
        return net.address;
      }
    }
  }

  return "127.0.0.1";
}

export class SipServer extends EventEmitter {
  private stack: sip.SipStack;
  private localIp: string;

  constructor(port: number = 5060, localIp?: string) {
    super();
    this.localIp = localIp || detectLocalIp();
    console.log(`[SipServer] Listening on ${this.localIp}:${port}`);
    this.stack = sip.create({ port, address: "0.0.0.0" }, (request: sip.SipMessage) => {
      if (request.method === "INVITE") {
        this.handleInvite(request);
      } else if (request.method === "BYE") {
        this.emit("bye", request);
        const res = sip.makeResponse(request, 200, "OK");
        this.stack.send(res);
      }
    });
  }

  public setLocalIp(ip: string) {
    this.localIp = ip;
  }

  private handleInvite(request: sip.SipMessage) {
    let callAnswered = false;

    const event: SipCallEvent = {
      request,
      answer: (options) => {
        if (callAnswered) throw new Error("Call already answered");
        callAnswered = true;

        const content = request.content || "";
        const mLineMatch = content.match(/m=audio\s+(\d+)\s+RTP\/AVP/);
        const cLineMatch = content.match(/c=IN\s+IP4\s+([0-9.]+)/);

        const remotePort = mLineMatch ? parseInt(mLineMatch[1], 10) : 0;
        const remoteIp = cLineMatch ? cLineMatch[1] : (request.headers.via?.[0]?.host || "");

        console.log(`[SipServer] Answering incoming call from ${remoteIp}:${remotePort}`);

        const res = sip.makeResponse(request, 200, "OK");
        const sdp = [
          "v=0",
          `o=${options.caller ?? 'server'} 123456 654321 IN IP4 ${this.localIp}`,
          "s=A conversation",
          `c=IN IP4 ${this.localIp}`,
          "t=0 0",
          `m=audio ${options.localRtpPort} RTP/AVP 0`,
          "a=rtpmap:0 PCMU/8000"
        ].join("\r\n") + "\r\n";

        res.headers["content-type"] = "application/sdp";
        res.headers["contact"] = [{ uri: `sip:${options.caller ?? 'server'}@${this.localIp}` }];
        res.content = sdp;

        this.stack.send(res);
        return { remoteIp, remotePort };
      },
      hangUp: () => {
        if (!callAnswered) {
          const res = sip.makeResponse(request, 486, "Busy Here");
          this.stack.send(res);
        }
      }
    };

    this.emit("invite", event);
  }

  public async invite(targetUri: string, localRtpPort: number, caller?: string): Promise<{ remoteIp: string; remotePort: number }> {
    return new Promise((resolve, reject) => {
      const sdp = [
        "v=0",
        `o=${caller ?? 'server'} 123456 654321 IN IP4 ${this.localIp}`,
        "s=A conversation",
        `c=IN IP4 ${this.localIp}`,
        "t=0 0",
        `m=audio ${localRtpPort} RTP/AVP 0`,
        "a=rtpmap:0 PCMU/8000"
      ].join("\r\n") + "\r\n";

      const inviteReq: sip.SipMessage = {
        method: "INVITE",
        uri: targetUri,
        headers: {
          to: { uri: targetUri },
          from: { uri: `sip:${caller ?? 'server'}@${this.localIp}`, params: { tag: Math.random().toString().substring(2, 10) } },
          "call-id": Math.random().toString().substring(2, 12) + "@" + this.localIp,
          cseq: { method: "INVITE", seq: 1 },
          contact: [{ uri: `sip:{caller??'server'}@${this.localIp}` }],
          "content-type": "application/sdp"
        },
        content: sdp
      };

      console.log(`[SipServer] Sending SIP INVITE to ${targetUri} (Local RTP Port: ${localRtpPort})...`);

      this.stack.send(inviteReq, (response: sip.SipMessage) => {
        console.log(`[SipServer Response] Status: ${response.status} ${response.reason || ""}`);

        if (response.status === 200) {
          const ack: sip.SipMessage = {
            method: "ACK",
            uri: response.headers.contact?.[0]?.uri || targetUri,
            headers: {
              to: response.headers.to,
              from: response.headers.from,
              "call-id": response.headers["call-id"],
              cseq: { method: "ACK", seq: inviteReq.headers.cseq.seq },
              via: []
            }
          };
          this.stack.send(ack);

          const content = response.content || "";
          const mLineMatch = content.match(/m=audio\s+(\d+)\s+RTP\/AVP/);
          const cLineMatch = content.match(/c=IN\s+IP4\s+([0-9.]+)/);

          const remotePort = mLineMatch ? parseInt(mLineMatch[1], 10) : 0;
          const remoteIp = cLineMatch ? cLineMatch[1] : (response.headers.via?.[0]?.host || "");

          console.log(`[SipServer 200 OK] Negotiated Remote RTP target: ${remoteIp}:${remotePort}`);

          resolve({
            remotePort,
            remoteIp
          });
        } else if (response.status && response.status >= 300) {
          reject(new Error(`SIP Invite failed with ${response.status} ${response.reason}`));
        }
      });
    });
  }

  public destroy() {
    this.stack.destroy();
  }
}
