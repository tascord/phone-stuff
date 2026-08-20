import type { YealinkClient } from "./YealinkClient";
import type { CallStateChangeEvent, PhoneEvent } from "./types";

/**
 * Base class for connectors (Discord, Teams, CLI, ...). This intentionally
 * does *not* implement any specific platform -- it just standardizes the
 * lifecycle and gives connectors a typed handle to the shared YealinkClient
 * so every connector wires up the same way.
 *
 * A concrete connector typically:
 *   1. Extends this class.
 *   2. Implements onCallStateChanged / onPhoneEvent to translate phone
 *      events into platform actions (post a Discord message, update a
 *      Teams presence, print to stdout, ...).
 *   3. Optionally calls this.client.pushMessage(...) / promptDial(...) in
 *      response to platform-side commands (a Discord slash command, a CLI
 *      flag, etc.).
 *
 * Example (sketch, not a real connector):
 *
 *   class CliConnector extends ConnectorBase {
 *     protected onCallStateChanged(event: CallStateChangeEvent) {
 *       console.log(`[phone] ${event.callState} ${event.callInfo?.callingPartyDirNum ?? ""}`);
 *     }
 *   }
 */
export abstract class ConnectorBase {
  protected constructor(protected readonly client: YealinkClient) {
    this.client.on("callStateChanged", (event) => this.onCallStateChanged(event));
    this.client.on("phoneEvent", (event) => this.onPhoneEvent(event));
    this.client.on("error", (err) => this.onError(err));
  }

  /** Called once to start the connector (connect to Discord/Teams, open stdin, etc.). */
  abstract start(): Promise<void> | void;

  /** Called to cleanly shut the connector down. */
  abstract stop(): Promise<void> | void;

  /**
   * Override to react to a normalized call-state change. Default is a
   * no-op so connectors that only care about pushing messages (not
   * reacting to phone state) don't have to implement this.
   */
  protected onCallStateChanged(_event: CallStateChangeEvent): void {
    // no-op by default
  }

  /**
   * Override to react to *any* event from the phone, including ones not
   * specifically modeled (see EventServer.ts). Default is a no-op.
   */
  protected onPhoneEvent(_event: PhoneEvent): void {
    // no-op by default
  }

  /** Override to handle transport errors talking to the phone. Default logs to stderr. */
  protected onError(err: Error): void {
    // eslint-disable-next-line no-console
    console.error(`[YealinkClient] error: ${err.message}`);
  }
}
