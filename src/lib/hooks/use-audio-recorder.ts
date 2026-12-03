"use client";

import { useCallback, useRef, useState } from "react";

export type AudioRecorderError = "insecure" | "unsupported" | "not-allowed" | "unknown";

function isSecureContext(): boolean {
    if (typeof window === "undefined") return false;
    if (window.isSecureContext) return true;
    const host = window.location.hostname;
    return host === "localhost" || host === "127.0.0.1" || host === "[::1]";
}

/**
 * 录音（MediaRecorder）。用于浏览器自带语音识别不可用时，把录音上传给服务端 ASR。
 * 同样要求 HTTPS 或 localhost。
 */
export function useAudioRecorder() {
    const [recording, setRecording] = useState(false);
    const [error, setError] = useState<AudioRecorderError | null>(null);
    const mediaRef = useRef<MediaRecorder | null>(null);
    const chunksRef = useRef<BlobPart[]>([]);
    const resolveRef = useRef<((blob: Blob | null) => void) | null>(null);

    const supported = typeof window !== "undefined"
        && typeof MediaRecorder !== "undefined"
        && isSecureContext();

    const start = useCallback(async () => {
        setError(null);
        if (!supported) {
            setError(isSecureContext() ? "unsupported" : "insecure");
            return false;
        }
        try {
            const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
            const recorder = new MediaRecorder(stream);
            chunksRef.current = [];
            recorder.ondataavailable = (event) => {
                if (event.data.size) chunksRef.current.push(event.data);
            };
            recorder.onstop = () => {
                stream.getTracks().forEach((track) => track.stop());
                const blob = new Blob(chunksRef.current, { type: recorder.mimeType || "audio/webm" });
                resolveRef.current?.(blob.size ? blob : null);
                resolveRef.current = null;
                setRecording(false);
            };
            recorder.start();
            mediaRef.current = recorder;
            setRecording(true);
            return true;
        } catch {
            setError("not-allowed");
            setRecording(false);
            return false;
        }
    }, [supported]);

    const stop = useCallback(() => new Promise<Blob | null>((resolve) => {
        const recorder = mediaRef.current;
        if (!recorder || recorder.state === "inactive") {
            resolve(null);
            return;
        }
        resolveRef.current = resolve;
        recorder.stop();
    }), []);

    return { supported, recording, error, start, stop };
}
