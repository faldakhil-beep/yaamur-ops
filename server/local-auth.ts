import {
  createHash,
  randomBytes,
  randomUUID,
  scrypt,
  timingSafeEqual,
} from "node:crypto";
import { parse as parseCookieHeader } from "cookie";
import { and, eq, sql } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import type { CookieOptions, Express, Request, Response } from "express";
import { json } from "express";
import {
  opsAudit,
  opsLocalCredentials,
  opsLocalSessions,
  opsRecords,
  users,
  type User,
} from "../drizzle/schema";
import type { OpsUser } from "../shared/ops";
import { getSessionCookieOptions } from "./_core/cookies";
import {
  authenticatedActor,
  opsDb,
  requireOpsAdmin,
  type OpsActor,
} from "./ops-service";

export const LOCAL_SESSION_COOKIE = "yaamur_employee_session";
export const LOCAL_SESSION_MS = 8 * 60 * 60 * 1000;
/** «تذكرني» (owner request 2026-12-09): a longer session on that device only, for every account. */
export const REMEMBER_SESSION_MS = 30 * 24 * 60 * 60 * 1000;
export const sessionLength = (remember: unknown) =>
  remember === true ? REMEMBER_SESSION_MS : LOCAL_SESSION_MS;
export const LOCKOUT_MS = 15 * 60 * 1000;
export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 128;
const SCRYPT_OPTIONS = { N: 32768, r: 8, p: 1, maxmem: 128 * 1024 * 1024 };
const INVALID_LOGIN = "البريد الإلكتروني أو كلمة المرور غير صحيحة";
type Db = Awaited<ReturnType<typeof opsDb>>;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type Executor = Db | Tx;
type Credential = typeof opsLocalCredentials.$inferSelect;
type Employee = typeof opsRecords.$inferSelect;
export type LocalAuthenticatedUser = User & { passwordChangeRequired: boolean };

function fail(
  message: string,
  code:
    | "BAD_REQUEST"
    | "UNAUTHORIZED"
    | "FORBIDDEN"
    | "CONFLICT" = "BAD_REQUEST"
): never {
  throw new TRPCError({ code, message });
}
export function validPasswordLength(password: unknown): password is string {
  return (
    typeof password === "string" &&
    password.length >= PASSWORD_MIN_LENGTH &&
    password.length <= PASSWORD_MAX_LENGTH
  );
}
function derive(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, 64, SCRYPT_OPTIONS, (error, key) =>
      error ? reject(error) : resolve(key)
    );
  });
}
export async function hashLocalPassword(
  password: string
): Promise<{ passwordHash: string; salt: string }> {
  if (!validPasswordLength(password))
    fail("كلمة المرور يجب أن تكون من 12 إلى 128 حرفاً");
  const salt = randomBytes(32);
  return {
    passwordHash: (await derive(password, salt)).toString("hex"),
    salt: salt.toString("hex"),
  };
}
export async function verifyLocalPassword(
  password: unknown,
  credential: Pick<Credential, "passwordHash" | "salt">
): Promise<boolean> {
  if (
    !validPasswordLength(password) ||
    !/^[a-f0-9]{128}$/.test(credential.passwordHash) ||
    !/^[a-f0-9]{64}$/.test(credential.salt)
  )
    return false;
  const key = await derive(password, Buffer.from(credential.salt, "hex"));
  return timingSafeEqual(key, Buffer.from(credential.passwordHash, "hex"));
}
const dummyCredential = {
  salt: randomBytes(32).toString("hex"),
  passwordHash: "0".repeat(128),
};
async function dummyPasswordWork(password: unknown) {
  await verifyLocalPassword(
    validPasswordLength(password) ? password : "invalid-password-padding",
    dummyCredential
  );
}
export function generateTemporaryPassword(): string {
  return randomBytes(24).toString("base64url");
}
export function normalizeLocalEmail(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 320) return null;
  const email = value.trim().toLowerCase();
  return /^[^\s@\u0000-\u001f\u007f]+@[^\s@\u0000-\u001f\u007f]+\.[^\s@\u0000-\u001f\u007f]+$/.test(
    email
  )
    ? email
    : null;
}
export function hashSessionToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}
export function readLocalSessionCookie(req: Request): {
  present: boolean;
  token: string;
} {
  const cookies = parseCookieHeader(req.headers.cookie ?? "");
  return {
    present: Object.prototype.hasOwnProperty.call(
      cookies,
      LOCAL_SESSION_COOKIE
    ),
    token: cookies[LOCAL_SESSION_COOKIE] ?? "",
  };
}

