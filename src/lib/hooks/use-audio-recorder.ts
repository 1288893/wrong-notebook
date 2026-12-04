"use client";

import { useCallback, useRef, useState } from "react";
import { encodeWavMono } from "@/lib/audio/wav-encode";

export type AudioRecorderError = "insecure" | "unsupported" | "not-allowed" | "no-data" | "unknown";

function isSecureContext(): boolean {
    if (typeof window === "undefined") return false;
    if (window.isSecureContext) return true;
    const host = window.location.hostname;
    return host === "localhost" || host === "127.0.0.1" || host === "[::1]";
}

interface ActiveRecording {
    context: AudioContext;
    source: MediaStreamAudioSourceNode;
    processor: ScriptProcessorNode;
    stream: MediaStream;
    chunks: Float32Array[];
    startedAt: number;
}

/**
 * 语音输入录音（PCM 直采）。每次录音都新建 AudioContext 与麦克风流，录完立即释放。
 *
 * 同时记录诊断信息（上下文状态、采样率、采集块数、字节数、耗时），
 * 在界面上显示，便于在 iPhone 上定位「第二次录不到」这类只在真机上出现的问题。
 */
export function useAudioRecorder() {
    const [recording, setRecording] = useState(false);
    const [error, setError] = useState<AudioRecorderError | null>(null);
    const [diagnostics, setDiagnostics] = useState<string>("");
    const activeRef = useRef<ActiveRecording | null>(null);

    const supported = typeof window !== "undefined"
        && typeof AudioContext !== "undefined"
        && !!navigator.mediaDevices?.getUserMedia
        && isSecureContext();

    const start = useCallback(async () => {
        setError(null);
        setDiagnostics("starting…");
        if (!supported) {
            setError(isSecureContext() ? "unsupported" : "insecure");
            setDiagnostics(isSecureContext() ? "unsupported" : "insecure-context");
            return false;
        }
        try {
            const context = new AudioContext();
            const resumeState = context.state;
            if (context.state === "suspended") await context.resume();
            const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
            const track = stream.getAudioTracks()[0];
            const source = context.createMediaStreamSource(stream);
            const processor = context.createScriptProcessor(4096, 1, 1);
            const chunks: Float32Array[] = [];
            processor.onaudioprocess = (event) => {
                chunks.push(new Float32Array(event.inputBuffer.getChannelData(0)));
            };
            source.connect(processor);
            processor.connect(context.destination);
            activeRef.current = { context, source, processor, stream, chunks, startedAt: Date.now() };
            setRecording(true);
            setDiagnostics(
                `start ok ctx=${context.state}(was ${resumeState}) sr=${context.sampleRate} track=${track?.readyState ?? "none"} mic=${track?.getSettings?.().deviceId ? "id" : "?"}`,
            );
            return true;
        } catch (err) {
            const name = err instanceof Error ? err.name : "Error";
            setError(name === "NotAllowedError" ? "not-allowed" : "unknown");
            setDiagnostics(`start failed ${name}: ${err instanceof Error ? err.message : String(err)}`);
            setRecording(false);
            return false;
        }
    }, [supported]);

    const stop = useCallback(() => new Promise<Blob | null>((resolve) => {
        const active = activeRef.current;
        if (!active) {
            setRecording(false);
            resolve(null);
            return;
        }
        activeRef.current = null;
        setRecording(false);
        try {
            active.processor.disconnect();
            active.source.disconnect();
        } catch {
            // 已断开
        }
        active.stream.getTracks().forEach((track) => track.stop());
        const sampleRate = active.context.sampleRate;
        const contextState = active.context.state;
        void active.context.close().catch(() => {
            // 关闭失败忽略
        });

        const total = active.chunks.reduce((sum, chunk) => sum + chunk.length, 0);
        const seconds = ((Date.now() - active.startedAt) / 1000).toFixed(1);
        if (!total) {
            setError("no-data");
            setDiagnostics(`stop: 0 samples in ${seconds}s ctx=${contextState} sr=${sampleRate}`);
            resolve(null);
            return;
        }
        const samples = new Float32Array(total);
        let offset = 0;
        for (const chunk of active.chunks) {
            samples.set(chunk, offset);
            offset += chunk.length;
        }
        const wav = encodeWavMono(samples, sampleRate);
        setDiagnostics(`stop ok samples=${total} bytes=${wav.size} ${seconds}s sr=${sampleRate} ctx=${contextState}`);
        resolve(new Blob([wav], { type: "audio/wav" }));
    }), []);

    /** 关闭面板时释放 */
    const release = useCallback(() => {
        const active = activeRef.current;
        activeRef.current = null;
        setRecording(false);
        if (!active) return;
        try {
            active.processor.disconnect();
            active.source.disconnect();
        } catch {
            // 已断开
        }
        active.stream.getTracks().forEach((track) => track.stop());
        void active.context.close().catch(() => {
            // 忽略
        });
        setDiagnostics((current) => `${current} | released`);
    }, []);

    return { supported, recording, error, diagnostics, start, stop, release };
}
