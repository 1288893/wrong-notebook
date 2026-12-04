"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { getSpeechMode, requestSpeech } from "@/lib/cloud-speech";
import type { SpeechMode } from "@/lib/cloud-speech";
import { getSharedAudioContext } from "@/lib/audio/wav-encode";
import { findVoice, getSynth, unlockSpeech } from "@/lib/svg-narration/browser-speech";

/** /api/tts 单段文字上限是 300 字，这里留一点余量 */
const CHUNK_LIMIT = 280;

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

/** 按句号等切段，保证每段不超过接口上限 */
export function splitForSpeech(text: string, limit = CHUNK_LIMIT): string[] {
    const sentences = text.split(/(?<=[。！？!?；;\n])/);
    const chunks: string[] = [];
    let current = "";
    for (const sentence of sentences) {
        if (!sentence) continue;
        if ((current + sentence).length <= limit) {
            current += sentence;
            continue;
        }
        if (current) chunks.push(current);
        if (sentence.length <= limit) {
            current = sentence;
            continue;
        }
        for (let index = 0; index < sentence.length; index += limit) {
            chunks.push(sentence.slice(index, index + limit));
        }
        current = "";
    }
    if (current) chunks.push(current);
    return chunks;
}

/**
 * 讲题回答的朗读：跟随统一语音设置。
 *
 * - 云端：用 Web Audio 播放（fetch → decodeAudioData → AudioBufferSourceNode）。
 *   iOS 上 `audio.play()` 只在点击的同步栈里被允许，Web Audio 解锁后没有这个限制。
 *   长回答按 280 字切段、逐段合成与播放（与 /api/tts 的单段上限一致）。
 * - 浏览器：Web Speech API。
 */
export function useTutorSpeech(language: "zh" | "en") {
    const [error, setError] = useState<string | null>(null);
    const [playing, setPlaying] = useState(false);
    const modeRef = useRef<SpeechMode | null>(null);
    const sourceRef = useRef<AudioBufferSourceNode | null>(null);
    /** 用于取消上一次朗读：每次 speak/stop 递增 */
    const generationRef = useRef(0);

    useEffect(() => {
        void getSpeechMode().then((mode) => {
            modeRef.current = mode;
        }).catch(() => {
            modeRef.current = "browser";
        });
    }, []);

    const stop = useCallback(() => {
        generationRef.current += 1;
        getSynth()?.cancel();
        try {
            sourceRef.current?.stop();
            sourceRef.current?.disconnect();
        } catch {
            // 已停止
        }
        sourceRef.current = null;
        setPlaying(false);
    }, []);

    const speak = useCallback(async (text: string) => {
        const plain = stripMarkdownForSpeech(text).slice(0, 4000);
        if (!plain) return;

        stop();
        const generation = generationRef.current;
        setError(null);
        setPlaying(true);

        // 在点击的同步阶段激活 AudioContext（iOS 要求），之后异步播放不受限
        const context = getSharedAudioContext();
        if (context.state === "suspended") void context.resume().catch(() => {
            // 恢复失败时下面播放会报错
        });
        unlockSpeech();

        const mode = modeRef.current ?? await getSpeechMode();
        try {
            if (mode === "cloud") {
                for (const chunk of splitForSpeech(plain)) {
                    if (generation !== generationRef.current) return;
                    const url = await requestSpeech(chunk, language);
                    const response = await fetch(url);
                    if (!response.ok) throw new Error(`TTS_HTTP_${response.status}`);
                    const buffer = await context.decodeAudioData(await response.arrayBuffer());
                    if (generation !== generationRef.current) return;
                    await new Promise<void>((resolve, reject) => {
                        const source = context.createBufferSource();
                        source.buffer = buffer;
                        source.connect(context.destination);
                        source.onended = () => resolve();
                        try {
                            source.start();
                        } catch (err) {
                            reject(err);
                        }
                        sourceRef.current = source;
                    });
                }
                return;
            }

            const synth = getSynth();
            if (!synth) throw new Error("TTS_UNSUPPORTED");
            const utterance = new SpeechSynthesisUtterance(plain);
            utterance.lang = language === "en" ? "en-US" : "zh-CN";
            const voice = findVoice(synth.getVoices(), language);
            if (voice) utterance.voice = voice;
            synth.speak(utterance);
        } catch (err) {
            if (generation === generationRef.current) {
                setError(err instanceof Error ? err.message : "TTS_FAILED");
            }
        } finally {
            if (generation === generationRef.current) setPlaying(false);
        }
    }, [language, stop]);

    return { speak, stop, error, playing };
}