function oneHeader(req: Request, name: string): string | undefined {
  const value = req.headers[name];
  return typeof value === "string" && !value.includes(",") ? value : undefined;
}
function trustedPlatformPeer(req: Request): boolean {
  // The platform ingress connects over a local/private network. Never accept
  // forwarded origin/IP claims from arbitrary public clients or Express trust-proxy.
  const address = (req.socket?.remoteAddress ?? "").replace(/^::ffff:/, "");
  return (
    address === "::1" ||
    /^127\./.test(address) ||
    /^10\./.test(address) ||
    /^192\.168\./.test(address) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(address)
  );
}
function loopbackPeer(req: Request): boolean {
  const address = (req.socket?.remoteAddress ?? "").replace(/^::ffff:/, "");
  return address === "::1" || /^127\./.test(address);
}
function isLoopbackHost(host: string): boolean {
  try {
    const hostname = new URL(`https://${host}`).hostname;
    return /^(localhost|127\.\d+\.\d+\.\d+|\[::1\])$/.test(hostname);
  } catch {
    return true;
  }
}
function configuredPublicHost(host: string): boolean {
  const list = (process.env.OPS_PUBLIC_HOSTS ?? "")
    .split(",")
    .map(h => h.trim().toLowerCase())
    .filter(Boolean);
  return list.includes(host.toLowerCase());
}
function isPlatformHost(host: string): boolean {
  try {
    const hostname = new URL(`https://${host}`).hostname;
    return /\.(manus\.computer|manus\.space|manus\.site)$/.test(hostname);
  } catch {
    return false;
  }
}
export function requestPublicOrigin(req: Request): string | null {
  let host = oneHeader(req, "host");
  let protocol =
    req.socket && "encrypted" in req.socket && req.socket.encrypted
      ? "https"
      : "http";
  const forwardedHost = oneHeader(req, "x-forwarded-host");
  const forwardedProto = oneHeader(req, "x-forwarded-proto");
  // Preview rebases Host to loopback. Trust forwarding only from the platform
  // network and for platform hosts, or when Host is unchanged (custom domains).
  if (
    trustedPlatformPeer(req) &&
    ((forwardedHost && isPlatformHost(forwardedHost)) ||
      (host && forwardedHost === host))
  ) {
    host = forwardedHost ?? host;
    if (forwardedProto === "https" || forwardedProto === "http")
      protocol = forwardedProto;
  } else if (
    // A hosting provider's https proxy (e.g. Render) for an owner-approved public host
    // listed in OPS_PUBLIC_HOSTS. The Host header must itself be listed; a different
    // forwarded host is never adopted.
    host &&
    forwardedProto === "https" &&
    (!forwardedHost || forwardedHost === host) &&
    configuredPublicHost(host) &&
    (trustedPlatformPeer(req) || process.env.RENDER === "true")
  )
    protocol = "https";
  else if (
    trustedPlatformPeer(req) &&
    host &&
    isPlatformHost(host) &&
    forwardedProto === "https"
  )
    protocol = "https";
  else if (
    // A tunnel on this same machine (e.g. Cloudflare Tunnel) terminates https and forwards
    // the public Host unchanged. The server listens on 127.0.0.1 only, so a loopback peer
    // is that local tunnel; never applied to localhost names or a rewritten forwarded host.
    loopbackPeer(req) &&
    forwardedProto === "https" &&
    !forwardedHost &&
    host &&
    !isLoopbackHost(host)
  )
    protocol = "https";
  if (!host || /[\s/@\\?#]/.test(host)) return null;
  try {
    const url = new URL(`${protocol}://${host}`);
    return url.origin;
  } catch {
    return null;
  }
}
export function validateLocalWriteOrigin(req: Request): void {
  const origin = req.headers.origin;
  // Non-browser authenticated CLI clients do not send Origin. JSON-only routes
  // exclude form CSRF; modern browser cross-origin JSON requires a CORS preflight.
  if (origin === undefined) return;
  const expected = requestPublicOrigin(req);
  if (typeof origin !== "string" || !expected || origin !== expected)
    fail("مصدر الطلب غير مسموح", "FORBIDDEN");
}
export function localSessionCookieOptions(req: Request): CookieOptions {
  const origin = requestPublicOrigin(req);
  // Plain http only for this machine and private office-network addresses (LAN mode);
  // any public host keeps the Secure cookie and needs https.
  if (
    origin?.startsWith("http://") &&
    /^http:\/\/(localhost|127\.0\.0\.1|\[::1\]|192\.168\.\d{1,3}\.\d{1,3}|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})(?::\d+)?$/.test(
      origin
    )
  ) {
    return {
      httpOnly: true,
      path: "/",
      secure: false,
      sameSite: "lax",
      maxAge: LOCAL_SESSION_MS,
    };
  }
  return {
    ...getSessionCookieOptions(req),
    httpOnly: true,
    path: "/",
    secure: true,
    sameSite: "none",
    maxAge: LOCAL_SESSION_MS,
  };
}
function setLocalCookie(req: Request, res: Response, token: string, remember = false) {
  res.cookie(LOCAL_SESSION_COOKIE, token, {
    ...localSessionCookieOptions(req),
    maxAge: sessionLength(remember),
  });
}
export function clearLocalSessionCookie(req: Request, res: Response): void {
  const { maxAge: _maxAge, ...options } = localSessionCookieOptions(req);
  res.clearCookie(LOCAL_SESSION_COOKIE, options);
}
export function allowsForcedPasswordChangeRequest(req: Request): boolean {
  const rawUrl = req.originalUrl || req.url || "";
  try {
    const url = new URL(rawUrl, "http://internal.invalid");
    // httpBatchLink sets batch=1 even for one procedure. Permit that exact
    // endpoint only; any comma-separated, encoded or mixed batch path fails.
    // tRPC derives procedures from the path, not from the batch input body.
    return (
      (url.pathname === "/api/trpc/auth.me" && req.method === "GET") ||
      (url.pathname === "/api/trpc/auth.logout" && req.method === "POST")
    );
  } catch {
    return false;
  }
}
export function safeAuthUser(
  user: (User & { passwordChangeRequired?: boolean }) | null
) {
  if (!user) return null;
  return {
    id: user.id,
    openId: user.openId,
    name: user.name,
    email: user.email,
    loginMethod: user.loginMethod,
    role: user.role,
    active: user.active,
    employeeId: user.employeeId,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
    lastSignedIn: user.lastSignedIn,
    passwordChangeRequired: user.passwordChangeRequired === true,
  };
}
function safeOpsUser(user: User): OpsUser {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    active: user.active,
    employeeId: user.employeeId,
  };
}
export function isEligibleLocalUser(
  user: User | undefined,
  employee: Employee | undefined
): user is User {
  return (
    !!user &&
    user.active === true &&
    user.role === "user" &&
    user.loginMethod === "local-password" &&
    user.openId.startsWith("local:") &&
    !!user.employeeId &&
    !!employee &&
    employee.id === user.employeeId &&
    employee.kind === "employee" &&
    !employee.archivedAt &&
    employee.data?.active === true
  );
}
// Yaamur-Workspace local copy: password login for the real, restored admin row only.
// Enabled solely by YAAMUR_LOCAL_ADMIN_USER_ID (one exact users.id). The row keeps its
// original openId/loginMethod, so audit and createdBy links stay intact. A local
// employee account ("local:" / "local-password") can never qualify, even if its role
// is edited to admin.
function localAdminUserId(): number | null {
  const raw = process.env.YAAMUR_LOCAL_ADMIN_USER_ID?.trim();
  if (!raw || !/^[1-9]\d{0,9}$/.test(raw)) return null;
  return Number(raw);
}
export function isEligibleLocalAdmin(user: User | undefined): boolean {
  const allowed = localAdminUserId();
  return (
    !!user &&
    allowed !== null &&
    user.id === allowed &&
    user.active === true &&
    user.role === "admin" &&
    user.loginMethod !== "local-password" &&
    !user.openId.startsWith("local:")
  );
}
async function localIdentity(executor: Executor, userId: number, lock = false) {
  const userQuery = executor
    .select()
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  const [user] = lock ? await userQuery.for("update") : await userQuery;
  if (isEligibleLocalAdmin(user)) return user;
  if (!user?.employeeId) return undefined;
  const employeeQuery = executor
    .select()
    .from(opsRecords)
    .where(eq(opsRecords.id, user.employeeId))
    .limit(1);
  const [employee] = lock
    ? await employeeQuery.for("update")
    : await employeeQuery;
  return isEligibleLocalUser(user, employee) ? user : undefined;
}
export async function authenticateLocalSession(
  req: Request
): Promise<LocalAuthenticatedUser> {
  const { present, token } = readLocalSessionCookie(req);
  if (!present || !/^[A-Za-z0-9_-]{43}$/.test(token))
    fail("الجلسة غير صالحة", "UNAUTHORIZED");
  const db = await opsDb();
  const [row] = await db
    .select({
      session: opsLocalSessions,
      credential: opsLocalCredentials,
      user: users,
      employee: opsRecords,
    })
    .from(opsLocalSessions)
    .innerJoin(
      opsLocalCredentials,
      eq(opsLocalCredentials.userId, opsLocalSessions.userId)
    )
    .innerJoin(users, eq(users.id, opsLocalSessions.userId))
    .innerJoin(opsRecords, eq(opsRecords.id, users.employeeId))
    .where(eq(opsLocalSessions.tokenHash, hashSessionToken(token)))
    .limit(1);
  if (
    row &&
    row.session.expiresAt.getTime() > Date.now() &&
    isEligibleLocalUser(row.user, row.employee)
  )
    return {
      ...row.user,
      passwordChangeRequired: row.credential.mustChangePassword === true,
    };
  // Local admin path (no employee file): same session/credential checks, admin row only.
  if (!row && localAdminUserId() !== null) {
    const [admin] = await db
      .select({
        session: opsLocalSessions,
        credential: opsLocalCredentials,
        user: users,
      })
      .from(opsLocalSessions)
      .innerJoin(
        opsLocalCredentials,
        eq(opsLocalCredentials.userId, opsLocalSessions.userId)
      )
      .innerJoin(users, eq(users.id, opsLocalSessions.userId))
      .where(eq(opsLocalSessions.tokenHash, hashSessionToken(token)))
      .limit(1);
    if (
      admin &&
      admin.session.expiresAt.getTime() > Date.now() &&
      isEligibleLocalAdmin(admin.user)
    )
      return {
        ...admin.user,
        passwordChangeRequired: admin.credential.mustChangePassword === true,
      };
  }
  fail("الجلسة غير صالحة", "UNAUTHORIZED");
}
async function issueSession(executor: Executor, userId: number, remember = false) {
  const token = randomBytes(32).toString("base64url");
  await executor
    .insert(opsLocalSessions)
    .values({
      tokenHash: hashSessionToken(token),
      userId,
      expiresAt: new Date(Date.now() + sessionLength(remember)),
    });
  return token;
}
export async function revokeLocalRequestSession(req: Request): Promise<void> {
  const { present, token } = readLocalSessionCookie(req);
  if (!present || !token) return;
  const db = await opsDb();
  await db
    .delete(opsLocalSessions)
    .where(eq(opsLocalSessions.tokenHash, hashSessionToken(token)));
}
export function nextFailedPasswordAttempt(
  credential: Pick<Credential, "failedAttempts" | "lockedUntil">,
  now = Date.now()
) {
  const prior =
    credential.lockedUntil && credential.lockedUntil.getTime() <= now
      ? 0
      : credential.failedAttempts;
  const failedAttempts = Math.min(prior + 1, 5);
  return {
    failedAttempts,
    lockedUntil: failedAttempts >= 5 ? new Date(now + LOCKOUT_MS) : null,
  };
}
function isLocked(credential: Credential) {
  return (
    !!credential.lockedUntil && credential.lockedUntil.getTime() > Date.now()
  );
}
async function failedPassword(executor: Executor, credential: Credential) {
  await executor
    .update(opsLocalCredentials)
    .set({ ...nextFailedPasswordAttempt(credential), updatedAt: new Date() })
    .where(eq(opsLocalCredentials.userId, credential.userId));
}
export async function loginLocalEmployee(
  email: unknown,
  password: unknown,
  req: Request,
  remember: unknown = false
) {
  const normalizedEmail = normalizeLocalEmail(email);
  if (!normalizedEmail) {
    await dummyPasswordWork(password);
    return null;
  }
  const db = await opsDb();
  return db.transaction(async tx => {
    const [credential] = await tx
      .select()
      .from(opsLocalCredentials)
      .where(eq(opsLocalCredentials.normalizedEmail, normalizedEmail))
      .limit(1)
      .for("update");
    if (!credential || isLocked(credential)) {
      await dummyPasswordWork(password);
      return null;
    }
    const valid = await verifyLocalPassword(password, credential);
    if (!validPasswordLength(password)) await dummyPasswordWork(password);
    const user = await localIdentity(tx, credential.userId, true);
    if (!valid || !user) {
      await failedPassword(tx, credential);
      return null;
    }
    await tx
      .update(opsLocalCredentials)
      .set({ failedAttempts: 0, lockedUntil: null, updatedAt: new Date() })
      .where(eq(opsLocalCredentials.userId, user.id));
    await tx
      .update(users)
      .set({ lastSignedIn: new Date() })
      .where(eq(users.id, user.id));
    // Replace any previous local browser identity without modifying Manus cookies.
    const prior = readLocalSessionCookie(req);
    if (prior.present && prior.token)
      await tx
        .delete(opsLocalSessions)
        .where(eq(opsLocalSessions.tokenHash, hashSessionToken(prior.token)));
    return {
      token: await issueSession(tx, user.id, remember === true),
      passwordChangeRequired: credential.mustChangePassword,
    };
  });
}
export async function changeLocalEmployeePassword(
  req: Request,
  currentPassword: unknown,
  newPassword: unknown,
  remember: unknown = false
) {
  if (!validPasswordLength(newPassword))
    fail("كلمة المرور يجب أن تكون من 12 إلى 128 حرفاً");
  if (currentPassword === newPassword) fail("اختر كلمة مرور جديدة مختلفة");
  const local = await authenticateLocalSession(req);
  const { token } = readLocalSessionCookie(req);
  const db = await opsDb();
  const changed = await db.transaction(async tx => {
    const [credential] = await tx
      .select()
      .from(opsLocalCredentials)
      .where(eq(opsLocalCredentials.userId, local.id))
      .limit(1)
      .for("update");
    // Recheck under the same credential lock used by login/reset, avoiding replay
    // or a reset racing between the initial authentication and password write.
    const [session] = await tx
      .select()
      .from(opsLocalSessions)
      .where(
        and(
          eq(opsLocalSessions.tokenHash, hashSessionToken(token)),
          eq(opsLocalSessions.userId, local.id)
        )
      )
      .limit(1);
    const user = await localIdentity(tx, local.id, true);
    if (
      !credential ||
      !session ||
      session.expiresAt.getTime() <= Date.now() ||
      !user
    )
      return null;
    if (isLocked(credential)) {
      await dummyPasswordWork(currentPassword);
      return null;
    }
    if (
      !validPasswordLength(currentPassword) ||
      !(await verifyLocalPassword(currentPassword, credential))
    ) {
      if (!validPasswordLength(currentPassword))
        await dummyPasswordWork(currentPassword);
      await failedPassword(tx, credential);
      return null;
    }
    const hash = await hashLocalPassword(newPassword);
    await tx
      .update(opsLocalCredentials)
      .set({
        ...hash,
        mustChangePassword: false,
        failedAttempts: 0,
        lockedUntil: null,
        updatedAt: new Date(),
      })
      .where(eq(opsLocalCredentials.userId, local.id));
    await tx
      .delete(opsLocalSessions)
      .where(eq(opsLocalSessions.userId, local.id));
    return { token: await issueSession(tx, local.id, remember === true) };
  });
  if (!changed) fail(INVALID_LOGIN, "UNAUTHORIZED");
  return changed;
}
async function adminIn(tx: Tx, actor: OpsActor): Promise<User> {
  const actual = await authenticatedActor(actor, tx, true);
  requireOpsAdmin(actual);
  // A local identity can never act as admin, even after an external role edit.
  if (
    actual.loginMethod === "local-password" ||
    actual.openId.startsWith("local:")
  )
    fail("حسابات الموظفين لا تملك صلاحيات المدير", "FORBIDDEN");
  return actual;
}
async function localAudit(tx: Tx, actor: User, target: User, action: string) {
  await tx
    .insert(opsAudit)
    .values({
      recordId: target.employeeId!,
      actorId: actor.id,
      actorName: actor.name ?? `مستخدم ${actor.id}`,
      action,
      note: null,
      before: null,
      after: { user: safeOpsUser(target), passwordChangeRequired: true },
    });
}
export async function createLocalEmployeeAccount(
  actualAdminActor: OpsActor,
  input: { employeeId: string; name: string; email: string }
): Promise<{ user: OpsUser; temporaryPassword: string }> {
  const email = normalizeLocalEmail(input.email);
  if (
    !email ||
    typeof input.name !== "string" ||
    !input.name.trim() ||
    input.name.trim().length > 500 ||
    typeof input.employeeId !== "string" ||
    !input.employeeId ||
    input.employeeId.length > 64
  )
    fail("بيانات الحساب غير صحيحة");
  const db = await opsDb();
  return db.transaction(async tx => {
    const admin = await adminIn(tx, actualAdminActor);
    const [employee] = await tx
      .select()
      .from(opsRecords)
      .where(eq(opsRecords.id, input.employeeId))
      .limit(1)
      .for("update");
    if (
      !employee ||
      employee.kind !== "employee" ||
      employee.archivedAt ||
      employee.data?.active !== true
    )
      fail("يجب اختيار ملف موظف نشط وغير مؤرشف");
    const existingUsers = await tx
      .select({ id: users.id })
      .from(users)
      .where(
        sql`${users.employeeId} = ${input.employeeId} OR LOWER(TRIM(${users.email})) = ${email}`
      )
      .limit(1);
    const existingCredentials = await tx
      .select({ userId: opsLocalCredentials.userId })
      .from(opsLocalCredentials)
      .where(eq(opsLocalCredentials.normalizedEmail, email))
      .limit(1);
    if (existingUsers.length || existingCredentials.length)
      fail("البريد أو ملف الموظف مرتبط بحساب موجود", "CONFLICT");
    const temporaryPassword = generateTemporaryPassword();
    const hash = await hashLocalPassword(temporaryPassword);
    const [inserted] = await tx
      .insert(users)
      .values({
        openId: `local:${randomUUID()}`,
        loginMethod: "local-password",
        role: "user",
        active: true,
        employeeId: employee.id,
        name: input.name.trim(),
        email,
      })
      .$returningId();
    await tx
      .insert(opsLocalCredentials)
      .values({
        userId: inserted.id,
        normalizedEmail: email,
        ...hash,
        mustChangePassword: true,
        failedAttempts: 0,
      });
    const [user] = await tx
      .select()
      .from(users)
      .where(eq(users.id, inserted.id))
      .limit(1);
    await localAudit(tx, admin, user, "local-account-created");
    return { user: safeOpsUser(user), temporaryPassword };
  });
}
export async function resetLocalEmployeePassword(
  actualAdminActor: OpsActor,
  input: { userId: number }
): Promise<{ user: OpsUser; temporaryPassword: string }> {
  if (!Number.isInteger(input.userId) || input.userId <= 0)
    fail("معرف المستخدم غير صحيح");
  const db = await opsDb();
  return db.transaction(async tx => {
    const admin = await adminIn(tx, actualAdminActor);
    const [credential] = await tx
      .select()
      .from(opsLocalCredentials)
      .where(eq(opsLocalCredentials.userId, input.userId))
      .limit(1)
      .for("update");
    const user = await localIdentity(tx, input.userId, true);
    if (!credential || !user) fail("الحساب المحلي غير موجود أو غير نشط");
    // Employee reset only; the local admin credential is not managed through this route.
    if (isEligibleLocalAdmin(user))
      fail("لا يُعاد ضبط كلمة مرور المدير من هذا المسار", "FORBIDDEN");
    const temporaryPassword = generateTemporaryPassword();
    const hash = await hashLocalPassword(temporaryPassword);
    await tx
      .update(opsLocalCredentials)
      .set({
        ...hash,
        mustChangePassword: true,
        failedAttempts: 0,
        lockedUntil: null,
        updatedAt: new Date(),
      })
      .where(eq(opsLocalCredentials.userId, user.id));
    await tx
      .delete(opsLocalSessions)
      .where(eq(opsLocalSessions.userId, user.id));
    await localAudit(tx, admin, user, "local-password-reset");
    return { user: safeOpsUser(user), temporaryPassword };
  });
}

