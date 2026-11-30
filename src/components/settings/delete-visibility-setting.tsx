"use client";

import { useState } from "react";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useLanguage } from "@/contexts/LanguageContext";
import { useDeleteVisibility } from "@/contexts/DeleteVisibilityContext";
import { toast } from "@/lib/feedback";

/** 「显示删除按钮」开关（默认开启）：关闭后练习、复习、试卷等页面的删除入口隐藏，防止误删 */
export function DeleteVisibilitySetting() {
    const { t } = useLanguage();
    const { showDeleteButtons, loaded, setShowDeleteButtons } = useDeleteVisibility();
    const [saving, setSaving] = useState(false);
    const id = "preference-showDeleteButtons";

    const handleChange = async (value: boolean) => {
        setSaving(true);
        try {
            await setShowDeleteButtons(value);
            toast.success(t.importFlow.preferenceSaved);
        } catch {
            toast.error(t.importFlow.preferenceSaveFailed);
        } finally {
            setSaving(false);
        }
    };

    return (
        <div className="space-y-2 pt-4 border-t">
            <div className="flex items-center justify-between gap-4">
                <Label htmlFor={id}>{t.importFlow.showDeleteButtons}</Label>
                <Switch id={id} checked={showDeleteButtons} onCheckedChange={handleChange} disabled={!loaded || saving} />
            </div>
            <p className="text-xs text-muted-foreground">{t.importFlow.showDeleteButtonsDesc}</p>
        </div>
    );
}
