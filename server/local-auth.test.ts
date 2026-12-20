import { createServer, type Server } from "node:http";
import express from "express";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Request } from "express";
import {
  opsAudit,
  opsLocalCredentials,
  opsLocalSessions,
  opsRecords,
  users,
  type User,
} from "../drizzle/schema";
import { getDb, getUserByOpenId, upsertUser } from "./db";
import { sdk } from "./_core/sdk";
import { appRouter } from "./routers";
import {
  LOCAL_SESSION_COOKIE,
  LOCAL_SESSION_MS,
  REMEMBER_SESSION_MS,
  sessionLength,
  LOCKOUT_MS,
  allowsForcedPasswordChangeRequest,
  authenticateLocalSession,
  changeLocalEmployeePassword,
  createLocalAuthRateLimiter,
  createLocalEmployeeAccount,
  generateTemporaryPassword,
  hashLocalPassword,
  hashSessionToken,
  isEligibleLocalUser,
  localSessionCookieOptions,
  loginLocalEmployee,
  nextFailedPasswordAttempt,
  normalizeLocalEmail,
  readLocalSessionCookie,
  registerLocalAuthRoutes,
  requestPublicOrigin,
  resetLocalEmployeePassword,
  revokeLocalRequestSession,
  safeAuthUser,
  validPasswordLength,
  validateLocalWriteOrigin,
  verifyLocalPassword,
} from "./local-auth";
import type { TrpcContext } from "./_core/context";

// All DB access is intercepted. These tests never connect to the managed DB.
vi.mock("./db", () => ({
  getDb: vi.fn(),
  getUserByOpenId: vi.fn(),
  upsertUser: vi.fn(),
}));
const PASSWORD = "Test-only-password-123";
function user(extra: Partial<User> = {}): User {
  return {
    id: 2,
    openId: "local:test-user",
    name: "موظف اختبار",
    email: "employee@example.invalid",
    loginMethod: "local-password",
    role: "user",
    active: true,
    employeeId: "employee-2",
    createdAt: new Date(),
    updatedAt: new Date(),
    lastSignedIn: new Date(),
    ...extra,
  };
}
const admin = user({
  id: 1,
  openId: "manus:test-admin",
  loginMethod: "manus",
  role: "admin",
  employeeId: null,
});
function employee(extra: Record<string, any> = {}) {
  return {
    id: "employee-2",
    kind: "employee",
    name: "اختبار",
    data: { active: true },
    archivedAt: null,
    ...extra,
  };
}
function req(extra: Record<string, any> = {}): Request {
  return {
    method: "POST",
    originalUrl: "/api/local-auth/login",
    url: "/api/local-auth/login",
    path: "/api/local-auth/login",
    headers: { host: "localhost:3000" },
    socket: { remoteAddress: "127.0.0.1" },
    ...extra,
  } as unknown as Request;
}
const TOKEN = "A".repeat(43);
function localReq(extra: Record<string, any> = {}): Request {
  return req({
    headers: {
      host: "localhost:3000",
      cookie: `${LOCAL_SESSION_COOKIE}=${TOKEN}`,
    },
    ...extra,
  });
}
function credential(
  hash: { passwordHash: string; salt: string },
  extra: Record<string, any> = {}
) {
  return {
    userId: 2,
    normalizedEmail: "employee@example.invalid",
    ...hash,
    mustChangePassword: true,
    failedAttempts: 0,
    lockedUntil: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...extra,
  };
}
function session(extra: Record<string, any> = {}) {
  return {
    userId: 2,
    tokenHash: hashSessionToken(TOKEN),
    expiresAt: new Date(Date.now() + LOCAL_SESSION_MS),
    createdAt: new Date(),
    ...extra,
  };
}

