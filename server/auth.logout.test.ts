import { beforeEach, describe, expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { appRouter } from "./routers";
import { COOKIE_NAME } from "../shared/const";
import { opsLocalSessions } from "../drizzle/schema";
import { getDb } from "./db";
import { hashSessionToken, LOCAL_SESSION_COOKIE } from "./local-auth";
import type { TrpcContext } from "./_core/context";

vi.mock("./db", () => ({ getDb: vi.fn() }));
type CookieCall = { name: string; options: Record<string, unknown> };
function createAuthContext(cookie?: string): {
  ctx: TrpcContext;
  clearedCookies: CookieCall[];
} {
  const clearedCookies: CookieCall[] = [];
  const ctx: TrpcContext = {
    user: {
      id: 1,
      openId: "sample-user",
      email: "sample@example.com",
      name: "Sample User",
      loginMethod: "manus",
      role: "user",
      active: true,
      employeeId: "employee-test",
      createdAt: new Date(),
      updatedAt: new Date(),
      lastSignedIn: new Date(),
    },
    req: { headers: cookie ? { cookie } : {} } as TrpcContext["req"],
    res: {
      clearCookie: (name: string, options: Record<string, unknown>) => {
        clearedCookies.push({ name, options });
      },
    } as TrpcContext["res"],
  };
  return { ctx, clearedCookies };
}
beforeEach(() => vi.resetAllMocks());
describe("auth.logout", () => {
  it("clears both session cookies without DB access when no local cookie exists", async () => {
    const { ctx, clearedCookies } = createAuthContext();
    expect(await appRouter.createCaller(ctx).auth.logout()).toEqual({
      success: true,
    });
    expect(getDb).not.toHaveBeenCalled();
    expect(clearedCookies.map(call => call.name)).toEqual([
      COOKIE_NAME,
      LOCAL_SESSION_COOKIE,
    ]);
    expect(clearedCookies[0].options).toMatchObject({
      maxAge: -1,
      secure: true,
      sameSite: "none",
      httpOnly: true,
      path: "/",
    });
    expect(clearedCookies[1].options).toMatchObject({
      secure: true,
      sameSite: "none",
      httpOnly: true,
      path: "/",
    });
  });
  it("revokes the current local token digest before clearing both cookies using mocked DB only", async () => {
    const token = "A".repeat(43);
    const where = vi.fn().mockResolvedValue(undefined);
    const remove = vi.fn(() => ({ where }));
    vi.mocked(getDb).mockResolvedValue({ delete: remove } as any);
    const { ctx, clearedCookies } = createAuthContext(
      `${LOCAL_SESSION_COOKIE}=${token}`
    );
    expect(await appRouter.createCaller(ctx).auth.logout()).toEqual({
      success: true,
    });
    expect(remove).toHaveBeenCalledWith(opsLocalSessions);
    const predicate = new MySqlDialect().sqlToQuery(where.mock.calls[0][0]);
    expect(predicate.params).toEqual([hashSessionToken(token)]);
    expect(predicate.params).not.toContain(token);
    expect(clearedCookies.map(call => call.name)).toEqual([
      COOKIE_NAME,
      LOCAL_SESSION_COOKIE,
    ]);
  });
  it("still clears both cookies if revocation cannot reach the DB", async () => {
    vi.mocked(getDb).mockResolvedValue(null);
    const { ctx, clearedCookies } = createAuthContext(
      `${LOCAL_SESSION_COOKIE}=invalid`
    );
    await expect(appRouter.createCaller(ctx).auth.logout()).rejects.toThrow();
    expect(clearedCookies.map(call => call.name)).toEqual([
      COOKIE_NAME,
      LOCAL_SESSION_COOKIE,
    ]);
  });
});
