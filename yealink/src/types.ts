/**
 * Shared types for the Yealink SIP-T21P client.
 *
 * These are based on Yealink's "Web Application Developer's Guide for the
 * SIP-T21P / SoundStation IP / VVX Family" (Push API + Telephony Event
 * Notification), which is the API surface that non-VVX phones like the
 * T21P E2 actually expose on the LAN. There is no modern REST API
 * on this hardware/firmware family -- everything is either:
 *   1. An HTTP POST *to* the phone ("Push"), or
 *   2. An HTTP POST *from* the phone to a server you configure ("Telephony
 *      Event Notification" / "Phone State Polling").
 */

/** How to reach the phone, and the credentials the phone was configured with. */
export interface YealinkPhoneConfig {
  /** Hostname or IP of the phone on the LAN, e.g. "192.168.1.50". */
  host: string;
  /** Defaults to 80. Use 443 only if you've enabled HTTPS on the phone. */
  port?: number;
  /** Defaults to "http". */
  protocol?: "http" | "https";
  /**
   * Credentials configured on the phone under Settings > Applications (or
   * the `apps.push.username` / `apps.push.password` values in sip.cfg).
   * Required for the Push API (outbound messages/dial prompts to the phone).
   */
  push?: {
    username: string;
    password: string;
  };
  /** Allow self-signed certs if you turned on HTTPS locally. Defaults to false. */
  allowInsecureTLS?: boolean;
  /** Request timeout in ms for pushes to the phone. Defaults to 5000. */
  requestTimeoutMs?: number;
}

/** Configuration for the local server that receives events *from* the phone. */
export interface EventServerConfig {
  /** Port to listen on. Pick something reachable from the phone's VLAN. */
  port: number;
  /** Interface to bind to. Defaults to "0.0.0.0". */
  host?: string;
  /**
   * Path the phone will POST to. Must match whatever you put in
   * `apps.telNotification.URL` on the phone (or the relative path portion
   * of it -- see README for the sip.cfg snippet). Defaults to "/yealink/events".
   */
  path?: string;
}

export interface YealinkClientOptions {
  phone: YealinkPhoneConfig;
  eventServer?: EventServerConfig;
}

/** Priority for a Push API message -- affects whether it interrupts an active call. */
export type PushPriority = "Normal" | "Critical";

export interface PushTextOptions {
  priority?: PushPriority;
}

export interface PushUriOptions {
  priority?: PushPriority;
}

/**
 * Known-ish call states reported in <CallState> / <LineState> elements of a
 * CallStateChangeEvent. This list is not exhaustive -- firmware versions
 * differ -- so consumers should treat unknown strings gracefully rather than
 * assuming this union is closed. See EventTelephony.ts / README for notes.
 */
export type KnownCallState =
  | "Idle"
  | "Dialtone"
  | "Proceeding"
  | "Ringback"
  | "Ringing"
  | "Active"
  | "Hold"
  | "Held"
  | "Setup";

export type CallState = KnownCallState | (string & {});

export interface CallLineInfo {
  lineKeyNum?: string;
  lineDirNum?: string;
  lineState?: CallState;
}

export interface CallInfo {
  callReference?: string;
  callState?: CallState;
  callType?: "Incoming" | "Outgoing" | string;
  uiAppearanceIndex?: string;
  calledPartyName?: string;
  calledPartyDirNum?: string;
  callingPartyName?: string;
  callingPartyDirNum?: string;
  callDuration?: string;
}

/** Normalized shape of a <CallStateChangeEvent> posted by the phone. */
export interface CallStateChangeEvent {
  type: "CallStateChangeEvent";
  callReference?: string;
  callState?: CallState;
  phoneIp?: string;
  macAddress?: string;
  timestamp?: string;
  lineInfo?: CallLineInfo;
  callInfo?: CallInfo;
  /** The raw parsed XML object, in case you need a field this type doesn't name. */
  raw: unknown;
}

/** Any other top-level event tag under <YealinkIPPhone> that isn't specifically modeled. */
export interface GenericPhoneEvent {
  type: string;
  raw: unknown;
}

export type PhoneEvent = CallStateChangeEvent | GenericPhoneEvent;

/** Events emitted by YealinkClient. */
export interface YealinkClientEvents {
  /** Fires for every event the phone POSTs, after basic parsing. */
  phoneEvent: (event: PhoneEvent) => void;
  /** Fires specifically for CallStateChangeEvent, already typed. */
  callStateChanged: (event: CallStateChangeEvent) => void;
  /** Fires if the event server fails to parse a POST body from the phone. */
  parseError: (error: Error, rawBody: string) => void;
  /** Fires when the event server starts listening. */
  listening: (address: { host: string; port: number; path: string }) => void;
  /** Fires on any transport-level error talking to the phone. */
  error: (error: Error) => void;
}