/** Small SQL-aware in-memory mock: mutates only arrays and records write spies. */
function memoryDb(
  seed: {
    userRows?: any[];
    credentials?: any[];
    employees?: any[];
    sessions?: any[];
  } = {}
) {
  const rows = new Map<any, any[]>([
    [users, seed.userRows ?? [admin, user()]],
    [opsLocalCredentials, seed.credentials ?? []],
    [opsRecords, seed.employees ?? [employee()]],
    [opsLocalSessions, seed.sessions ?? []],
    [opsAudit, []],
  ]);
  const writes = vi.fn();
  const locks = vi.fn();
  const dialect = new MySqlDialect();
  function matches(row: any, condition: any) {
    if (!condition) return true;
    const query = dialect.sqlToQuery(condition);
    if (query.sql.includes("LOWER(TRIM("))
      return (
        row.employeeId === query.params[0] ||
        normalizeLocalEmail(row.email) === query.params[1]
      );
    const columns = [...query.sql.matchAll(/`\w+`\.`(\w+)` = \?/g)].map(
      match => match[1]
    );
    if (!columns.length)
      throw new Error(`Unsupported mock condition: ${query.sql}`);
    return columns.every(
      (column, index) => row[column] === query.params[index]
    );
  }
  function builder(table: any, joined = false) {
    let condition: any;
    let limit = Infinity;
    let joins = joined;
    const run = () => {
      const filtered = (rows.get(table) ?? [])
        .filter(row => matches(row, condition))
        .slice(0, limit);
      if (!joins) return filtered;
      return filtered.flatMap(s => {
        const c = rows
          .get(opsLocalCredentials)!
          .find(c => c.userId === s.userId);
        const u = rows.get(users)!.find(u => u.id === s.userId);
        const e = rows.get(opsRecords)!.find(e => e.id === u?.employeeId);
        return c && u && e
          ? [{ session: s, credential: c, user: u, employee: e }]
          : [];
      });
    };
    const query: any = {
      where(value: any) {
        condition = value;
        return query;
      },
      limit(value: number) {
        limit = value;
        return query;
      },
      innerJoin() {
        joins = true;
        return query;
      },
      for(mode: string) {
        locks(table, mode);
        return query;
      },
      then(resolve: any, reject: any) {
        return Promise.resolve(run()).then(resolve, reject);
      },
    };
    return query;
  }
  const db: any = {
    select: () => ({ from: (table: any) => builder(table) }),
    insert: (table: any) => ({
      values: (values: any) => {
        writes("insert", table, values);
        const inserted =
          table === users
            ? user({
                id: Math.max(0, ...rows.get(users)!.map(u => u.id)) + 1,
                ...values,
              })
            : {
                ...values,
                createdAt: values.createdAt ?? new Date(),
                updatedAt: values.updatedAt ?? new Date(),
              };
        rows.get(table)!.push(inserted);
        return {
          $returningId: async () => [{ id: inserted.id }],
          then: (resolve: any) => Promise.resolve(undefined).then(resolve),
        };
      },
    }),
    update: (table: any) => ({
      set: (values: any) => ({
        where: async (condition: any) => {
          writes("update", table, values);
          for (const row of rows.get(table) ?? [])
            if (matches(row, condition)) Object.assign(row, values);
        },
      }),
    }),
    delete: (table: any) => ({
      where: async (condition: any) => {
        writes("delete", table);
        rows.set(
          table,
          rows.get(table)!.filter(row => !matches(row, condition))
        );
      },
    }),
    transaction: async (callback: any) => callback(db),
  };
  vi.mocked(getDb).mockResolvedValue(db);
  return { db, rows, writes, locks };
}
beforeEach(() => {
  vi.resetAllMocks();
});

describe("local password primitives", () => {
  it("hashes with independent random salts and verifies only the correct password", async () => {
    const first = await hashLocalPassword(PASSWORD);
    const second = await hashLocalPassword(PASSWORD);
    expect(first.salt).toHaveLength(64);
    expect(first.passwordHash).toHaveLength(128);
    expect(first).not.toEqual(second);
    expect(await verifyLocalPassword(PASSWORD, first)).toBe(true);
    expect(await verifyLocalPassword("Wrong-password-123", first)).toBe(false);
    expect(
      await verifyLocalPassword(PASSWORD, { ...first, salt: "invalid" })
    ).toBe(false);
    expect(first.passwordHash).not.toContain(PASSWORD);
  });
  it("enforces inclusive 12–128 character boundaries without truncating", async () => {
    expect(validPasswordLength("a".repeat(12))).toBe(true);
    expect(validPasswordLength("a".repeat(128))).toBe(true);
    expect(validPasswordLength("a".repeat(11))).toBe(false);
    expect(validPasswordLength("a".repeat(129))).toBe(false);
    expect(validPasswordLength(null)).toBe(false);
    await expect(hashLocalPassword("short")).rejects.toThrow();
    await expect(hashLocalPassword("a".repeat(129))).rejects.toThrow();
    const hash = await hashLocalPassword("a".repeat(128));
    expect(await verifyLocalPassword("a".repeat(129), hash)).toBe(false);
  });
  it("generates strong temporary passwords and normalizes email only", () => {
    const password = generateTemporaryPassword();
    expect(password.length).toBeGreaterThanOrEqual(24);
    expect(validPasswordLength(password)).toBe(true);
    expect(generateTemporaryPassword()).not.toBe(password);
    expect(normalizeLocalEmail(" Employee@Example.invalid ")).toBe(
      "employee@example.invalid"
    );
    expect(normalizeLocalEmail("broken")).toBeNull();
    expect(normalizeLocalEmail("e\n@example.invalid")).toBeNull();
  });
});

