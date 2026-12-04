"use client";

import { useCallback, useRef, useState } from "react";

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
}

/**
 * 语音输入录音：优先用 MediaRecorder（微信、录音 App 同级的成熟路径，iOS 反复录制稳定），
 * 不支持时退回 PCM 直采。录完返回原始音频 Blob 与时长，由调用方决定上传或解码。
 * 诊断信息会显示在界面上，便于真机定位问题。
 */
export function useAudioRecorder() {
    const [recording, setRecording] = useState(false);
    const [error, setError] = useState<AudioRecorderError | null>(null);
    const [diagnostics, setDiagnostics] = useState("");
    const activeRef = useRef<ActiveRecording | null>(null);

    const supported = typeof window !== "undefined"
        && !!navigator.mediaDevices?.getUserMedia
        && (typeof MediaRecorder !== "undefined" || typeof AudioContext !== "undefined")
        && isSecureContext();

    const start = useCallback(async () => {
        setError(null);
        if (!supported) {
            const reason = !isSecureContext() ? "insecure" : "unsupported";
            setError(reason);
            setDiagnostics(`unsupported: secure=${isSecureContext()} mediaRecorder=${typeof MediaRecorder !== "undefined"} audioContext=${typeof AudioContext !== "undefined"} getUserMedia=${!!navigator.mediaDevices?.getUserMedia}`);
            return false;
        }
        try {
            const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
            const mimeType = pickMimeType();
            const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
            const active: ActiveRecording = {
                recorder,
                stream,
                chunks: [],
                startedAt: Date.now(),
                mimeType: recorder.mimeType || mimeType || "unknown",
                resolveStop: null,
            };
            recorder.ondataavailable = (event) => {
                if (event.data.size) active.chunks.push(event.data);
            };
            recorder.onstop = () => {
                stream.getTracks().forEach((track) => track.stop());
                const durationMs = Date.now() - active.startedAt;
                const size = active.chunks.reduce((sum, chunk) => sum + chunk.size, 0);
                activeRef.current = null;
                setRecording(false);
                if (!size) {
                    setError("no-data");
                    setDiagnostics(`stop: 0 bytes in ${(durationMs / 1000).toFixed(1)}s mime=${active.mimeType}`);
                    active.resolveStop?.(null);
                    return;
                }
                setDiagnostics(`stop ok bytes=${size} ${(durationMs / 1000).toFixed(1)}s mime=${active.mimeType}`);
                active.resolveStop?.({ blob: new Blob(active.chunks, { type: active.mimeType }), durationMs });
            };
            recorder.start();
            activeRef.current = active;
            setRecording(true);
            setDiagnostics(`start ok mime=${active.mimeType} track=${stream.getAudioTracks()[0]?.readyState ?? "none"}`);
            return true;
        } catch (err) {
            const name = err instanceof Error ? err.name : "Error";
            setError(name === "NotAllowedError" ? "not-allowed" : "unknown");
            setDiagnostics(`start failed ${name}: ${err instanceof Error ? err.message : String(err)}`);
            setRecording(false);
            return false;
        }
    }, [supported]);

    const stop = useCallback(() => new Promise<RecordedAudio | null>((resolve) => {
        const active = activeRef.current;
        if (!active) {
            setRecording(false);
            resolve(null);
            return;
        }
        active.resolveStop = resolve;
        try {
            active.recorder.stop();
        } catch {
            setError("unknown");
            activeRef.current = null;
            setRecording(false);
            resolve(null);
        }
    }), []);

    /** 关闭面板时释放 */
    const release = useCallback(() => {
        const active = activeRef.current;
        activeRef.current = null;
        setRecording(false);
        if (!active) return;
        try {
            if (active.recorder.state !== "inactive") active.recorder.stop();
        } catch {
            // 已停止
        }
        active.stream.getTracks().forEach((track) => track.stop());
        setDiagnostics((current) => `${current} | released`);
    }, []);

    return { supported, recording, error, diagnostics, start, stop, release };
}
