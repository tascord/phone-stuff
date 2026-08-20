import { EventEmitter } from "events";
import { YealinkClient } from "./YealinkClient";
import { SipServer, SipCallEvent, detectLocalIp } from "./SipServer";
import { RtpBridge } from "./RtpBridge";
import type { YealinkClientOptions } from "./types";

export interface PhoneBotOptions extends YealinkClientOptions {
  sipPort?: number;
  rtpPortStart?: number;
  localIp?: string;
}

export interface PhoneBotEvents {
  /** Emitted when an incoming call from the phone arrives. */
  call: (call: IncomingCall) => void;
  /** Emitted whenever the Yealink phone's state changes (Idle, Ringing, Active, etc.) */
  stateChange: (state: string, ip: string) => void;
  /** Emitted when a call ends or the phone goes on-hook. */
  hangup: () => void;
  /** Emitted when an error occurs in the SIP server or HTTP client. */
  error: (error: Error) => void;
}

export declare interface PhoneBot {
  on<U extends keyof PhoneBotEvents>(event: U, listener: PhoneBotEvents[U]): this;
  once<U extends keyof PhoneBotEvents>(event: U, listener: PhoneBotEvents[U]): this;
  emit<U extends keyof PhoneBotEvents>(event: U, ...args: Parameters<PhoneBotEvents[U]>): boolean;
}

export class PhoneBot extends EventEmitter {
  public http: YealinkClient;
  public sip: SipServer;

  private nextRtpPort: number;
  private currentCallState: string = "Unknown";

  constructor(options: PhoneBotOptions) {
    super();
    this.http = new YealinkClient(options);
    const targetHost = options.phone.host;
    const localIp = options.localIp || detectLocalIp(targetHost);

    this.sip = new SipServer(options.sipPort || 5060, localIp);
    this.nextRtpPort = options.rtpPortStart || 10000;

    this.sip.on("invite", (event: SipCallEvent) => {
      this.emit("call", new IncomingCall(event, this.allocateRtpPort()));
    });

    // Forward HTTP CallState events as easy-to-use events
    this.http.on("callStateChanged", (event) => {
      const state = event.callState || "Unknown";
      this.currentCallState = state;
      this.emit("stateChange", state, event.phoneIp || "Unknown");

      if (state === "OnHook" || state === "Idle") {
        this.emit("hangup");
      }
    });
  }

  private allocateRtpPort(): number {
    const port = this.nextRtpPort;
    this.nextRtpPort += 2; // RTP uses even ports, RTCP uses odd
    return port;
  }

  /**
   * Pushes a ring command to the phone and initiates a SIP call.
   * @param callerName The name to display on the phone's screen.
   * @returns A bridged RTP session ready for audio.
   */
  public async ring(callerName: string): Promise<RtpBridge> {
    const targetIp = this.http.getConfig().phone.host;
    await this.http.pushMessage(`Incoming: ${callerName}`, "Critical");

    const localPort = this.allocateRtpPort();
    const { remoteIp, remotePort } = await this.sip.invite(`sip:${targetIp}`, localPort);

    return new RtpBridge(remoteIp, remotePort, localPort);
  }

  /** Gets the current known state of the Yealink phone. */
  public getState(): string {
    return this.currentCallState;
  }

  /** Gracefully tears down the SIP server and HTTP client. */
  public destroy() {
    this.removeAllListeners();
  }
}

export class IncomingCall {
  constructor(private sipEvent: SipCallEvent, private localRtpPort: number) { }

  public get callerId(): string {
    return this.sipEvent.request.headers.from?.uri || "Unknown";
  }

  public get destination(): string {
    return this.sipEvent.request.headers.to?.uri || "Unknown";
  }

  public answer(): RtpBridge {
    const { remoteIp, remotePort } = this.sipEvent.answer(this.localRtpPort);
    return new RtpBridge(remoteIp, remotePort, this.localRtpPort);
  }

  public hangUp(): void {
    this.sipEvent.hangUp();
  }

}