describe("local cookie and CSRF policy", () => {
  it("uses a separate HttpOnly eight-hour SameSite=None Secure public cookie", () => {
    const request = req({
      headers: {
        host: "127.0.0.1:3000",
        "x-forwarded-host": "example.manus.space",
        "x-forwarded-proto": "https",
      },
    });
    expect(requestPublicOrigin(request)).toBe("https://example.manus.space");
    expect(localSessionCookieOptions(request)).toEqual({
      httpOnly: true,
      path: "/",
      sameSite: "none",
      secure: true,
      maxAge: LOCAL_SESSION_MS,
    });
    expect(localSessionCookieOptions(req())).toMatchObject({
      secure: false,
      sameSite: "lax",
      httpOnly: true,
      maxAge: LOCAL_SESSION_MS,
    });
    expect(
      readLocalSessionCookie(
        req({
          headers: {
            cookie: `${LOCAL_SESSION_COOKIE}=; webdev_app_session=owner`,
          },
        })
      )
    ).toEqual({ present: true, token: "" });
    expect(readLocalSessionCookie(req()).present).toBe(false);
  });
  it("accepts same public Origin and no-Origin CLI but rejects cross-origin, null and spoofed forwarded hosts", () => {
    const headers = {
      host: "127.0.0.1:3000",
      "x-forwarded-host": "example.manus.space",
      "x-forwarded-proto": "https",
      origin: "https://example.manus.space",
    };
    expect(() => validateLocalWriteOrigin(req({ headers }))).not.toThrow();
    expect(() => validateLocalWriteOrigin(req())).not.toThrow();
    expect(() =>
      validateLocalWriteOrigin(
        req({ headers: { ...headers, origin: "https://attacker.invalid" } })
      )
    ).toThrow();
    expect(() =>
      validateLocalWriteOrigin(req({ headers: { ...headers, origin: "null" } }))
    ).toThrow();
    expect(() =>
      validateLocalWriteOrigin(
        req({ headers, socket: { remoteAddress: "203.0.113.22" } })
      )
    ).toThrow();
    expect(
      requestPublicOrigin(
        req({
          headers: {
            host: "localhost:3000",
            "x-forwarded-host": "attacker.invalid",
            "x-forwarded-proto": "https",
          },
        })
      )
    ).toBe("http://localhost:3000");
    expect(
      requestPublicOrigin(
        req({
          headers: {
            host: "localhost:3000",
            "x-forwarded-host": "example.manus.space, attacker.invalid",
          },
        })
      )
    ).toBe("http://localhost:3000");
  });
  it("allows a plain-http session cookie only on private office-network addresses", () => {
    const lan = { host: "192.168.100.52:3000", origin: "http://192.168.100.52:3000" };
    expect(localSessionCookieOptions(req({ headers: lan }))).toMatchObject({ secure: false, sameSite: "lax" });
    expect(() =>
      validateLocalWriteOrigin(req({ headers: lan, socket: { remoteAddress: "192.168.100.60" } }))
    ).not.toThrow();
    for (const host of ["203.0.113.5:3000", "example.org:3000", "192.168.1.5.evil.example:3000"])
      expect(localSessionCookieOptions(req({ headers: { host } }))).toMatchObject({ secure: true });
  });
  it("trusts a hosting proxy's https only for hosts listed in OPS_PUBLIC_HOSTS", () => {
    const prev = { hosts: process.env.OPS_PUBLIC_HOSTS, render: process.env.RENDER };
    try {
      process.env.OPS_PUBLIC_HOSTS = "yaamur-ops.onrender.com, ops.yaamur.org.sa";
      process.env.RENDER = "true";
      const h = { host: "yaamur-ops.onrender.com", "x-forwarded-proto": "https", origin: "https://yaamur-ops.onrender.com" };
      const proxy = { remoteAddress: "34.1.2.3" };
      expect(requestPublicOrigin(req({ headers: h, socket: proxy }))).toBe("https://yaamur-ops.onrender.com");
      expect(() => validateLocalWriteOrigin(req({ headers: h, socket: proxy }))).not.toThrow();
      // An unlisted host, or a rewritten forwarded host, stays plain http.
      expect(requestPublicOrigin(req({ headers: { ...h, host: "evil.example" }, socket: proxy }))).toBe("http://evil.example");
      expect(
        requestPublicOrigin(req({ headers: { ...h, "x-forwarded-host": "evil.example" }, socket: proxy }))
      ).toBe("http://yaamur-ops.onrender.com");
      // Without RENDER, a public peer is not trusted.
      delete process.env.RENDER;
      expect(requestPublicOrigin(req({ headers: h, socket: proxy }))).toBe("http://yaamur-ops.onrender.com");
    } finally {
      if (prev.hosts === undefined) delete process.env.OPS_PUBLIC_HOSTS; else process.env.OPS_PUBLIC_HOSTS = prev.hosts;
      if (prev.render === undefined) delete process.env.RENDER; else process.env.RENDER = prev.render;
    }
  });
  it("trusts https from a same-machine tunnel only for a public Host, never from the network", () => {
    const tunnel = {
      host: "words-example.trycloudflare.com",
      "x-forwarded-proto": "https",
      origin: "https://words-example.trycloudflare.com",
    };
    expect(requestPublicOrigin(req({ headers: tunnel }))).toBe(
      "https://words-example.trycloudflare.com"
    );
    expect(() => validateLocalWriteOrigin(req({ headers: tunnel }))).not.toThrow();
    expect(localSessionCookieOptions(req({ headers: tunnel }))).toMatchObject({ secure: true });
    // Not from another machine, not for localhost, not with a rewritten forwarded host.
    expect(
      requestPublicOrigin(req({ headers: tunnel, socket: { remoteAddress: "192.168.1.9" } }))
    ).toBe("http://words-example.trycloudflare.com");
    expect(
      requestPublicOrigin(req({ headers: { host: "localhost:3000", "x-forwarded-proto": "https" } }))
    ).toBe("http://localhost:3000");
    expect(
      requestPublicOrigin(
        req({ headers: { ...tunnel, "x-forwarded-host": "attacker.invalid" } })
      )
    ).toBe("http://words-example.trycloudflare.com");
  });
  it("allows only exact first-login auth procedures, never mixed or disguised operations", () => {
    expect(
      allowsForcedPasswordChangeRequest(
        req({ method: "GET", originalUrl: "/api/trpc/auth.me" })
      )
    ).toBe(true);
    expect(
      allowsForcedPasswordChangeRequest(
        req({ originalUrl: "/api/trpc/auth.logout" })
      )
    ).toBe(true);
    expect(
      allowsForcedPasswordChangeRequest(
        req({ method: "GET", originalUrl: "/api/trpc/auth.me?batch=1" })
      )
    ).toBe(true);
    expect(
      allowsForcedPasswordChangeRequest(
        req({ originalUrl: "/api/trpc/auth.logout?batch=1" })
      )
    ).toBe(true);
    for (const url of [
      "/api/trpc/auth.me,ops.snapshot?batch=1",
      "/api/trpc/auth.me%2Cops.snapshot?batch=1",
      "/api/trpc/auth.me/ops.snapshot",
      "/api/trpc/ops.snapshot",
      "/api/trpc/auth.me,auth.logout?batch=1",
      "/api/local-auth/accounts",
    ]) {
      expect(
        allowsForcedPasswordChangeRequest(
          req({ method: "GET", originalUrl: url })
        )
      ).toBe(false);
    }
    expect(
      allowsForcedPasswordChangeRequest(
        req({ originalUrl: "/api/trpc/auth.me" })
      )
    ).toBe(false);
  });
  it("produces an explicit safe DTO with no credential, token, cron or arbitrary fields", () => {
    const dto = safeAuthUser({
      ...user(),
      passwordChangeRequired: true,
      passwordHash: "secret",
      salt: "secret",
      token: "secret",
      credential: {},
      isCron: true,
    } as any);
    expect(dto).toMatchObject({
      id: 2,
      active: true,
      employeeId: "employee-2",
      passwordChangeRequired: true,
    });
    expect(Object.keys(dto!)).toEqual([
      "id",
      "openId",
      "name",
      "email",
      "loginMethod",
      "role",
      "active",
      "employeeId",
      "createdAt",
      "updatedAt",
      "lastSignedIn",
      "passwordChangeRequired",
    ]);
    expect(safeAuthUser(admin)?.passwordChangeRequired).toBe(false);
    expect(safeAuthUser(null)).toBeNull();
  });
  it("bounds IP limiter memory and resets only after its window", () => {
    const allow = createLocalAuthRateLimiter(2, 2, 1000);
    expect(allow("first", 0)).toBe(true);
    expect(allow("first", 1)).toBe(true);
    expect(allow("first", 2)).toBe(false);
    expect(allow("second", 2)).toBe(true);
    expect(allow("third", 2)).toBe(false);
    expect(allow("first", 1000)).toBe(true);
    expect(allow("third", 1001)).toBe(false);
    expect(allow("third", 1002)).toBe(true);
  });
});

