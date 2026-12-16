"use client";

import { useEffect, useRef, useState } from "react";
import type { ChangeEvent } from "react";
import { Camera, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useLanguage } from "@/contexts/LanguageContext";
import { toast } from "@/lib/feedback";
import { prepareAnswerPhoto } from "@/lib/practice/photo-answer";

interface PhotoAnswerButtonProps {
    /** 照片压缩完成后回调（与白板提交同一路径：/api/practice/grade-drawing） */
    onSubmit: (image: Blob) => void;
    disabled?: boolean;
    busy?: boolean;
}

/**
 * 练习的「拍照作答」按钮：调用手机相机（或选择已有照片），识别手写体并按评分点判分。
 * 不新增识别接口，与白板共用 /api/practice/grade-drawing 与同一套判分流程。
 */
export function PhotoAnswerButton({ onSubmit, disabled, busy }: PhotoAnswerButtonProps) {
    const { t } = useLanguage();
    const inputRef = useRef<HTMLInputElement>(null);
    const previewRef = useRef<string | null>(null);
    const [preview, setPreview] = useState<string | null>(null);
    const [preparing, setPreparing] = useState(false);

    useEffect(() => () => {
        if (previewRef.current) URL.revokeObjectURL(previewRef.current);
    }, []);

    const clearPreview = () => {
        if (previewRef.current) {
            URL.revokeObjectURL(previewRef.current);
            previewRef.current = null;
        }
        setPreview(null);
    };

    const handleFile = async (event: ChangeEvent<HTMLInputElement>) => {
        const file = event.target.files?.[0];
        // 清空选择，允许重拍同一张照片或再次选择同一文件
        event.target.value = "";
        if (!file) return;
        clearPreview();
        const url = URL.createObjectURL(file);
        previewRef.current = url;
        setPreview(url);
        setPreparing(true);
        try {
            const jpeg = await prepareAnswerPhoto(file);
            onSubmit(jpeg);
        } catch {
            clearPreview();
            toast.error(t.practice.photoAnswerFailed);
        } finally {
            setPreparing(false);
        }
    };

    const waiting = busy || preparing;
    return (
        <>
            <input
                ref={inputRef}
                type="file"
                accept="image/*"
                capture="environment"
                className="hidden"
                aria-label={t.practice.photoAnswer}
                onChange={(event) => void handleFile(event)}
            />
            <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => inputRef.current?.click()}
                disabled={disabled || waiting}
                title={t.practice.photoAnswerHint}
            >
                {waiting ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Camera className="mr-1 h-4 w-4" />}
                {waiting ? t.practice.handwritingGrading : t.practice.photoAnswer}
            </Button>
            {preview && (
                <img
                    src={preview}
                    alt={t.practice.photoAnswerPreview}
                    title={t.practice.photoAnswerPreview}
                    className="h-9 w-9 rounded-md border object-cover"
                />
            )}
        </>
    );
}
