import * as crypto from "crypto";

/**
 * Minimal RFC 2617 HTTP Digest client, since Node has no built-in support
 * for it and Yealink phones challenge the Push API with Digest auth by
 * default (apps.push.username / apps.push.password).
 *
 * Usage pattern (see PushService.ts):
 *   1. Make the request with no Authorization header.
 *   2. If you get a 401 with a WWW-Authenticate header, parse it here.
 *   3. Build the Authorization header for the retry.
 *
 * Basic auth is also supported as a fallback since some deployments disable
 * digest and rely on network isolation instead.
 */

export interface DigestChallenge {
  scheme: "Digest" | "Basic";
  realm?: string;
  nonce?: string;
  qop?: string;
  opaque?: string;
  algorithm?: string;
}

/** Parses a WWW-Authenticate header into a challenge description. */
export function parseWwwAuthenticate(header: string): DigestChallenge {
  const scheme = header.trim().toLowerCase().startsWith("basic") ? "Basic" : "Digest";
  const params: Record<string, string> = {};
  const re = /(\w+)=("([^"]*)"|[^,\s]+)/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(header)) !== null) {
    const key = match[1].toLowerCase();
    const value = match[3] !== undefined ? match[3] : match[2];
    params[key] = value;
  }
  return {
    scheme,
    realm: params.realm,
    nonce: params.nonce,
    qop: params.qop,
    opaque: params.opaque,
    algorithm: params.algorithm,
  };
}

function md5(input: string): string {
  return crypto.createHash("md5").update(input).digest("hex");
}

/**
 * Builds the Authorization header value for a follow-up request, given the
 * challenge from a 401 response.
 */
export function buildAuthorizationHeader(
  challenge: DigestChallenge,
  method: string,
  uriPath: string,
  username: string,
  password: string
): string {
  if (challenge.scheme === "Basic") {
    const b64 = Buffer.from(`${username}:${password}`).toString("base64");
    return `Basic ${b64}`;
  }

  if (!challenge.realm || !challenge.nonce) {
    throw new Error("Digest challenge missing realm/nonce -- cannot authenticate");
  }

  const ha1 = md5(`${username}:${challenge.realm}:${password}`);
  const ha2 = md5(`${method.toUpperCase()}:${uriPath}`);
  const nc = "00000001";
  const cnonce = crypto.randomBytes(8).toString("hex");

  let response: string;
  const qop = challenge.qop?.split(",")[0]?.trim(); // e.g. "auth,auth-int" -> "auth"

  if (qop) {
    response = md5(`${ha1}:${challenge.nonce}:${nc}:${cnonce}:${qop}:${ha2}`);
  } else {
    response = md5(`${ha1}:${challenge.nonce}:${ha2}`);
  }

  const parts = [
    `username="${username}"`,
    `realm="${challenge.realm}"`,
    `nonce="${challenge.nonce}"`,
    `uri="${uriPath}"`,
    `response="${response}"`,
    `algorithm=${challenge.algorithm || "MD5"}`,
  ];

  if (qop) {
    parts.push(`qop=${qop}`, `nc=${nc}`, `cnonce="${cnonce}"`);
  }
  if (challenge.opaque) {
    parts.push(`opaque="${challenge.opaque}"`);
  }

  return `Digest ${parts.join(", ")}`;
}