describe("DB-backed employee identity and locking", () => {
  it("requires actual active employee linkage and rejects admin/local identity changes", () => {
    expect(isEligibleLocalUser(user(), employee() as any)).toBe(true);
    for (const changed of [
      user({ active: false }),
      user({ role: "admin" }),
      user({ employeeId: null }),
      user({ loginMethod: "manus" }),
      user({ openId: "manus:test" }),
    ])
      expect(isEligibleLocalUser(changed, employee() as any)).toBe(false);
    for (const profile of [
      employee({ archivedAt: new Date() }),
      employee({ data: { active: false } }),
      employee({ kind: "mosque" }),
      employee({ id: "other" }),
    ])
      expect(isEligibleLocalUser(user(), profile as any)).toBe(false);
  });
  it("checks session expiry, revocation, credential presence and eligibility on every request", async () => {
    const hash = await hashLocalPassword(PASSWORD);
    const store = memoryDb({
      credentials: [credential(hash)],
      sessions: [session()],
    });
    expect(await authenticateLocalSession(localReq())).toMatchObject({
      id: 2,
      passwordChangeRequired: true,
    });
    store.rows.get(users)!.find(u => u.id === 2).active = false;
    await expect(authenticateLocalSession(localReq())).rejects.toThrow();
    store.rows.get(users)!.find(u => u.id === 2).active = true;
    store.rows.get(opsLocalCredentials)![0].mustChangePassword = false;
    expect(
      (await authenticateLocalSession(localReq())).passwordChangeRequired
    ).toBe(false);
    store.rows.get(opsLocalSessions)![0].expiresAt = new Date(0);
    await expect(authenticateLocalSession(localReq())).rejects.toThrow();
    store.rows.get(opsLocalSessions)![0].expiresAt = new Date(
      Date.now() + LOCAL_SESSION_MS
    );
    store.rows.set(opsLocalCredentials, []);
    await expect(authenticateLocalSession(localReq())).rejects.toThrow();
    await revokeLocalRequestSession(localReq());
    expect(store.rows.get(opsLocalSessions)).toEqual([]);
    await expect(authenticateLocalSession(localReq())).rejects.toThrow();
  });
  it("records five failures under a credential row lock, locks for 15 minutes, then permits recovery", async () => {
    const hash = await hashLocalPassword(PASSWORD);
    const c = credential(hash);
    const store = memoryDb({ credentials: [c] });
    for (let attempt = 1; attempt <= 5; attempt++) {
      expect(
        await loginLocalEmployee(
          c.normalizedEmail,
          attempt === 1 ? "short" : "Wrong-password-123",
          req()
        )
      ).toBeNull();
      expect(c.failedAttempts).toBe(attempt);
    }
    expect(c.lockedUntil.getTime()).toBeGreaterThan(
      Date.now() + LOCKOUT_MS - 1000
    );
    expect(
      await loginLocalEmployee(c.normalizedEmail, PASSWORD, req())
    ).toBeNull();
    expect(store.rows.get(opsLocalSessions)).toEqual([]);
    c.lockedUntil = new Date(Date.now() - 1);
    const loggedIn = await loginLocalEmployee(
      " EMPLOYEE@EXAMPLE.INVALID ",
      PASSWORD,
      req()
    );
    expect(loggedIn?.passwordChangeRequired).toBe(true);
    expect(c.failedAttempts).toBe(0);
    expect(c.lockedUntil).toBeNull();
    expect(store.locks).toHaveBeenCalledWith(opsLocalCredentials, "update");
    const storedSession = store.rows.get(opsLocalSessions)![0];
    expect(storedSession.tokenHash).toBe(hashSessionToken(loggedIn!.token));
    expect(storedSession.tokenHash).not.toBe(loggedIn!.token);
    expect(storedSession.expiresAt.getTime() - Date.now()).toBeGreaterThan(
      LOCAL_SESSION_MS - 1000
    );
  });
  it("resets expired lock counters and denies unknown users without writes", async () => {
    expect(
      nextFailedPasswordAttempt(
        { failedAttempts: 5, lockedUntil: new Date(0) },
        1000
      )
    ).toEqual({ failedAttempts: 1, lockedUntil: null });
    expect(
      nextFailedPasswordAttempt({ failedAttempts: 4, lockedUntil: null }, 1000)
    ).toEqual({ failedAttempts: 5, lockedUntil: new Date(1000 + LOCKOUT_MS) });
    const store = memoryDb();
    expect(
      await loginLocalEmployee("unknown@example.invalid", PASSWORD, req())
    ).toBeNull();
    expect(
      await loginLocalEmployee("invalid-email", "short", req())
    ).toBeNull();
    expect(store.writes).not.toHaveBeenCalled();
  });
  it("rotates password and every session atomically; refuses old password and session replay", async () => {
    const hash = await hashLocalPassword(PASSWORD);
    const store = memoryDb({
      credentials: [credential(hash)],
      sessions: [
        session(),
        session({ tokenHash: hashSessionToken("B".repeat(43)) }),
      ],
    });
    const changed = await changeLocalEmployeePassword(
      localReq(),
      PASSWORD,
      "New-test-password-123"
    );
    expect(changed.token).not.toBe(TOKEN);
    expect(store.rows.get(opsLocalSessions)).toHaveLength(1);
    const c = store.rows.get(opsLocalCredentials)![0];
    expect(c.mustChangePassword).toBe(false);
    expect(await verifyLocalPassword(PASSWORD, c)).toBe(false);
    expect(await verifyLocalPassword("New-test-password-123", c)).toBe(true);
    await expect(authenticateLocalSession(localReq())).rejects.toThrow();
    const fresh = localReq({
      headers: { cookie: `${LOCAL_SESSION_COOKIE}=${changed.token}` },
    });
    expect((await authenticateLocalSession(fresh)).passwordChangeRequired).toBe(
      false
    );
    await expect(
      changeLocalEmployeePassword(
        fresh,
        "Wrong-password-123",
        "Another-test-password-123"
      )
    ).rejects.toThrow();
    expect(c.failedAttempts).toBe(1);
    expect(store.rows.get(opsLocalSessions)).toHaveLength(1);
  });
});

