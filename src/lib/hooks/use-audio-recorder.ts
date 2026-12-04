"use client";

import { useCallback, useRef, useState } from "react";
import { encodeWavMono, getSharedAudioContext } from "@/lib/audio/wav-encode";

export type AudioRecorderError = "insecure" | "unsupported" | "not-allowed" | "unknown";

function isSecureContext(): boolean {
    if (typeof window === "undefined") return false;
    if (window.isSecureContext) return true;
    const host = window.location.hostname;
    return host === "localhost" || host === "127.0.0.1" || host === "[::1]";
}

/**
 * 录音（PCM 直采，不用 MediaRecorder）。
 *
 * iOS Safari 上 MediaRecorder 与 AudioContext 混用会导致第二次录音
 * `ondataavailable` 不再触发（社区已多次复现），因此这里直接把麦克风流接到
 * ScriptProcessor 采集 PCM，停止时编码成 WAV 上传给 ASR，全程不碰 MediaRecorder，
 * 也不需要 decodeAudioData。
 */
export function useAudioRecorder() {
    const [recording, setRecording] = useState(false);
    const [error, setError] = useState<AudioRecorderError | null>(null);
    const nodesRef = useRef<{
        source: MediaStreamAudioSourceNode;
        processor: ScriptProcessorNode;
        stream: MediaStream;
    } | null>(null);
    const chunksRef = useRef<Float32Array[]>([]);

    const supported = typeof window !== "undefined"
        && typeof AudioContext !== "undefined"
        && !!navigator.mediaDevices?.getUserMedia
        && isSecureContext();

    const start = useCallback(async () => {
        setError(null);
        if (!supported) {
            setError(isSecureContext() ? "unsupported" : "insecure");
            return false;
        }
        try {
            const context = getSharedAudioContext();
            if (context.state === "suspended") {
                await context.resume().catch(() => {
                    // 恢复失败时继续尝试采集
                });
            }
            const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
            const source = context.createMediaStreamSource(stream);
            // ScriptProcessor 虽已不推荐，但在 iOS Safari 上兼容性最好
            const processor = context.createScriptProcessor(4096, 1, 1);
            chunksRef.current = [];
            processor.onaudioprocess = (event) => {
                chunksRef.current.push(new Float32Array(event.inputBuffer.getChannelData(0)));
            };
            source.connect(processor);
            processor.connect(context.destination);
            nodesRef.current = { source, processor, stream };
            setRecording(true);
            return true;
        } catch {
            setError("not-allowed");
            setRecording(false);
            return false;
        }
    }, [supported]);

    const stop = useCallback(() => new Promise<Blob | null>((resolve) => {
        const nodes = nodesRef.current;
        if (!nodes) {
            resolve(null);
            return;
        }
        try {
            nodes.processor.disconnect();
            nodes.source.disconnect();
        } catch {
            // 已断开则忽略
        }
        nodes.stream.getTracks().forEach((track) => track.stop());
        nodesRef.current = null;
        setRecording(false);

        const total = chunksRef.current.reduce((sum, chunk) => sum + chunk.length, 0);
        const chunks = chunksRef.current;
        chunksRef.current = [];
        if (!total) {
            resolve(null);
            return;
        }
        const samples = new Float32Array(total);
        let offset = 0;
        for (const chunk of chunks) {
            samples.set(chunk, offset);
            offset += chunk.length;
        }
        const sampleRate = getSharedAudioContext().sampleRate;
        resolve(new Blob([encodeWavMono(samples, sampleRate)], { type: "audio/wav" }));
    }), []);

    return { supported, recording, error, start, stop };
}
