import { EventEmitter } from 'events';
import { CombinedSpaState, HeatModeValue } from './protocol';
export interface RetryBackoffPolicy {
    initialDelayMs: number;
    maxDelayMs: number;
    multiplier: number;
    commandMaxRetries: number;
}
export declare const DEFAULT_RETRY_POLICY: RetryBackoffPolicy;
/**
 * Compute capped exponential backoff delay with optional +/-15% jitter.
 * Never returns Infinity or stops retrying — always caps at maxDelayMs.
 */
export declare function computeBackoffDelayMs(consecutiveFailures: number, policy: Pick<RetryBackoffPolicy, 'initialDelayMs' | 'maxDelayMs' | 'multiplier'>, jitterFactor?: number): number;
export interface SundanceClientOptions {
    host: string;
    port: number;
    pollIntervalSeconds: number;
    persistentConnection: boolean;
    connectTimeoutMs?: number;
    inactivityTimeoutMs?: number;
    freshnessWindowMs?: number;
    quietReconnectLogs?: boolean;
    retryPolicy?: Partial<RetryBackoffPolicy>;
    log?: {
        info: (msg: string) => void;
        warn: (msg: string) => void;
        error: (msg: string) => void;
        debug: (msg: string) => void;
    };
}
export declare class SundanceClient extends EventEmitter {
    private readonly options;
    private state;
    private pollTimer?;
    private reconnectTimer?;
    private socket?;
    private rxBuf;
    private opQueue;
    private stopped;
    private persistentMode;
    private lastFrameAt;
    private consecutiveFailures;
    private hasConnectedOnce;
    private readonly retryPolicy;
    private readonly freshnessWindowMs;
    private readonly quietReconnectLogs;
    constructor(options: SundanceClientOptions);
    getState(): CombinedSpaState;
    getConsecutiveFailures(): number;
    isPersistentConnection(): boolean;
    /**
     * Dynamically enable or disable persistent TCP connection at runtime
     * (e.g. from the optional HomeKit switch) so users can release port 4257
     * for the SunSmart 2.0 mobile app without restarting Homebridge.
     */
    setPersistentConnection(enabled: boolean): void;
    start(): void;
    stop(): void;
    pollOnce(): Promise<CombinedSpaState>;
    sendToggle(code: number): Promise<void>;
    sendSetHeatMode(mode: HeatModeValue): Promise<void>;
    sendSetTempF(tempF: number): Promise<void>;
    sendLightBrightness(percent: number): Promise<void>;
    /**
     * Send a light color preset command while preserving the current dimmer level
     * (if the spa firmware resets brightness to 100% on color change, immediately
     * re-apply the previous quantized brightness in the same session).
     */
    sendLightColor(colorCode: number, preserveBrightness?: number): Promise<void>;
    private sendCommandWithRetry;
    /**
     * Returns the persistent socket only if it is open, writable, and has received
     * a valid status/light frame within freshnessWindowMs (default 3s).
     */
    private getFreshPersistentSocket;
    private recycleStalePersistentSocket;
    private writeFrame;
    /**
     * Retry a user-initiated HomeKit command up to commandMaxRetries times with short backoff.
     * Failing a single command NEVER disables background polling or reconnection.
     */
    private executeWithCommandRetry;
    private scheduleNextPoll;
    private recordSuccess;
    private recordFailure;
    private enqueue;
    private connectPersistent;
    private withTransientSocket;
    private handleData;
    private processFrame;
    private sleep;
}