describe("actual-admin account provisioning and recovery", () => {
  it("creates a legitimate local employee user with safe audit and recovery-required credential", async () => {
    const store = memoryDb({ userRows: [admin] });
    const result = await createLocalEmployeeAccount(admin, {
      employeeId: "employee-2",
      name: " موظف جديد ",
      email: " New@Example.invalid ",
    });
    expect(result.user).toMatchObject({
      role: "user",
      active: true,
      employeeId: "employee-2",
      name: "موظف جديد",
      email: "new@example.invalid",
    });
    const created = store.rows.get(users)!.find(u => u.id === result.user.id);
    expect(created.openId).toMatch(/^local:[a-f0-9-]{36}$/);
    expect(created.loginMethod).toBe("local-password");
    const c = store.rows.get(opsLocalCredentials)![0];
    expect(c.mustChangePassword).toBe(true);
    expect(await verifyLocalPassword(result.temporaryPassword, c)).toBe(true);
    expect(store.rows.get(opsLocalSessions)).toEqual([]);
    const audit = store.rows.get(opsAudit)![0];
    expect(audit).toMatchObject({
      actorId: admin.id,
      recordId: "employee-2",
      action: "local-account-created",
    });
    expect(JSON.stringify(audit)).not.toContain(result.temporaryPassword);
    expect(JSON.stringify(audit)).not.toContain(c.passwordHash);
    expect(Object.keys(result.user)).toEqual([
      "id",
      "name",
      "email",
      "role",
      "active",
      "employeeId",
    ]);
    expect(store.locks).toHaveBeenCalledWith(users, "update");
  });
  it("re-reads the actual actor and rejects forged, inactive, local or non-admin actors before writes", async () => {
    for (const actual of [
      user(),
      { ...admin, active: false },
      { ...admin, loginMethod: "local-password", openId: "local:role-edited" },
    ]) {
      const store = memoryDb({ userRows: [actual] });
      await expect(
        createLocalEmployeeAccount(
          { ...actual, role: "admin" },
          {
            employeeId: "employee-2",
            name: "اختبار",
            email: "new@example.invalid",
          }
        )
      ).rejects.toThrow();
      expect(store.writes).not.toHaveBeenCalled();
    }
    const store = memoryDb({ userRows: [admin] });
    await expect(
      createLocalEmployeeAccount(
        { ...admin, openId: "forged" },
        {
          employeeId: "employee-2",
          name: "اختبار",
          email: "new@example.invalid",
        }
      )
    ).rejects.toThrow();
    expect(store.writes).not.toHaveBeenCalled();
  });
  it("rejects duplicate email/employee and inactive or archived employee profiles", async () => {
    let store = memoryDb();
    await expect(
      createLocalEmployeeAccount(admin, {
        employeeId: "employee-2",
        name: "اختبار",
        email: "new@example.invalid",
      })
    ).rejects.toThrow();
    expect(store.writes).not.toHaveBeenCalled();
    store = memoryDb({
      userRows: [admin, user({ employeeId: "employee-other" })],
    });
    await expect(
      createLocalEmployeeAccount(admin, {
        employeeId: "employee-2",
        name: "اختبار",
        email: "EMPLOYEE@EXAMPLE.INVALID",
      })
    ).rejects.toThrow();
    expect(store.writes).not.toHaveBeenCalled();
    for (const profile of [
      employee({ archivedAt: new Date() }),
      employee({ data: { active: false } }),
    ]) {
      store = memoryDb({ userRows: [admin], employees: [profile] });
      await expect(
        createLocalEmployeeAccount(admin, {
          employeeId: "employee-2",
          name: "اختبار",
          email: "new@example.invalid",
        })
      ).rejects.toThrow();
      expect(store.writes).not.toHaveBeenCalled();
    }
  });
  it("admin reset revokes all sessions, clears lockout and requires a fresh password change", async () => {
    const hash = await hashLocalPassword(PASSWORD);
    const store = memoryDb({
      credentials: [
        credential(hash, {
          failedAttempts: 5,
          lockedUntil: new Date(Date.now() + LOCKOUT_MS),
          mustChangePassword: false,
        }),
      ],
      sessions: [session()],
    });
    const result = await resetLocalEmployeePassword(admin, { userId: 2 });
    const c = store.rows.get(opsLocalCredentials)![0];
    expect(c).toMatchObject({
      mustChangePassword: true,
      failedAttempts: 0,
      lockedUntil: null,
    });
    expect(store.rows.get(opsLocalSessions)).toEqual([]);
    expect(await verifyLocalPassword(PASSWORD, c)).toBe(false);
    expect(await verifyLocalPassword(result.temporaryPassword, c)).toBe(true);
    expect(store.rows.get(opsAudit)![0].action).toBe("local-password-reset");
    await expect(authenticateLocalSession(localReq())).rejects.toThrow();
  });
});

