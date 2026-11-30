/**
 * 设置页的解锁状态：绑定当前账号、带过期时间。
 *
 * 只存在 sessionStorage：关闭标签页即失效；同时限制有效期，避免「验证一次后一直免验证」。
 */

const STORAGE_KEY = "wrong-notebook-settings-unlock";

/** 解锁有效期：15 分钟 */
export const SETTINGS_UNLOCK_TTL_MS = 15 * 60 * 1000;

interface UnlockRecord {
    userId: string;
    expiresAt: number;
}

function readRecord(): UnlockRecord | null {
    try {
        const raw = sessionStorage.getItem(STORAGE_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw) as Partial<UnlockRecord>;
        if (typeof parsed.userId !== "string" || typeof parsed.expiresAt !== "number") return null;
        return { userId: parsed.userId, expiresAt: parsed.expiresAt };
    } catch {
        return null;
    }
}

/** 当前账号是否仍处于解锁有效期内；账号不一致或已过期都会清掉记录 */
export function isSettingsUnlocked(userId: string): boolean {
    const record = readRecord();
    if (!record || !userId || record.userId !== userId) return false;
    if (record.expiresAt <= Date.now()) {
        clearSettingsUnlock();
        return false;
    }
    return true;
}

/** 验证通过后记录解锁状态与过期时间 */
export function markSettingsUnlocked(userId: string): void {
    if (!userId) return;
    try {
        sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ userId, expiresAt: Date.now() + SETTINGS_UNLOCK_TTL_MS } satisfies UnlockRecord));
    } catch {
        // 存储不可用时只放行当前这次
    }
}

/** 退出登录等场景下主动清空，换账号或重新登录都需要重新验证 */
export function clearSettingsUnlock(): void {
    try {
        sessionStorage.removeItem(STORAGE_KEY);
    } catch {
        // 存储不可用，忽略
    }
}
