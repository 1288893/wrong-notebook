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

interface RecorderNodes {
    source: MediaStreamAudioSourceNode;
    processor: ScriptProcessorNode;
    stream: MediaStream;
}

/**
 * 语音输入录音（PCM 直采）。
 *
 * 针对 iOS「只有第一次能录」的根因处理：
 * - 不用 MediaRecorder（iOS 上与 AudioContext 混用会第二次录不到数据）；
 * - **麦克风流只申请一次并一直复用**，每次录音只是开始/停止收集 PCM，
 *   不再反复调用 getUserMedia；
 * - 面板关闭时调用 release() 释放麦克风与音频节点。
 */
export function useAudioRecorder() {
    const [recording, setRecording] = useState(false);
    const [error, setError] = useState<AudioRecorderError | null>(null);
    const nodesRef = useRef<RecorderNodes | null>(null);
    const collectingRef = useRef(false);
    const chunksRef = useRef<Float32Array[]>([]);

    const supported = typeof window !== "undefined"
        && typeof AudioContext !== "undefined"
        && !!navigator.mediaDevices?.getUserMedia
        && isSecureContext();

    /** 首次使用时建立音频管线，之后一直复用 */
    const ensureNodes = useCallback(async (): Promise<RecorderNodes | null> => {
        if (nodesRef.current) return nodesRef.current;
        const context = getSharedAudioContext();
        if (context.state === "suspended") await context.resume().catch(() => {
            // 恢复失败时继续尝试
        });
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        const source = context.createMediaStreamSource(stream);
        const processor = context.createScriptProcessor(4096, 1, 1);
        processor.onaudioprocess = (event) => {
            if (!collectingRef.current) return;
            chunksRef.current.push(new Float32Array(event.inputBuffer.getChannelData(0)));
        };
        source.connect(processor);
        processor.connect(context.destination);
        nodesRef.current = { source, processor, stream };
        return nodesRef.current;
    }, []);

    const start = useCallback(async () => {
        setError(null);
        if (!supported) {
            setError(isSecureContext() ? "unsupported" : "insecure");
            return false;
        }
        try {
            const nodes = await ensureNodes();
            if (!nodes) return false;
            const context = getSharedAudioContext();
            if (context.state === "suspended") await context.resume().catch(() => {
                // 继续尝试录音
            });
            chunksRef.current = [];
            collectingRef.current = true;
            setRecording(true);
            return true;
        } catch {
            setError("not-allowed");
            setRecording(false);
            return false;
        }
    }, [ensureNodes, supported]);

    const stop = useCallback(() => new Promise<Blob | null>((resolve) => {
        if (!nodesRef.current || !collectingRef.current) {
            collectingRef.current = false;
            setRecording(false);
            resolve(null);
            return;
        }
        collectingRef.current = false;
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

    /** 关闭面板时释放麦克风（不关共享 AudioContext，其它功能还在用） */
    const release = useCallback(() => {
        collectingRef.current = false;
        const nodes = nodesRef.current;
        nodesRef.current = null;
        chunksRef.current = [];
        setRecording(false);
        if (!nodes) return;
        try {
            nodes.processor.disconnect();
            nodes.source.disconnect();
        } catch {
            // 已断开
        }
        nodes.stream.getTracks().forEach((track) => track.stop());
    }, []);

    return { supported, recording, error, start, stop, release };
}