describe("SDK priority and existing auth router integration", () => {
  it("consumes employee cookies before any owner Manus bearer and blocks forced ops or mixed batches", async () => {
    const hash = await hashLocalPassword(PASSWORD);
    memoryDb({ credentials: [credential(hash)], sessions: [session()] });
    const verifyManus = vi.spyOn(sdk, "verifySession");
    const request = localReq({
      method: "GET",
      originalUrl: "/api/trpc/auth.me",
      headers: {
        cookie: `${LOCAL_SESSION_COOKIE}=${TOKEN}; webdev_app_session=owner`,
        authorization: "Bearer owner",
      },
    });
    expect(await sdk.authenticateRequest(request)).toMatchObject({
      id: 2,
      role: "user",
      passwordChangeRequired: true,
    });
    expect(verifyManus).not.toHaveBeenCalled();
    await expect(
      sdk.authenticateRequest({
        ...request,
        originalUrl: "/api/trpc/ops.snapshot",
      } as Request)
    ).rejects.toThrow();
    await expect(
      sdk.authenticateRequest({
        ...request,
        originalUrl: "/api/trpc/auth.me,ops.snapshot?batch=1",
      } as Request)
    ).rejects.toThrow();
    await expect(
      sdk.authenticateRequest({
        ...request,
        headers: {
          cookie: `${LOCAL_SESSION_COOKIE}=invalid`,
          authorization: "Bearer owner",
        },
      } as Request)
    ).rejects.toThrow();
    expect(verifyManus).not.toHaveBeenCalled();
    verifyManus.mockRestore();
  });
  it("retains Manus login for non-local admin accounts and rejects role-edited locals through Manus", async () => {
    const verifyManus = vi
      .spyOn(sdk, "verifySession")
      .mockResolvedValue({
        openId: admin.openId,
        appId: "test",
        name: "admin",
      });
    vi.mocked(getUserByOpenId).mockResolvedValue(admin);
    expect(
      await sdk.authenticateRequest(
        req({ headers: { cookie: "webdev_app_session=owner" } })
      )
    ).toEqual(admin);
    expect(upsertUser).toHaveBeenCalled();
    vi.mocked(getUserByOpenId).mockResolvedValue(user({ role: "admin" }));
    await expect(
      sdk.authenticateRequest(
        req({ headers: { cookie: "webdev_app_session=owner" } })
      )
    ).rejects.toThrow();
    verifyManus.mockRestore();
  });
  it("auth.me emits a safe flag and auth.logout revokes the local cookie session plus clears Manus", async () => {
    const store = memoryDb({ sessions: [session()] });
    const clearCookie = vi.fn();
    const ctx = {
      user: {
        ...user(),
        passwordChangeRequired: true,
        passwordHash: "never expose",
      },
      req: localReq(),
      res: { clearCookie },
    } as unknown as TrpcContext;
    const caller = appRouter.createCaller(ctx);
    expect(await caller.auth.me()).toMatchObject({
      id: 2,
      passwordChangeRequired: true,
    });
    expect(await caller.auth.me()).not.toHaveProperty("passwordHash");
    expect(await caller.auth.logout()).toEqual({ success: true });
    expect(store.rows.get(opsLocalSessions)).toEqual([]);
    expect(clearCookie.mock.calls.map(call => call[0])).toEqual([
      "webdev_app_session",
      LOCAL_SESSION_COOKIE,
    ]);
  });
});

