import * as http from "http";
import * as https from "https";
import { parseWwwAuthenticate, buildAuthorizationHeader } from "./digestAuth";
import type { YealinkPhoneConfig } from "./types";

export class YealinkPushError extends Error {
  constructor(
    message: string,
    public readonly statusCode?: number,
    public readonly responseBody?: string
  ) {
    super(message);
    this.name = "YealinkPushError";
  }
}

/**
 * Handles authenticated HTTP POSTs to the phone's Push endpoint.
 * Yealink phones typically receive XML pushes via a POST to `/`
 * with the body prefixed by `xml=`.
 */
export class PushService {
  constructor(private readonly config: YealinkPhoneConfig) {}

  private get baseUrl(): { protocol: "http" | "https"; host: string; port: number } {
    return {
      protocol: this.config.protocol ?? "http",
      host: this.config.host,
      port: this.config.port ?? (this.config.protocol === "https" ? 443 : 80),
    };
  }

  /**
   * POSTs an XML body to the phone's push path. Automatically retries once
   * with an Authorization header if the phone challenges with 401.
   */
  async postXml(xmlBody: string, path = "/"): Promise<{ statusCode: number; body: string }> {
    const payload = `xml=${xmlBody}`;
    const first = await this.rawRequest(path, payload);

    if (first.statusCode !== 401) {
      this.assertOk(first);
      return first;
    }

    const wwwAuth = first.headers["www-authenticate"];
    if (!wwwAuth || !this.config.push) {
      throw new YealinkPushError(
        "Phone requires authentication but no push credentials were configured (YealinkPhoneConfig.push).",
        first.statusCode,
        first.body
      );
    }

    const challenge = parseWwwAuthenticate(Array.isArray(wwwAuth) ? wwwAuth[0] : wwwAuth);
    const authHeader = buildAuthorizationHeader(
      challenge,
      "POST",
      path,
      this.config.push.username,
      this.config.push.password
    );

    const second = await this.rawRequest(path, payload, { Authorization: authHeader });
    this.assertOk(second);
    return second;
  }

  private assertOk(res: { statusCode: number; body: string }) {
    if (res.statusCode < 200 || res.statusCode >= 300) {
      throw new YealinkPushError(
        `Push to phone failed with HTTP ${res.statusCode}`,
        res.statusCode,
        res.body
      );
    }
  }

  private rawRequest(
    path: string,
    body: string,
    extraHeaders: Record<string, string> = {}
  ): Promise<{ statusCode: number; body: string; headers: http.IncomingHttpHeaders }> {
    const { protocol, host, port } = this.baseUrl;
    const transport = protocol === "https" ? https : http;
    const timeout = this.config.requestTimeoutMs ?? 5000;

    return new Promise((resolve, reject) => {
      const req = transport.request(
        {
          host,
          port,
          path,
          method: "POST",
          timeout,
          rejectUnauthorized: !this.config.allowInsecureTLS,
          headers: {
            "Content-Type": "text/xml",
            "Content-Length": Buffer.byteLength(body),
            ...extraHeaders,
          },
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on("data", (chunk) => chunks.push(chunk));
          res.on("end", () => {
            resolve({
              statusCode: res.statusCode ?? 0,
              body: Buffer.concat(chunks).toString("utf8"),
              headers: res.headers,
            });
          });
        }
      );

      req.on("timeout", () => {
        req.destroy(new Error(`Request to phone timed out after ${timeout}ms`));
      });
      req.on("error", reject);
      req.write(body);
      req.end();
    });
  }
}
