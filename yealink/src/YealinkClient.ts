import { EventEmitter } from "events";
import { PushService } from "./PushService";
import { EventServer } from "./EventServer";
import { buildDataPushXml, buildUriPushXml } from "./xml";
import type {
  YealinkClientOptions,
  PushPriority,
  CallStateChangeEvent,
  YealinkClientEvents,
} from "./types";

/**
 * The single entry point connectors (Discord bot, Teams bot, CLI, etc.)
 * are expected to depend on. It wraps:
 *
 *   - PushService: fire-and-forget messages/dial-prompts TO the phone.
 *   - EventServer: an HTTP listener for call-state notifications FROM the
 *     phone (only useful if you've configured apps.telNotification.* on
 *     the phone -- see README).
 *
 * Connectors should not talk to PushService/EventServer directly; go
 * through this class so behavior (retries, event normalization, latest
 * known state) stays in one place. See ConnectorBase.ts for the base
 * class connectors are expected to extend.
 */
export class YealinkClient extends EventEmitter {
  private readonly push: PushService;
  private readonly eventServer: EventServer | null;
  private lastCallState: CallStateChangeEvent | null = null;

  constructor(private readonly options: YealinkClientOptions) {
    super();
    this.push = new PushService(options.phone);
    this.eventServer = options.eventServer ? new EventServer(options.eventServer) : null;

    if (this.eventServer) {
      this.eventServer.on("listening", (addr) => this.emit("listening", addr));
      this.eventServer.on("phoneEvent", (event) => this.emit("phoneEvent", event));
      this.eventServer.on("parseError", (err, raw) => this.emit("parseError", err, raw));
      this.eventServer.on("callStateChanged", (event: CallStateChangeEvent) => {
        this.lastCallState = event;
        this.emit("callStateChanged", event);
      });
    }
  }

  /**
   * Starts the inbound event listener (if configured). Safe to skip if you
   * only need to push messages to the phone and don't care about call
   * events. No-op if no eventServer config was provided.
   */
  async start(): Promise<void> {
    if (this.eventServer) {
      await this.eventServer.start();
    }
  }

  async stop(): Promise<void> {
    if (this.eventServer) {
      await this.eventServer.stop();
    }
  }

  /** Displays a short text message / alert on the phone's screen. */
  async pushMessage(text: string, priority: PushPriority = "Normal"): Promise<void> {
    try {
      await this.push.postXml(buildDataPushXml(text, priority));
    } catch (err) {
      this.emit("error", err as Error);
      throw err;
    }
  }

  /**
   * Prompts the phone to act on a URI -- typically `tel:` or `sip:` to
   * offer a click-to-dial prompt on screen. The phone shows the prompt;
   * it does not silently auto-dial (that's a firmware/config-dependent
   * behavior, not something this library can force).
   */
  async pushUri(uri: string, priority: PushPriority = "Normal"): Promise<void> {
    try {
      await this.push.postXml(buildUriPushXml(uri, priority));
    } catch (err) {
      this.emit("error", err as Error);
      throw err;
    }
  }

  /** Convenience wrapper around pushUri for a phone number. */
  async promptDial(phoneNumberOrSipUri: string, priority: PushPriority = "Normal"): Promise<void> {
    const uri = phoneNumberOrSipUri.includes(":")
      ? phoneNumberOrSipUri
      : `tel:${phoneNumberOrSipUri}`;
    await this.pushUri(uri, priority);
  }

  /** The most recent CallStateChangeEvent received, if any. Useful for connectors that join late. */
  getLastKnownCallState(): CallStateChangeEvent | null {
    return this.lastCallState;
  }

  getConfig(): YealinkClientOptions {
    return this.options;
  }
}

// Typed event overloads so connectors get autocomplete instead of `any`.
// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging
export interface YealinkClient {
  on<K extends keyof YealinkClientEvents>(event: K, listener: YealinkClientEvents[K]): this;
  once<K extends keyof YealinkClientEvents>(event: K, listener: YealinkClientEvents[K]): this;
  off<K extends keyof YealinkClientEvents>(event: K, listener: YealinkClientEvents[K]): this;
  emit<K extends keyof YealinkClientEvents>(
    event: K,
    ...args: Parameters<YealinkClientEvents[K]>
  ): boolean;
}
