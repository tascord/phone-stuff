import * as http from "http";
import { EventEmitter } from "events";
import { parsePhoneXml } from "./xml";
import type {
  EventServerConfig,
  PhoneEvent,
  CallStateChangeEvent,
  CallLineInfo,
  CallInfo,
} from "./types";

export class EventServer extends EventEmitter {
  private server: http.Server | null = null;
  private readonly path: string;
  private readonly host: string;
  private readonly port: number;

  constructor(config: EventServerConfig) {
    super();
    this.port = config.port;
    this.host = config.host ?? "0.0.0.0";
    this.path = config.path ?? "/yealink/events";
  }

  start(): Promise<void> {
    return new Promise((resolve, reject) => {
      this.server = http.createServer((req, res) => this.handleRequest(req, res));
      this.server.on("error", reject);
      this.server.listen(this.port, this.host, () => {
        this.emit("listening", { host: this.host, port: this.port, path: this.path });
        resolve();
      });
    });
  }

  stop(): Promise<void> {
    return new Promise((resolve, reject) => {
      if (!this.server) return resolve();
      this.server.close((err) => (err ? reject(err) : resolve()));
    });
  }

  private handleRequest(req: http.IncomingMessage, res: http.ServerResponse) {
    if (!req.url) {
      res.writeHead(404).end();
      return;
    }

    // Serve autoprovisioning .cfg files
    if (req.method === "GET" && req.url.endsWith(".cfg")) {
      const fs = require("fs");
      const path = require("path");
      const filePath = path.join(process.cwd(), "provision", path.basename(req.url));
      
      if (fs.existsSync(filePath)) {
        res.writeHead(200, { "Content-Type": "text/plain" });
        fs.createReadStream(filePath).pipe(res);
        return;
      }
    }

    if (!req.url.startsWith(this.path)) {
      res.writeHead(404).end();
      return;
    }

    if (req.method === "GET") {
      const urlObj = new URL(req.url, `http://${req.headers.host || "localhost"}`);
      const params = Object.fromEntries(urlObj.searchParams.entries());
      
      res.writeHead(200, { "Content-Type": "text/plain" }).end("OK");
      
      const eventName = params.event || "Unknown";
      let callState = eventName;
      
      if (eventName === "offhook") callState = "OffHook";
      else if (eventName === "onhook") callState = "OnHook";
      else if (eventName === "incoming") callState = "Ringing";
      else if (eventName === "outgoing") callState = "Proceeding";
      else if (eventName === "established") callState = "Active";
      else if (eventName === "terminated") callState = "Terminated";

      const event: CallStateChangeEvent = {
        type: "CallStateChangeEvent",
        callState,
        phoneIp: params.ip,
        macAddress: params.mac,
        raw: params,
      };

      this.emit("phoneEvent", event);
      this.emit("callStateChanged", event);
      return;
    }

    if (req.method === "POST") {
      const chunks: Buffer[] = [];
      req.on("data", (chunk) => chunks.push(chunk));
      req.on("end", () => {
        const body = Buffer.concat(chunks).toString("utf8");

        res.writeHead(200, { "Content-Type": "text/plain" }).end("OK");

        const parsed = parsePhoneXml(body);
        if (!parsed) {
          this.emit("parseError", new Error("Failed to parse phone event body as XML"), body);
          return;
        }

        const root = parsed["YealinkIPPhone"] as Record<string, unknown> | undefined;
        if (!root || typeof root !== "object") {
          this.emit("parseError", new Error("Unexpected XML shape: missing <YealinkIPPhone> root"), body);
          return;
        }

        for (const [tagName, value] of Object.entries(root)) {
          const event = this.toPhoneEvent(tagName, value);
          this.emit("phoneEvent", event);
          if (event.type === "CallStateChangeEvent") {
            this.emit("callStateChanged", event);
          }
        }
      });
    }
  }

  private toPhoneEvent(tagName: string, value: unknown): PhoneEvent {
    if (tagName === "CallStateChangeEvent" && value && typeof value === "object") {
      return this.normalizeCallStateChange(value as Record<string, unknown>);
    }

    const legacyEvents = ["OffHookEvent", "OnHookEvent", "IncomingCallEvent", "OutgoingCallEvent"];
    if (legacyEvents.includes(tagName) && value && typeof value === "object") {
      return this.normalizeLegacyEvent(tagName, value as Record<string, unknown>);
    }

    return { type: tagName, raw: value };
  }

  private normalizeLegacyEvent(tagName: string, obj: Record<string, unknown>): CallStateChangeEvent {
    let callState = "Unknown";
    let callType: string | undefined;

    if (tagName === "OffHookEvent") callState = "OffHook";
    else if (tagName === "OnHookEvent") callState = "OnHook";
    else if (tagName === "IncomingCallEvent") { callState = "Ringing"; callType = "Incoming"; }
    else if (tagName === "OutgoingCallEvent") { callState = "Proceeding"; callType = "Outgoing"; }

    return {
      type: "CallStateChangeEvent",
      callState,
      phoneIp: asString(obj["PhoneIP"]),
      macAddress: asString(obj["MACAddress"]),
      timestamp: asString(obj["TimeStamp"]),
      callInfo: {
        callState,
        callType,
        calledPartyName: asString(obj["CalledPartyName"]),
        calledPartyDirNum: asString(obj["CalledPartyNumber"]),
        callingPartyName: asString(obj["CallingPartyName"]),
        callingPartyDirNum: asString(obj["CallingPartyNumber"]),
      },
      raw: { [tagName]: obj }
    };
  }

  private normalizeCallStateChange(obj: Record<string, unknown>): CallStateChangeEvent {
    const lineInfoRaw = obj["CallLineInfo"] as Record<string, unknown> | undefined;
    const callInfoRaw = obj["CallInfo"] as Record<string, unknown> | undefined;

    const lineInfo: CallLineInfo | undefined = lineInfoRaw
      ? {
          lineKeyNum: asString(lineInfoRaw["LineKeyNum"]),
          lineDirNum: asString(lineInfoRaw["LineDirNum"]),
          lineState: asString(lineInfoRaw["LineState"]),
        }
      : undefined;

    const callInfo: CallInfo | undefined = callInfoRaw
      ? {
          callReference: asString(callInfoRaw["CallReference"]),
          callState: asString(callInfoRaw["CallState"]),
          callType: asString(callInfoRaw["CallType"]),
          uiAppearanceIndex: asString(callInfoRaw["UIAppearanceIndex"]),
          calledPartyName: asString(callInfoRaw["CalledPartyName"]),
          calledPartyDirNum: asString(callInfoRaw["CalledPartyDirNum"]),
          callingPartyName: asString(callInfoRaw["CallingPartyName"]),
          callingPartyDirNum: asString(callInfoRaw["CallingPartyDirNum"]),
          callDuration: asString(callInfoRaw["CallDuration"]),
        }
      : undefined;

    return {
      type: "CallStateChangeEvent",
      callReference: asString(obj["CallReference"]),
      callState: asString(obj["CallState"]),
      phoneIp: asString(obj["PhoneIP"]),
      macAddress: asString(obj["MACAddress"]),
      timestamp: asString(obj["TimeStamp"]),
      lineInfo,
      callInfo,
      raw: obj,
    };
  }
}

function asString(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  return String(value);
}