/** Fixed-window, bounded-memory limiter. Do not use untrusted X-Forwarded-For. */
export function createLocalAuthRateLimiter(
  maxEntries = 2048,
  maxRequests = 15,
  windowMs = 60_000
) {
  const buckets = new Map<string, { count: number; expiresAt: number }>();
  return (key: string, now = Date.now()): boolean => {
    for (const [ip, bucket] of buckets)
      if (bucket.expiresAt <= now) buckets.delete(ip);
    const current = buckets.get(key);
    if (current) {
      if (current.count >= maxRequests) return false;
      current.count++;
      return true;
    }
    // Fail closed when full; don't let IP churn evict an attacker's live bucket.
    if (buckets.size >= maxEntries) return false;
    buckets.set(key, { count: 1, expiresAt: now + windowMs });
    return true;
  };
}
function rateLimitIp(req: Request): string {
  const forwarded = oneHeader(req, "x-forwarded-for");
  if (
    trustedPlatformPeer(req) &&
    forwarded &&
    /^[\da-fA-F:.]{3,45}$/.test(forwarded)
  )
    return forwarded;
  return req.socket?.remoteAddress ?? "unknown";
}
const allowIp = createLocalAuthRateLimiter();
let hashingRequests = 0;
const HTTP_CODES: Record<string, number> = {
  BAD_REQUEST: 400,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  CONFLICT: 409,
};
export function registerLocalAuthRoutes(
  app: Express,
  authenticateFn: (req: Request) => Promise<User>
): void {
  app.use("/api/local-auth", (_req, res, next) => {
    res.set("Cache-Control", "no-store").set("Pragma", "no-cache");
    next();
  });
  app.use("/api/local-auth", json({ limit: "8kb" }));
  function route(
    path: string,
    handler: (req: Request, res: Response) => Promise<void>
  ) {
    app.post(`/api/local-auth/${path}`, async (req, res) => {
      try {
        validateLocalWriteOrigin(req);
        if (
          !req.is("application/json") ||
          !req.body ||
          typeof req.body !== "object" ||
          Array.isArray(req.body)
        )
          fail("يلزم إرسال JSON");
        if (
          Number(req.headers["content-length"] ?? 0) > 8192 ||
          JSON.stringify(req.body).length > 8192
        )
          fail("الطلب أكبر من الحد المسموح");
        if (!allowIp(rateLimitIp(req)) || hashingRequests >= 4) {
          res.status(429).json({ error: "محاولات كثيرة؛ حاول لاحقاً" });
          return;
        }
        hashingRequests++;
        try {
          await handler(req, res);
        } finally {
          hashingRequests--;
        }
      } catch (error) {
        const status =
          error instanceof TRPCError ? (HTTP_CODES[error.code] ?? 500) : 500;
        res
          .status(status)
          .json({
            error:
              status === 500 ? "تعذر إتمام الطلب" : (error as Error).message,
          });
      }
    });
  }
  route("login", async (req, res) => {
    const result = await loginLocalEmployee(
      req.body.email,
      req.body.password,
      req,
      req.body.remember === true
    );
    if (!result) {
      res.status(401).json({ error: INVALID_LOGIN });
      return;
    }
    setLocalCookie(req, res, result.token, req.body.remember === true);
    res.json({
      success: true,
      passwordChangeRequired: result.passwordChangeRequired,
    });
  });
  route("change-password", async (req, res) => {
    const changed = await changeLocalEmployeePassword(
      req,
      req.body.currentPassword,
      req.body.newPassword,
      req.body.remember === true
    );
    setLocalCookie(req, res, changed.token, req.body.remember === true);
    res.json({ success: true });
  });
  route("logout", async (req, res) => {
    await revokeLocalRequestSession(req);
    clearLocalSessionCookie(req, res);
    res.json({ success: true });
  });
  route("accounts", async (req, res) => {
    const admin = await authenticateFn(req);
    const result = await createLocalEmployeeAccount(admin, req.body);
    // The temporary password is returned once, only to the authenticated admin.
    res.json(result);
  });
  route("reset", async (req, res) => {
    const admin = await authenticateFn(req);
    const result = await resetLocalEmployeePassword(admin, req.body);
    res.json(result);
  });
  // Body-parser errors also get a safe, uncached JSON response, never a stack
  // trace containing malformed credential input.
  app.use(
    "/api/local-auth",
    (
      error: unknown,
      _req: Request,
      res: Response,
      next: (error?: unknown) => void
    ) => {
      if (res.headersSent) {
        next(error);
        return;
      }
      const status = (error as { status?: number })?.status === 413 ? 413 : 400;
      res
        .status(status)
        .json({
          error:
            status === 413 ? "الطلب أكبر من الحد المسموح" : "JSON غير صالح",
        });
    }
  );
}
