"use client";

import { useCallback } from "react";
import { getSpeechAudio, getSpeechMode, requestSpeech, unlockSpeechAudio } from "@/lib/cloud-speech";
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
        stop();

        const mode = await getSpeechMode();
        if (mode === "cloud") {
            unlockSpeechAudio();
            const url = await requestSpeech(plain, language);
            const audio = getSpeechAudio();
            if (!audio) return;
            audio.src = url;
            await audio.play().catch(() => {
                // 浏览器拦截自动播放时，下次点击再试
            });
            return;
        }

        const synth = getSynth();
        if (!synth) return;
        unlockSpeech();
        const utterance = new SpeechSynthesisUtterance(plain);
        utterance.lang = language === "en" ? "en-US" : "zh-CN";
        const voice = findVoice(synth.getVoices(), language);
        if (voice) utterance.voice = voice;
        synth.speak(utterance);
    }, [language, stop]);

    return { speak, stop };
}
