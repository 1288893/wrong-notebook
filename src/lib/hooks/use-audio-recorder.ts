"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export type AudioRecorderError = "insecure" | "unsupported" | "not-allowed" | "no-data" | "unknown";

export interface RecordedAudio {
    blob: Blob;
    durationMs: number;
}

function isSecureContext(): boolean {
    if (typeof window === "undefined") return false;
    if (window.isSecureContext) return true;
    const host = window.location.hostname;
    return host === "localhost" || host === "127.0.0.1" || host === "[::1]";
}

/** 选一个当前浏览器支持的录音格式：iOS 是 audio/mp4，Android/桌面多为 webm/opus */
function pickMimeType(): string | undefined {
    if (typeof MediaRecorder === "undefined" || typeof MediaRecorder.isTypeSupported !== "function") return undefined;
    const candidates = [
        "audio/mp4",
        "audio/mp4;codecs=mp4a.40.2",
        "audio/webm;codecs=opus",
        "audio/webm",
        "audio/ogg;codecs=opus",
    ];
    return candidates.find((type) => MediaRecorder.isTypeSupported(type));
}

interface ActiveRecording {
    recorder: MediaRecorder;
    stream: MediaStream;
    chunks: Blob[];
    startedAt: number;
    mimeType: string;
    resolveStop: ((result: RecordedAudio | null) => void) | null;
    /** 已被 release()：停止回调不再改界面状态 */
    released: boolean;
    /** 停止中的 Promise：重复调用 stop() 时复用，避免两个调用方互相覆盖导致挂起 */
    pending: Promise<RecordedAudio | null> | null;
}

/**
 * 语音输入录音（MediaRecorder，iOS 上是 audio/mp4）。
 * 录完返回原始音频 Blob 与时长，由调用方决定上传或解码。
 * 诊断信息会显示在界面上，便于真机定位问题。
 */
export function useAudioRecorder() {
    const [recording, setRecording] = useState(false);
    const [starting, setStarting] = useState(false);
    const [error, setError] = useState<AudioRecorderError | null>(null);
    const [diagnostics, setDiagnostics] = useState("");
    const [supported, setSupported] = useState(false);
    const activeRef = useRef<ActiveRecording | null>(null);
    const startingRef = useRef(false);

    // 能力检测放在挂载之后：服务端渲染与首帧保持一致，避免水合不一致
    useEffect(() => {
        const secure = isSecureContext();
        const hasMedia = typeof window !== "undefined" && !!navigator.mediaDevices?.getUserMedia;
        const hasRecorder = typeof window !== "undefined" && typeof MediaRecorder !== "undefined";
        const ok = secure && hasMedia && hasRecorder;
        // eslint-disable-next-line react-hooks/set-state-in-effect -- 能力检测依赖挂载后的 window
        setSupported(ok);
        if (ok) return;
        setError(secure ? "unsupported" : "insecure");
        setDiagnostics(`unsupported: secure=${secure} mediaRecorder=${hasRecorder} getUserMedia=${hasMedia}`);
    }, []);

    const start = useCallback(async () => {
        setError(null);
        // 防重入：等待麦克风授权期间再点一次，不能起第二个 recorder（否则前一个的流永不释放）
        if (startingRef.current || activeRef.current) return false;
        if (!supported) {
            const reason: AudioRecorderError = isSecureContext() ? "unsupported" : "insecure";
            setError(reason);
            setDiagnostics(`unsupported: secure=${isSecureContext()} mediaRecorder=${typeof MediaRecorder !== "undefined"} getUserMedia=${!!navigator.mediaDevices?.getUserMedia}`);
            return false;
        }
        startingRef.current = true;
        setStarting(true);
        let stream: MediaStream | null = null;
        try {
            stream = await navigator.mediaDevices.getUserMedia({ audio: true });
            const mimeType = pickMimeType();
            const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
            const active: ActiveRecording = {
                recorder,
                stream,
                chunks: [],
                startedAt: Date.now(),
                mimeType: recorder.mimeType || mimeType || "unknown",
                resolveStop: null,
                released: false,
                pending: null,
            };
            recorder.ondataavailable = (event) => {
                if (event.data.size) active.chunks.push(event.data);
            };
            recorder.onstop = () => {
                stream?.getTracks().forEach((track) => track.stop());
                const durationMs = Date.now() - active.startedAt;
                const size = active.chunks.reduce((sum, chunk) => sum + chunk.size, 0);
                const resolve = active.resolveStop;
                active.resolveStop = null;
                if (active.released) {
                    resolve?.(null);
                    return;
                }
                activeRef.current = null;
                setRecording(false);
                if (!size) {
                    setError("no-data");
                    setDiagnostics(`stop: 0 bytes in ${(durationMs / 1000).toFixed(1)}s mime=${active.mimeType}`);
                    resolve?.(null);
                    return;
                }
                setDiagnostics(`stop ok bytes=${size} ${(durationMs / 1000).toFixed(1)}s mime=${active.mimeType}`);
                resolve?.({ blob: new Blob(active.chunks, { type: active.mimeType }), durationMs });
            };
            recorder.start();
            activeRef.current = active;
            setRecording(true);
            setDiagnostics(`start ok mime=${active.mimeType} track=${stream.getAudioTracks()[0]?.readyState ?? "none"}`);
            return true;
        } catch (err) {
            // 已经拿到流但 recorder 起不来时，必须把麦克风还回去
            stream?.getTracks().forEach((track) => track.stop());
            const name = err instanceof Error ? err.name : "Error";
            setError(name === "NotAllowedError" ? "not-allowed" : "unknown");
            setDiagnostics(`start failed ${name}: ${err instanceof Error ? err.message : String(err)}`);
            setRecording(false);
            return false;
        } finally {
            startingRef.current = false;
            setStarting(false);
        }
    }, [supported]);

    const stop = useCallback(() => {
        const active = activeRef.current;
        if (!active) {
            setRecording(false);
            return Promise.resolve(null);
        }
        // 已在停止中：复用同一个 Promise，第二次调用不再碰 recorder
        if (active.pending) return active.pending;
        active.pending = new Promise<RecordedAudio | null>((resolve) => {
            active.resolveStop = resolve;
            try {
                active.recorder.stop();
            } catch {
                active.resolveStop = null;
                active.pending = null;
                setError("unknown");
                activeRef.current = null;
                setRecording(false);
                resolve(null);
            }
        });
        return active.pending;
    }, []);

    /** 关闭面板时释放：正在等待的 stop() 直接给 null，避免调用方永久挂起 */
    const release = useCallback(() => {
        const active = activeRef.current;
        activeRef.current = null;
        startingRef.current = false;
        setStarting(false);
        setRecording(false);
        if (!active) return;
        active.released = true;
        const resolve = active.resolveStop;
        active.resolveStop = null;
        try {
            if (active.recorder.state !== "inactive") active.recorder.stop();
        } catch {
            // 已停止
        }
        active.stream.getTracks().forEach((track) => track.stop());
        resolve?.(null);
        setDiagnostics((current) => `${current} | released`);
    }, []);

    return { supported, recording, starting, error, diagnostics, start, stop, release };
}
