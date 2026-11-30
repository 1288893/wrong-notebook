/**
 * 设置页的解锁状态：只保存在内存中，绑定当前账号并带过期时间。
 *
 * 不使用 sessionStorage / localStorage：
 * - 登录页依赖 sessionStorage 的标记，设置这边不再掺和，避免互相影响；
 * - 刷新页面、退出再登录、关闭标签页都会重新要求验证，不会被同标签页的会话标记绕过。
 */

/** 解锁有效期：15 分钟 */
export const SETTINGS_UNLOCK_TTL_MS = 15 * 60 * 1000;

interface UnlockRecord {
    userId: string;
    expiresAt: number;
}

let unlocked: UnlockRecord | null = null;

/** 当前账号是否仍处于解锁有效期内；账号不一致或已过期都会清除记录 */
export function isSettingsUnlocked(userId: string): boolean {
    if (!unlocked || !userId || unlocked.userId !== userId) return false;
    if (unlocked.expiresAt <= Date.now()) {
        unlocked = null;
        return false;
    }
    return true;
}

/** 验证通过后记录解锁状态与过期时间 */
export function markSettingsUnlocked(userId: string): void {
    if (!userId) return;
    unlocked = { userId, expiresAt: Date.now() + SETTINGS_UNLOCK_TTL_MS };
}

/** 退出登录等场景下主动清空 */
export function clearSettingsUnlock(): void {
    unlocked = null;
}
