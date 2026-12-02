import WebSocket from 'ws';
import { inflateSync } from 'node:zlib';
import { ClientProperties, getIdentifyPayload } from './entities/identify';
import { OpCode } from './entities/OpCode';
import { DiscordUser, GatewayPayload, PresenceUpdatePayload } from './entities/types';
import { logger } from '../utils/logger';

export interface DiscordWebSocketOptions {
    /** Retry normal close code 1000 as well as transient failures. */
    alwaysReconnect: boolean;
    /** Optional OS, browser and device sent during IDENTIFY. */
    properties?: ClientProperties;
    /** Per-attempt deadline through READY/RESUMED, in milliseconds; default 30000. */
    connectionTimeout?: number;
    /** Gateway endpoint; defaults to wss://gateway.discord.gg/. */
    gatewayUrl?: string;
    /** Initial retry delay in milliseconds; default 5000. */
    reconnectDelay?: number;
    /** Maximum retry delay in milliseconds; default 60000. */
    maxReconnectDelay?: number;
}

/**
 * Manages Discord Gateway authentication, heartbeats and session resumption.
 * Owns one socket and one retry timer; the readiness promise survives failed attempts.
 */
export class DiscordWebSocket {
    private readonly options: DiscordWebSocketOptions & {
        connectionTimeout: number;
        reconnectDelay: number;
        maxReconnectDelay: number;
    };
    private ws: WebSocket | null = null;
    private sequence: number | null = null;
    private sessionId: string | null = null;
    private resumeGatewayUrl: string | null = null;
    private heartbeatTimer: ReturnType<typeof setTimeout> | null = null;
    private retryTimer: ReturnType<typeof setTimeout> | null = null;
    private connectTimer: ReturnType<typeof setTimeout> | null = null;
    private permanentClose = false;
    private active = false;
    private sessionReady = false;
    private lastHeartbeatAck = true;
    private presence: PresenceUpdatePayload | null = null;
    private retryDelay: number;
    private retryFloor = 0;
    private resolveReady!: (user: DiscordUser) => void;
    private rejectReady!: (error: Error) => void;
    /** Current logged-in user, available after READY. */
    public user: DiscordUser | null = null;
    /** Resolves on READY, or rejects if startup stops with a terminal error. */
    public readyPromise: Promise<DiscordUser>;

    /**
     * Create a gateway connection without opening the socket.
     * @param token - Discord user token for authentication.
     * @param options - Connection, identify and retry settings.
     * @throws If the token, timeout or reconnect delays are invalid.
     */
    constructor(
        private token: string,
        options: DiscordWebSocketOptions,
    ) {
        if (token.split('.').length < 3) throw new Error('Invalid token provided.');
        this.options = {
            ...options,
            connectionTimeout: options.connectionTimeout ?? 30000,
            reconnectDelay: options.reconnectDelay ?? 5000,
            maxReconnectDelay: options.maxReconnectDelay ?? 60000,
        };
        if (
            !Number.isFinite(this.options.connectionTimeout) ||
            !Number.isFinite(this.options.reconnectDelay) ||
            !Number.isFinite(this.options.maxReconnectDelay) ||
            this.options.connectionTimeout <= 0 ||
            this.options.reconnectDelay < 0 ||
            this.options.maxReconnectDelay < this.options.reconnectDelay
        ) {
            throw new Error('Invalid gateway timeout or reconnect delay.');
        }
        this.retryDelay = this.options.reconnectDelay;
        this.readyPromise = this.newReadyPromise();
    }

    private newReadyPromise(): Promise<DiscordUser> {
        const promise = new Promise<DiscordUser>((resolve, reject) => {
            this.resolveReady = resolve;
            this.rejectReady = reject;
        });
        // Low-level users may connect without awaiting readiness.
        void promise.catch(() => {});
        return promise;
    }

    /** Start connecting, resuming an existing session when possible. Repeated calls are safe. */
    public connect(): void {
        if (this.active) return;
        if (this.permanentClose) this.readyPromise = this.newReadyPromise();
        this.permanentClose = false;
        this.active = true;
        this.openSocket();
    }

    private openSocket(): void {
        if (this.permanentClose) return;
        this.sessionReady = false;
        this.retryFloor = 0;
        let socket: WebSocket;
        try {
            const url = new URL(this.resumeGatewayUrl || this.options.gatewayUrl || 'wss://gateway.discord.gg/');
            url.searchParams.set('v', '10');
            url.searchParams.set('encoding', 'json');
            // No zlib-stream is requested: binary payloads use independent zlib streams.
            url.searchParams.delete('compress');
            socket = new WebSocket(url, { maxPayload: 8 * 1024 * 1024 });
        } catch (error) {
            this.stop(new Error(`Invalid gateway URL: ${error}`));
            return;
        }
        this.ws = socket;
        // Covers DNS, TCP/TLS, HELLO, IDENTIFY and READY, not just HTTP upgrade.
        this.connectTimer = setTimeout(() => socket.terminate(), this.options.connectionTimeout);
        socket.on('message', (data, binary) => {
            if (socket !== this.ws || this.permanentClose) return;
            try {
                const raw = binary
                    ? inflateSync(data as Buffer, { maxOutputLength: 8 * 1024 * 1024 }).toString()
                    : data.toString();
                this.onMessage(JSON.parse(raw) as GatewayPayload);
            } catch (error) {
                logger.warn(`Invalid gateway payload: ${error}`);
                socket.terminate();
            }
        });
        socket.on('error', (error) => logger.warn(`Gateway transport error: ${error.message}`));
        socket.once('close', (code) => {
            if (socket !== this.ws) return;
            this.ws = null;
            this.clearConnectionTimers();
            if (code === 4007 || code === 4009) this.clearSession();
            if (this.permanentClose) return;
            if (!this.shouldReconnect(code)) {
                this.stop(new Error(`Gateway closed with code ${code}`));
                return;
            }
            if (this.sessionReady) this.retryDelay = this.options.reconnectDelay;
            const delay = Math.max(this.retryDelay, this.retryFloor);
            this.retryDelay = Math.min(this.options.maxReconnectDelay, this.retryDelay * 2);
            this.retryTimer = setTimeout(() => {
                this.retryTimer = null;
                this.openSocket();
            }, delay);
        });
    }

