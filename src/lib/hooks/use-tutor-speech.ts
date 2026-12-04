"use client";

import { useCallback, useEffect, useRef } from "react";
import { getSpeechAudio, getSpeechMode, requestSpeech, unlockSpeechAudio } from "@/lib/cloud-speech";
import type { SpeechMode } from "@/lib/cloud-speech";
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
 * - 设置为云端：走 /api/tts（同文本自动命中缓存）
 * - 设置为浏览器：用 Web Speech API 本地合成
 */
export function useTutorSpeech(language: "zh" | "en") {
    // 提前缓存语音模式：点击时不再 await，iOS 才允许同步 speak()/play()
    const modeRef = useRef<SpeechMode | null>(null);
    useEffect(() => {
        void getSpeechMode().then((mode) => {
            modeRef.current = mode;
        }).catch(() => {
            modeRef.current = "browser";
        });
    }, []);

    const stop = useCallback(() => {
        getSynth()?.cancel();
        const audio = getSpeechAudio();
        if (audio) {
            audio.pause();
            audio.currentTime = 0;
        }
    }, []);

    const speak = useCallback(async (text: string) => {
        const plain = stripMarkdownForSpeech(text).slice(0, 4000);
        if (!plain) return;

        // 关键：iOS Safari 只有在点击的同步阶段才允许播放。
        // 解锁必须放在第一个 await 之前，否则网络请求回来后再 play() 会被静默拒绝。
        stop();
        unlockSpeechAudio();
        unlockSpeech();

        const mode = modeRef.current ?? await getSpeechMode();
        if (mode === "cloud") {
            const url = await requestSpeech(plain, language);
            const audio = getSpeechAudio();
            if (!audio) return;
            // 挂到页面上，部分浏览器对游离的 audio 元素限制更严
            if (!audio.isConnected) document.body.appendChild(audio);
            audio.src = url;
            await audio.play().catch(() => {
                // 浏览器仍然拦截时，下次点击会再次解锁并重试
            });
            return;
        }

        const synth = getSynth();
        if (!synth) return;
        const utterance = new SpeechSynthesisUtterance(plain);
        utterance.lang = language === "en" ? "en-US" : "zh-CN";
        const voice = findVoice(synth.getVoices(), language);
        if (voice) utterance.voice = voice;
        synth.speak(utterance);
    }, [language, stop]);

    return { speak, stop };
}
