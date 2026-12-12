"use client";

import { useState } from "react";
import { Loader2, Mic } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAudioRecorder } from "@/lib/hooks/use-audio-recorder";
import { audioBlobToWav } from "@/lib/audio/wav-encode";
import { useLanguage } from "@/contexts/LanguageContext";

interface VoiceInputButtonProps {
    /** 识别完成后把文字交给调用方（追加到答案或白板） */
    onText: (text: string) => void;
    disabled?: boolean;
    className?: string;
}

/**
 * 语音输入按钮：点一下录音、再点一下结束，识别出的文字直接回调。
 * 供白板、练习答案等需要「少打字」的地方复用。
 */
export function VoiceInputButton({ onText, disabled, className }: VoiceInputButtonProps) {
    const { t } = useLanguage();
    const recorder = useAudioRecorder();
    const [busy, setBusy] = useState(false);

    const toggle = async () => {
        if (disabled || busy) return;
        if (!recorder.recording) {
            await recorder.start();
            return;
        }
        const recorded = await recorder.stop();
        if (!recorded) return;
        setBusy(true);
        try {
            const wav = recorded.blob.type === "audio/wav" ? recorded.blob : await audioBlobToWav(recorded.blob);
            const form = new FormData();
            form.append("file", wav, "speech.wav");
            const response = await fetch("/api/asr", { method: "POST", body: form });
            const data = await response.json().catch(() => null) as { text?: string } | null;
            if (response.ok && data?.text) onText(data.text.trim());
        } catch {
            // 失败时保持静默，调用方仍可手动输入
        } finally {
            setBusy(false);
        }
    };

    if (!recorder.supported) return null;

    return (
        <Button
            type="button"
            size="sm"
            variant={recorder.recording ? "default" : "outline"}
            onClick={() => void toggle()}
            disabled={disabled || busy}
            title={recorder.recording ? t.tutor.recording : t.tutor.holdToTalk}
            aria-label={t.tutor.speakInput}
            className={className ?? "h-9 w-9 shrink-0 rounded-full p-0"}
        >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Mic className="h-4 w-4" />}
        </Button>
    );
}
