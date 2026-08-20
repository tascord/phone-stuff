import { XMLParser } from "fast-xml-parser";
import type { PushPriority } from "./types";

/**
 * Builds the XML body for a Yealink XML Browser push (TextScreen).
 */
export function buildDataPushXml(text: string, priority: PushPriority = "Normal"): string {
  const escaped = escapeXml(text);
  // Optional: mapping priority to Beep or other settings
  const beep = priority === "Critical" ? "yes" : "no";
  return `<?xml version="1.0" encoding="ISO-8859-1"?>
<YealinkIPPhoneTextScreen Beep="${beep}" Timeout="20">
<Title>Notification</Title>
<Text>${escaped}</Text>
</YealinkIPPhoneTextScreen>`;
}

/**
 * Builds the XML body for a Yealink XML Browser push (Execute).
 * Used to trigger actions (like dial, key presses).
 * Commonly, Yealink uses Action URI directly via GET, but it also
 * supports Execute objects pushed via XML Browser.
 */
export function buildUriPushXml(uri: string, priority: PushPriority = "Normal"): string {
  const escaped = escapeXml(uri);
  return `<?xml version="1.0" encoding="ISO-8859-1"?>
<YealinkIPPhoneExecute Beep="no">
<ExecuteItem URI="${escaped}" />
</YealinkIPPhoneExecute>`;
}

function escapeXml(input: string): string {
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  textNodeName: "#text",
});

/**
 * Parses a raw XML body posted by the phone (Telephony Event Notification
 * or Phone State Polling responses) into a plain object keyed by tag name.
 * Returns null if the body isn't parseable XML at all.
 */
export function parsePhoneXml(body: string): Record<string, unknown> | null {
  if (!body || !body.trim()) return null;
  try {
    const parsed = parser.parse(body);
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}
