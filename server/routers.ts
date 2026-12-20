import { COOKIE_NAME } from "@shared/const";
import { getSessionCookieOptions } from "./_core/cookies";
import { systemRouter } from "./_core/systemRouter";
import { publicProcedure, router } from "./_core/trpc";
import { opsRouter } from "./ops-router";
import { toolsRouter } from "./ops-tools";
import { migrationRouter } from "./ops-migration";
import {
  clearLocalSessionCookie,
  revokeLocalRequestSession,
  safeAuthUser,
  validateLocalWriteOrigin,
} from "./local-auth";

export const appRouter = router({
  system: systemRouter,
  auth: router({
    me: publicProcedure.query(({ ctx }) => safeAuthUser(ctx.user)),
    logout: publicProcedure.mutation(async ({ ctx }) => {
      validateLocalWriteOrigin(ctx.req);
      try {
        await revokeLocalRequestSession(ctx.req);
      } finally {
        const cookieOptions = getSessionCookieOptions(ctx.req);
        ctx.res.clearCookie(COOKIE_NAME, { ...cookieOptions, maxAge: -1 });
        clearLocalSessionCookie(ctx.req, ctx.res);
      }
      return { success: true } as const;
    }),
  }),
  ops: opsRouter,
  tools: toolsRouter,
  migration: migrationRouter,
});
export type AppRouter = typeof appRouter;
