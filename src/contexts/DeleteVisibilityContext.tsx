"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { useSession } from "next-auth/react";
import { apiClient } from "@/lib/api-client";
import { getErrorMessage } from "@/lib/error-message";
import { frontendLogger } from "@/lib/frontend-logger";
import type { UserProfile } from "@/types/api";

interface DeleteVisibilityValue {
    /** 是否显示删除入口；加载完成前保持 true，避免按钮先隐藏后出现 */
    showDeleteButtons: boolean;
    loaded: boolean;
    setShowDeleteButtons: (value: boolean) => Promise<void>;
}

const DeleteVisibilityContext = createContext<DeleteVisibilityValue>({
    showDeleteButtons: true,
    loaded: false,
    setShowDeleteButtons: async () => undefined,
});

/** 按账号同步「显示删除按钮」偏好：家长可关闭，避免孩子误删或故意删除。 */
export function DeleteVisibilityProvider({ children }: { children: ReactNode }) {
    const { data: session, status } = useSession();
    const authenticated = status === "authenticated";
    const accountEmail = session?.user?.email;
    const [showDeleteButtons, setState] = useState(true);
    const [loaded, setLoaded] = useState(false);

    useEffect(() => {
        if (!authenticated || !accountEmail) {
            // eslint-disable-next-line react-hooks/set-state-in-effect -- 登录状态变化后更新偏好加载状态
            setLoaded(status !== "loading");
            return;
        }

        let cancelled = false;
        apiClient.get<UserProfile>("/api/user")
            .then((user) => {
                if (!cancelled) setState(user.showDeleteButtons !== false);
            })
            .catch((error: unknown) => {
                frontendLogger.warn("[DeleteVisibility]", "Failed to load delete button preference", { error: getErrorMessage(error) });
            })
            .finally(() => {
                if (!cancelled) setLoaded(true);
            });

        return () => {
            cancelled = true;
        };
    }, [accountEmail, authenticated, status]);

    const setShowDeleteButtons = useCallback(async (value: boolean) => {
        const previous = showDeleteButtons;
        setState(value);
        try {
            await apiClient.patch("/api/user", { showDeleteButtons: value });
        } catch (error) {
            setState(previous);
            throw error;
        }
    }, [showDeleteButtons]);

    const value = useMemo(
        () => ({ showDeleteButtons, loaded, setShowDeleteButtons }),
        [showDeleteButtons, loaded, setShowDeleteButtons],
    );
    return <DeleteVisibilityContext.Provider value={value}>{children}</DeleteVisibilityContext.Provider>;
}

export function useDeleteVisibility(): DeleteVisibilityValue {
    return useContext(DeleteVisibilityContext);
}