    private onMessage(payload: GatewayPayload): void {
        if (payload.s !== null && payload.s !== undefined) this.sequence = payload.s;
        switch (payload.op) {
            case OpCode.HELLO: {
                const interval = payload.d.heartbeat_interval;
                if (!Number.isFinite(interval) || interval <= 0) throw new Error('Invalid heartbeat interval');
                this.startHeartbeating(interval);
                this.sendJson(
                    this.sessionId && this.sequence !== null
                        ? {
                              op: OpCode.RESUME,
                              d: { token: this.token, session_id: this.sessionId, seq: this.sequence },
                          }
                        : { op: OpCode.IDENTIFY, d: getIdentifyPayload(this.token, this.options.properties) },
                );
                break;
            }
            case OpCode.DISPATCH:
                if (payload.t === 'READY') {
                    this.sessionId = payload.d.session_id;
                    this.resumeGatewayUrl = payload.d.resume_gateway_url || this.options.gatewayUrl || null;
                    this.user = payload.d.user;
                }
                if (payload.t === 'READY' || payload.t === 'RESUMED') {
                    this.sessionReady = true;
                    if (this.connectTimer) clearTimeout(this.connectTimer);
                    this.connectTimer = null;
                    if (this.user) this.resolveReady(this.user);
                    if (this.presence) this.sendJson({ op: OpCode.PRESENCE_UPDATE, d: this.presence });
                }
                break;
            case OpCode.HEARTBEAT_ACK:
                this.lastHeartbeatAck = true;
                break;
            case OpCode.HEARTBEAT:
                this.sendHeartbeat(false);
                break;
            case OpCode.INVALID_SESSION:
                if (!payload.d) this.clearSession();
                this.retryFloor = 1000 + Math.random() * 4000;
                this.ws?.terminate();
                break;
            case OpCode.RECONNECT:
                this.ws?.terminate();
                break;
        }
    }

    private clearSession(): void {
        this.sessionId = this.resumeGatewayUrl = null;
        this.sequence = null;
    }

    private startHeartbeating(interval: number): void {
        if (this.heartbeatTimer) clearTimeout(this.heartbeatTimer);
        this.lastHeartbeatAck = true;
        const tick = () => {
            if (!this.lastHeartbeatAck) {
                this.ws?.terminate();
                return;
            }
            if (this.ws?.readyState !== WebSocket.OPEN) return;
            this.sendHeartbeat();
            this.heartbeatTimer = setTimeout(tick, interval);
        };
        this.heartbeatTimer = setTimeout(tick, interval * Math.random());
    }

    private sendHeartbeat(trackAck = true): void {
        if (trackAck) this.lastHeartbeatAck = false;
        this.sendJson({ op: OpCode.HEARTBEAT, d: this.sequence });
    }

    /** Send presence when ready and retain the latest payload for replay after reconnect. */
    public sendActivity(presence: PresenceUpdatePayload): void {
        this.presence = structuredClone(presence);
        if (this.sessionReady) this.sendJson({ op: OpCode.PRESENCE_UPDATE, d: this.presence });
    }

    private sendJson(data: unknown): void {
        const socket = this.ws;
        if (socket?.readyState === WebSocket.OPEN) {
            socket.send(JSON.stringify(data), (error) => {
                if (error) socket.terminate();
            });
        }
    }

    private clearConnectionTimers(): void {
        if (this.heartbeatTimer) clearTimeout(this.heartbeatTimer);
        if (this.connectTimer) clearTimeout(this.connectTimer);
        this.heartbeatTimer = this.connectTimer = null;
    }

    private stop(error: Error): void {
        this.permanentClose = true;
        this.active = false;
        if (this.retryTimer) clearTimeout(this.retryTimer);
        this.retryTimer = null;
        this.clearConnectionTimers();
        this.rejectReady(error);
    }

    /**
     * Close the connection and its timers.
     * @param force - Disable retries even when alwaysReconnect is enabled.
     */
    public close(force = false): void {
        if (force || !this.options.alwaysReconnect) {
            this.stop(new Error('Gateway closed by client'));
            this.ws?.terminate();
        } else if (this.ws?.readyState === WebSocket.OPEN) {
            this.ws.close(1000, 'Client initiated closure');
        }
    }

    private shouldReconnect(code: number): boolean {
        return ![4004, 4010, 4011, 4012, 4013, 4014].includes(code) && (this.options.alwaysReconnect || code !== 1000);
    }
}
