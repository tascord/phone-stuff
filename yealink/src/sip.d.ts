declare module 'sip' {
  export interface SipMessage {
    method?: string;
    uri?: string;
    version?: string;
    status?: number;
    reason?: string;
    headers: Record<string, any>;
    content?: string;
  }

  export interface SipOptions {
    port?: number;
    logger?: any;
    udp?: boolean;
    tcp?: boolean;
    address?: string;
    publicAddress?: string;
  }

  export interface SipStack {
    send(message: SipMessage, callback?: (response: SipMessage) => void): void;
    destroy(): void;
    encodeFlowUri?(flow: any): any;
    decodeFlowUri?(uri: any): any;
  }

  export function create(options: SipOptions, callback: (request: SipMessage, remote: any) => void): SipStack;
  export function start(options: SipOptions, callback: (request: SipMessage) => void): void;
  export function send(message: SipMessage, callback?: (response: SipMessage) => void): void;
  export function stop(): void;
  export function makeResponse(request: SipMessage, status: number | string, reason?: string): SipMessage;
}
