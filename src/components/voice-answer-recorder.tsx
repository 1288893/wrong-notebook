"use client";

import { useState } from "react";
import { Check, Loader2, Mic, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAudioRecorder } from "@/lib/hooks/use-audio-recorder";
import { audioBlobToWav } from "@/lib/audio/wav-encode";
import { useLanguage } from "@/contexts/LanguageContext";

interface VoiceAnswerRecorderProps {
    /** 已有录音时为 true，显示「已录制」与取消按钮 */
    recorded: boolean;
    onRecorded: (blob: Blob | null) => void;
    onClear: () => void;
    disabled?: boolean;
}

/**
 * 练习的「语音作答」：录完后不转文字，直接把音频交给语音判题接口。
 * 与语音输入（转文字填入答案）区分开。
 */
export function VoiceAnswerRecorder({ recorded, onRecorded, onClear, disabled }: VoiceAnswerRecorderProps) {
    const { t } = useLanguage();
    const recorder = useAudioRecorder();
    const [converting, setConverting] = useState(false);

    const toggle = async () => {
        if (disabled || converting) return;
        if (!recorder.recording) {
            await recorder.start();
            return;
        }
        const result = await recorder.stop();
        if (!result) return;
        setConverting(true);
        try {
            const wav = result.blob.type === "audio/wav" ? result.blob : await audioBlobToWav(result.blob);
            onRecorded(wav);
        } catch {
            onRecorded(null);
        } finally {
            setConverting(false);
        }
    };

    if (!recorder.supported) return null;

    if (recorded) {
        return (
            <div className="flex items-center gap-1">
                <span className="flex items-center gap-1 text-xs text-emerald-600 dark:text-emerald-400">
                    <Check className="h-3.5 w-3.5" />
                    {t.practice.voiceRecorded}
                </span>
                <Button type="button" size="sm" variant="ghost" className="h-7 w-7 p-0" onClick={onClear} disabled={disabled} aria-label={t.practice.voiceClear}>
                    <X className="h-3.5 w-3.5" />
                </Button>
            </div>
        );
    }

    return (
        <Button
            type="button"
            size="sm"
            variant={recorder.recording ? "default" : "outline"}
            onClick={() => void toggle()}
            disabled={disabled || converting}
            title={recorder.recording ? t.tutor.recording : t.practice.voiceAnswer}
        >
            {converting ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Mic className="mr-1 h-4 w-4" />}
            {recorder.recording ? t.tutor.listening : t.practice.voiceAnswer}
        </Button>
    );
}
