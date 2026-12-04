"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { getSpeechMode, requestSpeech } from "@/lib/cloud-speech";
import type { SpeechMode } from "@/lib/cloud-speech";
import { getSharedAudioContext } from "@/lib/audio/wav-encode";
import { findVoice, getSynth, unlockSpeech } from "@/lib/svg-narration/browser-speech";

/** 朗读前去掉 Markdown 与公式标记，避免把符号念出来 */
export function stripMarkdownForSpeech(text: string): string {
    return text
        .replace(/```[\s\S]*?```/g, " ")
        .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
        .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
        .replace(/[`#$>*_~]/g, "")
        .replace(/\$\$?/g, "")
        .replace(/\n{2,}/g, "\n")
        .trim();
}

/**
 * 讲题回答的朗读：跟随统一语音设置。
 *
 * - 云端：用 Web Audio 播放（fetch → decodeAudioData → AudioBufferSourceNode）。
 *   iOS 上 `audio.play()` 只在点击的同步栈里被允许，网络回来再播会被静默拒绝；
 *   Web Audio 在 AudioContext 解锁后没有这个限制。
 * - 浏览器：Web Speech API（需要语音列表加载完成）。
 */
export function useTutorSpeech(language: "zh" | "en") {
    const [error, setError] = useState<string | null>(null);
    const modeRef = useRef<SpeechMode | null>(null);
    const sourceRef = useRef<AudioBufferSourceNode | null>(null);

    useEffect(() => {
        void getSpeechMode().then((mode) => {
            modeRef.current = mode;
        }).catch(() => {
            modeRef.current = "browser";
        });
    }, []);

    const stop = useCallback(() => {
        getSynth()?.cancel();
        try {
            sourceRef.current?.stop();
            sourceRef.current?.disconnect();
        } catch {
            // 已停止
        }
        sourceRef.current = null;
    }, []);

    const speak = useCallback(async (text: string) => {
        const plain = stripMarkdownForSpeech(text).slice(0, 4000);
        if (!plain) return;
        setError(null);
        stop();

        // 在点击的同步阶段激活 AudioContext（iOS 要求），之后异步播放不受限
        const context = getSharedAudioContext();
        if (context.state === "suspended") void context.resume().catch(() => {
            // 恢复失败时下面播放会报错
        });
        unlockSpeech();

        const mode = modeRef.current ?? await getSpeechMode();
        if (mode === "cloud") {
            try {
                const url = await requestSpeech(plain, language);
                const response = await fetch(url);
                if (!response.ok) throw new Error(`TTS_HTTP_${response.status}`);
                const buffer = await context.decodeAudioData(await response.arrayBuffer());
                const source = context.createBufferSource();
                source.buffer = buffer;
                source.connect(context.destination);
                sourceRef.current = source;
                source.start();
            } catch (err) {
                setError(err instanceof Error ? err.message : "TTS_FAILED");
            }
            return;
        }

        const synth = getSynth();
        if (!synth) {
            setError("TTS_UNSUPPORTED");
            return;
        }
        const utterance = new SpeechSynthesisUtterance(plain);
        utterance.lang = language === "en" ? "en-US" : "zh-CN";
        const voices = synth.getVoices();
        const voice = findVoice(voices, language);
        if (voice) utterance.voice = voice;
        synth.speak(utterance);
    }, [language, stop]);

    return { speak, stop, error };
}