async function withHttpApp(
  run: (origin: string) => Promise<void>,
  authenticateFn = vi.fn().mockRejectedValue(new Error("not authenticated"))
) {
  const app = express();
  registerLocalAuthRoutes(app, authenticateFn);
  const server: Server = createServer(app);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("Missing test listener");
  try {
    await run(`http://127.0.0.1:${address.port}`);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      server.close(error => (error ? reject(error) : resolve()))
    );
  }
}
describe("JSON local routes", () => {
  it("returns generic uncached invalid-login errors and denies CSRF/form requests before DB access", async () => {
    const store = memoryDb();
    await withHttpApp(async origin => {
      const unknown = await fetch(`${origin}/api/local-auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: "unknown@example.invalid",
          password: PASSWORD,
        }),
      });
      expect(unknown.status).toBe(401);
      expect(unknown.headers.get("cache-control")).toBe("no-store");
      const invalid = await fetch(`${origin}/api/local-auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "invalid-email", password: "short" }),
      });
      expect(await invalid.json()).toEqual(await unknown.json());
      const crossOrigin = await fetch(`${origin}/api/local-auth/login`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "https://attacker.invalid",
        },
        body: JSON.stringify({
          email: "unknown@example.invalid",
          password: PASSWORD,
        }),
      });
      expect(crossOrigin.status).toBe(403);
      const form = await fetch(`${origin}/api/local-auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: "email=a&password=b",
      });
      expect(form.status).toBe(400);
      expect(store.writes).not.toHaveBeenCalled();
    });
  });
  it("login/change contracts set local cookies without ever returning session tokens or hashes", async () => {
    const hash = await hashLocalPassword(PASSWORD);
    memoryDb({ credentials: [credential(hash)] });
    await withHttpApp(async origin => {
      const response = await fetch(`${origin}/api/local-auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: origin },
        body: JSON.stringify({
          email: "employee@example.invalid",
          password: PASSWORD,
        }),
      });
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        success: true,
        passwordChangeRequired: true,
      });
      expect(response.headers.get("set-cookie")).toContain(
        `${LOCAL_SESSION_COOKIE}=`
      );
      expect(response.headers.get("set-cookie")).toContain("HttpOnly");
      const cookie = response.headers.get("set-cookie")!.split(";")[0];
      const changed = await fetch(`${origin}/api/local-auth/change-password`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: cookie,
          Origin: origin,
        },
        body: JSON.stringify({
          currentPassword: PASSWORD,
          newPassword: "New-test-password-123",
        }),
      });
      expect(changed.status).toBe(200);
      expect(await changed.json()).toEqual({ success: true });
      expect(changed.headers.get("set-cookie")!.split(";")[0]).not.toBe(cookie);
    });
  });
});

describe("remember me", () => {
  it("keeps a session 30 days only when explicitly asked, 8 hours otherwise", () => {
    expect(REMEMBER_SESSION_MS).toBe(30 * 24 * 60 * 60 * 1000);
    expect(sessionLength(true)).toBe(REMEMBER_SESSION_MS);
    for (const value of [false, undefined, null, "true", 1, {}])
      expect(sessionLength(value)).toBe(LOCAL_SESSION_MS);
  });
});