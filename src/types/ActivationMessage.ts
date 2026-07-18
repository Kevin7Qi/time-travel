export type ActivationMessage = {
    msg: 'active';
    fakeDate: string;
    tickStartTimestamp: string | null;
    timezone: string | null;
    isClockStopped: boolean;
};

/** sent by auto-apply.ts; the worker responds with the browser-session nonce (string | null) */
export type SessionNonceRequest = {
    msg: 'getSessionNonce';
};

export type WorkerMessage = ActivationMessage | SessionNonceRequest;
