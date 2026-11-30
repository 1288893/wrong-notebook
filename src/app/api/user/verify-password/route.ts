import { NextResponse } from "next/server";
import { z } from "zod";
import { compare } from "bcryptjs";
import { withUser } from "@/lib/api-handler";
import type { AuthenticatedContext } from "@/lib/api-handler";
import { badRequest, internalError } from "@/lib/api-errors";
import { createLogger } from "@/lib/logger";

const logger = createLogger('api:user:verify-password');

const verifySchema = z.object({
    password: z.string().min(1).max(200),
});

/**
 * POST /api/user/verify-password
 * 校验当前账号密码，用于「打开设置前先验证」这类二次确认。
 * 只返回成功与否，不签发任何凭据；前端仅凭本次会话的标记放行界面。
 */
export const POST = withUser(async (req: Request, { user }: AuthenticatedContext) => {
    try {
        const parsed = verifySchema.safeParse(await req.json().catch(() => null));
        if (!parsed.success) {
            return badRequest("INVALID_PASSWORD");
        }
        const matched = await compare(parsed.data.password, user.password);
        if (!matched) {
            return badRequest("INVALID_PASSWORD");
        }
        return NextResponse.json({ success: true });
    } catch (error) {
        logger.error({ error }, 'Failed to verify password');
        return internalError("Failed to verify password");
    }
});
