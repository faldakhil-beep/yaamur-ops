import { visitTaskName } from "../shared/ops";
import { createHash } from "node:crypto";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getDb } from "./db";
import {
  opsAudit,
  opsFiles,
  opsRecords,
  opsSettings,
  users,
} from "../drizzle/schema";
import { opsRouter } from "./ops-router";
import { taskDoneColumns, visitDoneColumns, visitMaintenanceRequests } from "./ops-tools";
import {
  assetUniqueKey,
  claimAdmin,
  DEFAULT_MIGRATION,
  employeeProjection,
  ensurePlanRequests,
  markLateRequests,
  withHistory,
  assertAttachmentWriteAccess,
  isIsoDate,
  matchesSetupCode,
  nextStockBalance,
  requireAdmission,
  scopeRecords,
  serializeRecord,
  stockQuantity,
  validateEmployeeOperationalPatch,
  validateVisitTaskCompletion,
  validateMaintenanceTransition,
} from "./ops-service";
import { findAccessibleFile } from "./ops-service";
import type { OpsActor } from "./ops-service";
import { requestTitle, shortAddress } from "../shared/donor-view";
import { executiveOverview } from "../shared/executive-view";
import {
  LEGACY_MAINTENANCE_STATUS_MAP,
  MAINTENANCE_STAGES,
  isLate,
  nextMaintenanceStage,
  todayRiyadh,
  type OpsRecord,
} from "../shared/ops";
import { addDays, addMonths, checkPlan, planDueDates, planPeriodLabel } from "../shared/plans";
import {
  buildInstitutionReport,
  firstCompletedAt,
  reportRange,
  requestClosure,
  responseDeadline,
} from "../shared/institution-report";
import { institutionReportPdf } from "./institution-report";
import { renderMonthlyReport } from "./institution-report-pdf";
import { renderHalfYearReport } from "./institution-half-report-pdf";
import type { TrpcContext } from "./_core/context";
import {
  REPORT_ITEM_KEYS,
  checkVisitReport,
  currentFormReport,
  itemsMissingNote,
  itemsMissingPhoto,
  maintenanceCategoryOf,
  maintenanceItems,
  reportScore,
} from "../shared/visit-report";
import { checkAmount, linkedInvoicesTotal, walletSummary } from "../shared/finance";
import { checkContract, contractStatus } from "../shared/contract";
vi.mock("./db", () => ({ getDb: vi.fn() }));
const today = todayRiyadh();
const employee: OpsActor = {
  id: 2,
  name: "مراقب",
  email: "employee@example.invalid",
  role: "user",
  active: true,
  employeeId: "employee-2",
  openId: "test-employee",
};
const admin: OpsActor = {
  ...employee,
  id: 1,
  name: "مدير",
  role: "admin",
  employeeId: null,
  openId: "test-admin",
};
function record(
  id: string,
  kind: OpsRecord["kind"],
  extra: Partial<OpsRecord> = {}
): OpsRecord {
  return {
    id,
    kind,
    name: id,
    status: "مطلوب",
    priority: "عادي",
    institutionId: null,
    mosqueId: null,
    assigneeId: null,
    date: today,
    dueDate: today,
    completedAt: null,
    data: {},
    createdBy: 1,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    archivedAt: null,
    ...extra,
  };
}
function ctx(user: OpsActor | null): TrpcContext {
  return {
    user: user
      ? ({
          ...user,
          loginMethod: "manus",
          createdAt: new Date(),
          updatedAt: new Date(),
          lastSignedIn: new Date(),
        } as any)
      : null,
    req: { headers: {} } as any,
    res: {} as any,
  };
}
/** A deliberately tiny in-memory query stub: every insert/update/delete is a spy, never SQL. */
function fakeDb(
  actor: OpsActor,
  records: (OpsRecord & { uniqueKey?: string | null })[] = [],
  settingRows: any[] = [],
  userRows?: (call: number) => any[],
  writeError?: (operation: string, table: unknown, values: any) => unknown,
  fileRows: any[] = []
) {
  const writes = vi.fn();
  const dialect = new MySqlDialect();
  let userCalls = 0;
  const execute = (table: unknown) =>
    table === users
      ? userRows
        ? userRows(++userCalls)
        : [{ ...actor }]
      : table === opsRecords
        ? records.map(r => ({
            ...r,
            uniqueKey: r.uniqueKey ?? null,
            createdAt: new Date(r.createdAt),
            updatedAt: new Date(r.updatedAt),
            completedAt: r.completedAt ? new Date(r.completedAt) : null,
            archivedAt: r.archivedAt ? new Date(r.archivedAt) : null,
          }))
        : table === opsSettings
          ? settingRows
          : table === opsFiles
            ? fileRows
            : [];
  const query = (table: unknown) => {
    let condition: any;
    const q: any = {
      where: (value: any) => {
        condition = value;
        return q;
      },
      limit: () => q,
      for: () => q,
      orderBy: () => q,
      then: (resolve: any, reject: any) => {
        let rows = execute(table);
        if (table === opsRecords && condition) {
          const { sql, params } = dialect.sqlToQuery(condition);
          const equality = /^`opsRecords`\.`(\w+)` = \?$/.exec(sql);
          const membership = /^`opsRecords`\.`(\w+)` in \(/.exec(sql);
          if (equality)
            rows = rows.filter((r: any) => r[equality[1]] === params[0]);
          else if (membership)
            rows = rows.filter((r: any) => params.includes(r[membership[1]]));
          else
            throw new Error(`Unsupported in-memory record condition: ${sql}`);
        }
        return Promise.resolve(rows).then(resolve, reject);
      },
    };
    return q;
  };
  const mutate = (table: unknown) => {
    let operation = "";
    let values: any;
    const q: any = {
      values: (v: any) => {
        operation = "insert";
        values = v;
        writes("insert", table, v);
        return q;
      },
      set: (v: any) => {
        operation = "update";
        values = v;
        writes("update", table, v);
        return q;
      },
      where: () => q,
      onDuplicateKeyUpdate: () => q,
      then: (resolve: any, reject: any) => {
        const error = writeError?.(operation, table, values);
        return (error ? Promise.reject(error) : Promise.resolve([])).then(
          resolve,
          reject
        );
      },
    };
    return q;
  };
  const db: any = {
    select: () => ({ from: (table: unknown) => query(table) }),
    insert: mutate,
    update: mutate,
    delete: (table: unknown) => {
      writes("delete", table);
      return mutate(table);
    },
    transaction: (fn: any) => fn(db),
  };
  vi.mocked(getDb).mockResolvedValue(db);
  return { db, writes };
}
beforeEach(() => vi.mocked(getDb).mockReset());

describe("authentication and admission", () => {
  it("does not admit a first user or inactive admin", () => {
    expect(() => requireAdmission(null)).toThrow();
    expect(() => requireAdmission({ ...employee, active: false })).toThrow();
    expect(() => requireAdmission({ ...admin, active: false })).toThrow();
    expect(() => requireAdmission({ ...employee, employeeId: null })).toThrow();
    expect(() => requireAdmission(employee)).not.toThrow();
    expect(() => requireAdmission(admin)).not.toThrow();
  });
  it("every procedure rejects anonymous callers", async () => {
    const caller = opsRouter.createCaller(ctx(null));
    const calls = [
      caller.snapshot(),
      caller.save({ kind: "mosque", name: "x" }),
      caller.remove({ id: "x" }),
      caller.transition({ id: "x", status: "مكتمل", note: "x" }),
      caller.stockMove({
        mosqueId: "x",
        productId: "y",
        quantity: 1,
        type: "supply",
        date: today,
      }),
      caller.completeTask({ id: "x", note: "x" }),
      caller.generateVisits({ scheduleId: "x", from: today, to: today }),
      caller.audit({ id: "x" }),
      caller.files({ id: "x" }),
      caller.setUser({ id: 1, role: "admin", active: true }),
      caller.claimAdmin({ code: "invalid-code" }),
      caller.settings({ patch: {} }),
    ];
    for (const call of calls)
      await expect(call).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    expect(getDb).not.toHaveBeenCalled();
  });
  it("unadmitted snapshot has no records/users or verifier but reports bootstrap availability", async () => {
    const inactive = { ...employee, active: false, employeeId: null };
    fakeDb(
      inactive,
      [record("private", "report")],
      [{ key: "initialAdminHash", value: "a".repeat(64) }],
      n => (n === 1 ? [inactive] : [])
    );
    const result = await opsRouter.createCaller(ctx(inactive)).snapshot();
    expect(result.records).toEqual([]);
    expect(result.users).toEqual([]);
    expect(result.user.active).toBe(false);
    expect(result.settings).toEqual({ bootstrapAvailable: true });
    expect(result.migration).toEqual(DEFAULT_MIGRATION);
  });
  it("compares a valid SHA256 verifier without storing or revealing a code", () => {
    const code = "test-only-strong-secret";
    const hash = createHash("sha256").update(code).digest("hex");
    expect(matchesSetupCode(code, hash)).toBe(true);
    expect(matchesSetupCode("wrong", hash)).toBe(false);
    expect(matchesSetupCode(code, "not-a-hash")).toBe(false);
  });
  it("refuses a consumed claim even with the correct code", async () => {
    const inactive = { ...employee, active: false };
    const code = "test-only-strong-secret";
    const { writes } = fakeDb(
      inactive,
      [],
      [
        {
          key: "initialAdminHash",
          value: createHash("sha256").update(code).digest("hex"),
        },
        { key: "initialAdminConsumed", value: { userId: 9 } },
      ],
      n => (n === 1 ? [inactive] : [])
    );
    await expect(claimAdmin(inactive, code)).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    expect(
      writes.mock.calls.some(c => c[0] === "update" && c[1] === users)
    ).toBe(false);
  });
  it("refuses claiming when any administrator exists", async () => {
    const inactive = { ...employee, active: false };
    const code = "test-only-strong-secret";
    const { writes } = fakeDb(
      inactive,
      [],
      [
        {
          key: "initialAdminHash",
          value: createHash("sha256").update(code).digest("hex"),
        },
      ],
      n => (n === 1 ? [inactive] : [admin])
    );
    await expect(claimAdmin(inactive, code)).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    expect(writes.mock.calls.some(c => c[1] === users)).toBe(false);
  });
  it("claims only the current actual user, records consumption, and erases the verifier", async () => {
    const inactive = { ...employee, active: false };
    const code = "test-only-strong-secret";
    const { writes } = fakeDb(
      inactive,
      [],
      [
        {
          key: "initialAdminHash",
          value: createHash("sha256").update(code).digest("hex"),
        },
      ],
      n => (n === 1 ? [inactive] : [])
    );
    await expect(claimAdmin(inactive, code)).resolves.toEqual({
      success: true,
    });
    expect(writes.mock.calls).toContainEqual([
      "update",
      users,
      expect.objectContaining({ role: "admin", active: true }),
    ]);
    expect(writes.mock.calls).toContainEqual([
      "insert",
      opsSettings,
      expect.objectContaining({
        key: "initialAdminConsumed",
        value: expect.objectContaining({ userId: inactive.id }),
      }),
    ]);
    expect(writes.mock.calls).toContainEqual(["delete", opsSettings]);
    expect(
      writes.mock.calls.some(c => c[0] === "insert" && c[1] === users)
    ).toBe(false);
  });
  it("does not trust a supplied actor role or mismatching OAuth identifier", async () => {
    const actual = { ...employee, active: false };
    fakeDb(actual);
    await expect(
      opsRouter
        .createCaller(
          ctx({ ...admin, id: employee.id, openId: employee.openId })
        )
        .save({ kind: "product", name: "x" })
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      opsRouter.createCaller(ctx({ ...employee, openId: "forged" })).snapshot()
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });
});

describe("employee scopes and IDOR", () => {
  const rows = [
    record("own", "task", {
      assigneeId: employee.employeeId,
      mosqueId: "m",
      institutionId: "i",
      data: { maintenanceIds: ["maintenance"] },
    }),
    record("old-open", "task", {
      dueDate: "2026-01-01",
      assigneeId: employee.employeeId,
    }),
    record("future", "task", {
      dueDate: "2099-01-01",
      assigneeId: employee.employeeId,
      archivedAt: "2026-01-01T00:00:00Z",
    }),
    record("other", "task", { assigneeId: "employee-3" }),
    record("m", "mosque", { institutionId: "i" }),
    record("i", "institution"),
    record("maintenance", "maintenance", {
      mosqueId: "m",
      data: {
        cost: 999,
        supplier: "secret",
        notes: "متابعة",
        completionImages: [],
      },
    }),
    record("financial", "report"),
    record("balance", "balance"),
    record("product", "product"),
    record("movement", "movement"),
    record("employee-3", "employee", { data: { salary: 5000 } }),
  ];
  it("returns own historical tasks in all statuses and related operational entities only", () => {
    const result = scopeRecords(employee, rows, today);
    expect(result.map(r => r.id)).toEqual([
      "own",
      "old-open",
      "m",
      "i",
      "maintenance",
    ]);
    expect(result.find(r => r.id === "maintenance")?.data).toEqual({
      notes: "متابعة",
      completionImages: [],
    });
  });
  it("allows full admin history including future tasks", () =>
    expect(scopeRecords(admin, rows)).toEqual(rows));
  it("supervises every non-archived mosque and assigned maintenance without tasks, including later reads", () => {
    const fixtures = [
      record("employee-2", "employee", {
        data: { active: true, supervisesAllMosques: true },
      }),
      record("m1", "mosque", { institutionId: "i" }),
      record("i", "institution"),
      record("archived-m", "mosque", { archivedAt: today }),
      record("assigned-request", "maintenance", {
        mosqueId: "m1",
        assigneeId: "employee-3",
      }),
      record("archived-m-request", "maintenance", {
        mosqueId: "archived-m",
        assigneeId: "employee-3",
      }),
    ];
    expect(scopeRecords(employee, fixtures).map(r => r.id)).toEqual([
      "employee-2",
      "m1",
      "i",
      "assigned-request",
    ]);
    const later = [
      ...fixtures,
      record("later-m", "mosque", { date: "2099-01-01" }),
      record("later-request", "maintenance", {
        mosqueId: "later-m",
        assigneeId: "employee-3",
      }),
    ];
    expect(scopeRecords(employee, later).map(r => r.id)).toEqual([
      "employee-2",
      "m1",
      "i",
      "assigned-request",
      "later-m",
      "later-request",
    ]);
  });
  it("keeps all-mosque supervisors within own dated tasks/visits, safe projections and existing write guards", async () => {
    const profile = record("employee-2", "employee", {
      data: { active: true, supervisesAllMosques: true, salary: 5000 },
    });
    const fixtures = [
      profile,
      record("employee-3", "employee", {
        data: { active: true, supervisesAllMosques: true, salary: 6000 },
      }),
      record("m", "mosque", { data: { notes: "ميداني", cost: 100 } }),
      record("other-m", "mosque"),
      ...["task", "visit"].flatMap(kind => [
        record(`own-${kind}`, kind as "task" | "visit", {
          assigneeId: employee.employeeId,
          mosqueId: "m",
          data: kind === "visit" ? { taskId: "own-task" } : {},
        }),
        record(`past-${kind}`, kind as "task" | "visit", {
          assigneeId: employee.employeeId,
          dueDate: "2026-01-01",
        }),
        record(`future-${kind}`, kind as "task" | "visit", {
          assigneeId: employee.employeeId,
          dueDate: "2099-01-01",
        }),
        record(`other-${kind}`, kind as "task" | "visit", {
          assigneeId: "employee-3",
          mosqueId: "m",
        }),
      ]),
      record("foreign-linked-visit", "visit", {
        assigneeId: employee.employeeId,
        data: { taskId: "other-task" },
      }),
      record("request", "maintenance", {
        mosqueId: "m",
        assigneeId: "employee-3",
        status: "جديد",
        data: { notes: "متابعة", cost: 100, financial: { secret: true } },
      }),
      ...["own-task", "other-task", "future-task", "missing-task"].map(taskId =>
        record(`request-${taskId}`, "maintenance", {
          mosqueId: "m",
          assigneeId: "employee-3",
          data: { taskId },
        })
      ),
      ...(
        [
          "product",
          "balance",
          "movement",
          "supply",
          "report",
          "asset",
          "schedule",
        ] as const
      ).map(kind =>
        record(kind, kind, { mosqueId: "m", assigneeId: employee.employeeId })
      ),
    ];
    const { writes } = fakeDb(employee, fixtures, [
      { key: "organization", value: { private: true } },
    ]);
    const caller = opsRouter.createCaller(ctx(employee));
    const result = await caller.snapshot();
    // Owner decision 2026-12-07: the field monitor follows (reads) other employees' tasks in
    // supervised mosques, with their names; visits and task-linked requests stay own-only.
    expect(result.records.map(r => r.id)).toEqual([
      "employee-2",
      "employee-3",
      "m",
      "other-m",
      "own-task",
      "past-task",
      "other-task",
      "own-visit",
      "past-visit",
      "request",
      "request-own-task",
    ]);
    expect(result.records.find(r => r.id === profile.id)?.data).toEqual({
      active: true,
      supervisesAllMosques: true,
    });
    expect(result.records.find(r => r.id === "employee-3")?.data).toEqual({
      active: true,
      supervisesAllMosques: true,
    });
    expect(result.records.find(r => r.id === "request")?.data).toEqual({
      notes: "متابعة",
    });
    expect(result.records.find(r => r.id === "m")?.data).toEqual({
      notes: "ميداني",
    });
    expect(result.users).toEqual([]);
    expect(result.settings).toEqual({
      timezone: "Asia/Riyadh",
      bootstrapAvailable: false,
    });
    for (const supervisesAllMosques of [false, true])
      await expect(
        caller.save({
          id: profile.id,
          kind: "employee",
          name: profile.name,
          data: { supervisesAllMosques },
        })
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      caller.save({
        id: "request",
        kind: "maintenance",
        name: "request",
        data: { cost: 500 },
      })
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      caller.save({
        id: "other-task",
        kind: "task",
        name: "other-task",
        data: { notes: "hack" },
      })
    ).rejects.toMatchObject({ code: "FORBIDDEN" }); // visible for follow-up, never writable
    await expect(
      caller.completeTask({ id: "other-task", note: "hack" })
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(() =>
      validateEmployeeOperationalPatch(
        fixtures.find(r => r.id === "own-task")!,
        { visitedMosqueIds: ["other-m"] },
        result.records
      )
    ).toThrow();
    await expect(caller.settings({ patch: {} })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    expect(writes).not.toHaveBeenCalled();
  });
  it("gives an active employee their profile mosques with own/unassigned requests only", () => {
    const rows = [
      record("employee-2", "employee", {
        data: { active: true, mosqueIds: ["my-m", "gone-m", "missing-m"] },
      }),
      record("my-m", "mosque"),
      record("gone-m", "mosque", { archivedAt: today }),
      record("other-m", "mosque"),
      record("my-open", "maintenance", { mosqueId: "my-m", assigneeId: null }),
      record("my-own", "maintenance", {
        mosqueId: "my-m",
        assigneeId: "employee-2",
      }),
      record("my-others", "maintenance", {
        mosqueId: "my-m",
        assigneeId: "employee-3",
      }),
      record("other-open", "maintenance", {
        mosqueId: "other-m",
        assigneeId: null,
      }),
      record("stock", "balance", { mosqueId: "my-m" }),
    ];
    const ids = scopeRecords(employee, rows)
      .map(r => r.id)
      .sort();
    expect(ids).toEqual(["employee-2", "my-m", "my-open", "my-own"]);
    // Inactive or archived profile: assigned mosques grant nothing. (Drop the
    // request assigned to the employee, which reveals its mosque by itself.)
    const rest = rows.slice(1).filter(r => r.id !== "my-own");
    for (const profile of [
      { ...rows[0], data: { active: false, mosqueIds: ["my-m"] } },
      { ...rows[0], archivedAt: today },
    ]) {
      const scoped = scopeRecords(employee, [profile, ...rest]);
      expect(scoped.some(r => r.kind === "mosque")).toBe(false);
    }
  });
  it("limits an institution supervisor to that institution's mosques, with supervisor reach", () => {
    const rows = [
      record("employee-2", "employee", {
        institutionId: "inst-a",
        data: { active: true, scope: "institution" },
      }),
      record("inst-a", "institution"),
      record("inst-b", "institution"),
      record("a1", "mosque", { institutionId: "inst-a" }),
      record("a2", "mosque", { institutionId: "inst-a" }),
      record("a-old", "mosque", { institutionId: "inst-a", archivedAt: today }),
      record("b1", "mosque", { institutionId: "inst-b" }),
      record("a1-req", "maintenance", {
        mosqueId: "a1",
        assigneeId: "employee-3",
      }),
      record("b1-req", "maintenance", { mosqueId: "b1", assigneeId: null }),
      record("stock", "balance", { mosqueId: "a1" }),
    ];
    const ids = scopeRecords(employee, rows)
      .map(r => r.id)
      .sort();
    expect(ids).toEqual(["a1", "a1-req", "a2", "employee-2", "inst-a"]);
    // supervisesAllMosques cannot widen an institution supervisor.
    const widened = {
      ...rows[0],
      data: { active: true, scope: "institution", supervisesAllMosques: true },
    };
    expect(
      scopeRecords(employee, [widened, ...rows.slice(1)]).some(
        r => r.id === "b1"
      )
    ).toBe(false);
  });
  it("lets a supervisor follow (read) workers' tasks in supervised mosques only", () => {
    const rows = [
      record("employee-2", "employee", {
        data: { active: true, scope: "all", supervisesAllMosques: true },
      }),
      record("w1", "employee", { data: { active: true, scope: "mosque", mosqueIds: ["m1"] } }),
      record("w2", "employee", { data: { active: true, scope: "mosque", mosqueIds: ["m-gone"] } }),
      record("m1", "mosque"),
      record("m-gone", "mosque", { archivedAt: today }),
      record("t-w1", "task", { mosqueId: "m1", assigneeId: "w1" }),
      record("t-w1-future", "task", { mosqueId: "m1", assigneeId: "w1", date: "2999-01-01", dueDate: "2999-01-01" }),
      record("t-w2", "task", { mosqueId: "m-gone", assigneeId: "w2" }),
    ];
    const ids = scopeRecords(employee, rows).map(r => r.id).sort();
    expect(ids).toEqual(["employee-2", "m1", "t-w1", "w1"]);
    // A mosque worker does not see other workers' tasks.
    const worker = { ...employee, employeeId: "w1" };
    expect(scopeRecords(worker, rows).some(r => r.id === "employee-2")).toBe(false);
    expect(
      scopeRecords(worker, [...rows, record("t-x", "task", { mosqueId: "m1", assigneeId: "w9" })]).some(
        r => r.id === "t-x"
      )
    ).toBe(false);
  });
  it("previews exactly an employee's scope, admin-only, writing only an audit entry", async () => {
    const rows = [
      record("w1", "employee", { data: { active: true, scope: "mosque", mosqueIds: ["m1"] } }),
      record("m1", "mosque"),
      record("m2", "mosque"),
      record("t1", "task", { mosqueId: "m1", assigneeId: "w1" }),
      record("t2", "task", { mosqueId: "m2", assigneeId: "w2" }),
      record("p1", "product", { data: { unit: "شدة" } }),
      record("b1", "balance", { mosqueId: "m1", data: { productId: "p1", quantity: 4 } }),
    ];
    const workerUser = { ...employee, id: 7, employeeId: "w1", openId: "w" };
    // Non-admins cannot preview.
    fakeDb(workerUser, rows);
    await expect(
      opsRouter.createCaller(ctx(workerUser)).previewAs({ employeeId: "w1" })
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    // Admin preview of an employee with a login account: same records as that login.
    const { writes } = fakeDb(admin, rows, [], call => (call === 1 ? [admin] : [workerUser]));
    const caller = opsRouter.createCaller(ctx(admin));
    const result = await caller.previewAs({ employeeId: "w1" });
    expect(result.snapshot.records.map(r => r.id)).toEqual(
      scopeRecords(workerUser, rows).map(r => r.id)
    );
    expect(result.snapshot.user).toMatchObject({ id: 7, role: "user", employeeId: "w1" });
    expect(result.snapshot.users).toEqual([]);
    expect(result.stock?.items).toEqual([
      { productId: "p1", name: "p1", unit: "شدة", quantity: 4 },
    ]);
    expect(writes).not.toHaveBeenCalled();
    // Starting a preview writes one audit row and nothing else.
    fakeDb(admin, rows, [], call => (call % 2 ? [admin] : [workerUser]));
    const second = fakeDb(admin, rows, [], call => (call % 2 ? [admin] : [workerUser]));
    await opsRouter.createCaller(ctx(admin)).previewAs({ employeeId: "w1", start: true });
    expect(second.writes).toHaveBeenCalledTimes(1);
    expect(second.writes.mock.calls[0][1]).toBe(opsAudit);
    // An employee without an account is previewed with an actor matching no real user.
    fakeDb(admin, rows, [], call => (call === 1 ? [admin] : []));
    const noAccount = await opsRouter.createCaller(ctx(admin)).previewAs({ employeeId: "w1" });
    expect(noAccount.snapshot.user.id).toBe(2 ** 31 - 1);
    fakeDb(admin, rows, [], () => [admin]);
    await expect(
      opsRouter.createCaller(ctx(admin)).previewAs({ employeeId: "m1" })
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
  it("gives a donor account only its institution's indicators, read-only", async () => {
    const donorUser = { ...employee, id: 9, employeeId: "d1", openId: "d" };
    const rows = [
      record("d1", "employee", {
        institutionId: "inst-a",
        data: { active: true, scope: "donor", supervisesAllMosques: true, mosqueIds: ["b1"] },
      }),
      record("inst-a", "institution"),
      record("inst-b", "institution"),
      record("a1", "mosque", { institutionId: "inst-a", data: { address: "حي أ" } }),
      record("b1", "mosque", { institutionId: "inst-b" }),
      record("w1", "employee", { data: { active: true, scope: "mosque", mosqueIds: ["a1"] } }),
      record("t1", "task", { mosqueId: "a1", assigneeId: "w1", status: "مكتمل" }),
      record("t2", "task", { mosqueId: "a1", assigneeId: "w1" }),
      record("r-open", "maintenance", {
        mosqueId: "a1",
        status: "جديد",
        data: { cost: 999, supplier: "secret", description: "تفاصيل", notes: "داخلي" },
      }),
      record("r-done", "maintenance", { mosqueId: "a1", status: "مكتمل", completedAt: today }),
      record("r-b", "maintenance", { mosqueId: "b1", status: "جديد" }),
      record("p1", "product", { data: { maxStock: 10, unit: "شدة", rate: 999, supplier: "secret" } }),
      record("p2", "product", { data: { unit: "علبة" } }),
      record("bal", "balance", { mosqueId: "a1", data: { productId: "p1", quantity: 5, notes: "داخلي" } }),
      record("bal-empty", "balance", { mosqueId: "a1", data: { productId: "p2", quantity: 0 } }),
      record("bal-b", "balance", { mosqueId: "b1", data: { productId: "p2", quantity: 7 } }),
      record("rep", "report"),
    ];
    // The snapshot holds only the donor's own profile and institution.
    expect(scopeRecords(donorUser, rows).map(r => r.id).sort()).toEqual(["d1", "inst-a"]);
    fakeDb(donorUser, rows);
    const dash = await opsRouter.createCaller(ctx(donorUser)).donorDashboard();
    expect(dash.institution).toEqual({ id: "inst-a", name: "inst-a", logoFileId: null });
    expect(dash.mosques.map(m => m.id)).toEqual(["a1"]);
    const [a1] = dash.mosques;
    expect(a1.indicators.tasks).toMatchObject({ done: 1, total: 2 });
    // In stock at this mosque only: product and quantity, nothing else.
    expect(a1.stock).toEqual([{ name: "p1", quantity: 5, unit: "شدة" }]);
    expect(a1.indicators.maintenance).toMatchObject({ total: 2, open: 1, done: 1 });
    expect(a1.openRequests).toEqual([
      { id: "r-open", name: "r-open", status: "جديد", priority: "عادي", date: today, completedAt: null },
    ]);
    expect(JSON.stringify(dash)).not.toMatch(/secret|999|تفاصيل|داخلي|r-b/);
    // Donors cannot write anything.
    const { writes } = fakeDb(donorUser, rows);
    await expect(
      opsRouter.createCaller(ctx(donorUser)).save({
        kind: "maintenance",
        name: "x",
        mosqueId: "a1",
        status: "جديد",
      })
    ).rejects.toThrow();
    expect(writes).not.toHaveBeenCalled();
    // Other accounts get FORBIDDEN from the donor endpoint.
    const workerUser = { ...employee, id: 7, employeeId: "w1", openId: "w" };
    for (const actor of [admin, workerUser]) {
      fakeDb(actor, rows);
      await expect(
        opsRouter.createCaller(ctx(actor)).donorDashboard()
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
    // An inactive donor profile loses access.
    fakeDb(donorUser, [{ ...rows[0], data: { active: false, scope: "donor" } }, ...rows.slice(1)]);
    await expect(
      opsRouter.createCaller(ctx(donorUser)).donorDashboard()
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
  describe("contractor accounts", () => {
    const contractorUser = { ...employee, id: 11, employeeId: "c1", openId: "c" };
    const rows = () => [
      record("c1", "employee", { data: { active: true, scope: "contractor" } }),
      record("c2", "employee", { data: { active: true, scope: "contractor" } }),
      record("w1", "employee", { data: { active: true, scope: "mosque", mosqueIds: ["m1"] } }),
      record("m1", "mosque", { data: { address: "حي أ", phone: "05", notes: "داخلي" } }),
      record("m2", "mosque"),
      record("r1", "maintenance", {
        mosqueId: "m1",
        status: "قيد الانتظار",
        assigneeId: "w1",
        data: {
          contractorId: "c1",
          description: "تسريب",
          images: ["f-defect"],
          cost: 900,
          supplier: "secret",
          notes: "ملاحظة داخلية",
          requester: "w1",
          materials: [{ name: "x", cost: 5 }],
        },
      }),
      record("r2", "maintenance", { mosqueId: "m2", status: "جديد", data: { contractorId: "c2" } }),
      record("r3", "maintenance", { mosqueId: "m1", status: "جديد" }),
      record("r-old", "maintenance", { mosqueId: "m1", data: { contractorId: "c1" }, archivedAt: today }),
    ];
    const file = (id: string, extra: Record<string, unknown> = {}) => ({
      id,
      recordId: "r1",
      mimeType: "image/jpeg",
      createdBy: contractorUser.id,
      ...extra,
    });
    it("sees only requests assigned to them, without costs or internal notes", () => {
      const scoped = scopeRecords(contractorUser, rows());
      expect(scoped.map(r => r.id).sort()).toEqual(["c1", "m1", "r1"]);
      const r1 = scoped.find(r => r.id === "r1")!;
      expect(r1.data).toEqual({ contractorId: "c1", description: "تسريب", images: ["f-defect"] });
      expect(r1.assigneeId).toBeNull();
      expect(scoped.find(r => r.id === "m1")!.data).toEqual({ address: "حي أ" });
    });
    it("cannot use generic writes or create requests", async () => {
      for (const input of [
        { id: "r1", kind: "maintenance" as const, name: "r1", status: "قيد الانتظار", data: { notes: "x" } },
        { kind: "maintenance" as const, name: "new", mosqueId: "m1", status: "جديد" },
      ]) {
        const { writes } = fakeDb(contractorUser, rows());
        await expect(opsRouter.createCaller(ctx(contractorUser)).save(input)).rejects.toMatchObject({
          code: "FORBIDDEN",
        });
        expect(writes).not.toHaveBeenCalled();
      }
    });
    const withWork = (work: Record<string, unknown> | null, status?: string) =>
      rows().map(r =>
        r.id === "r1"
          ? {
              ...r,
              ...(status ? { status } : {}),
              data: {
                ...r.data,
                ...(work
                  ? { contractorWork: { contractorId: "c1", assignedAt: today, progressUpdates: 0, progressPhotos: 0, ...work } }
                  : {}),
              },
            }
          : r
      );
    it("must accept (or reject with a reason) before working on a request", async () => {
      const caller = () => opsRouter.createCaller(ctx(contractorUser));
      // Assignments without an engagement record (made before this flow) await a decision.
      for (const work of [null, { decision: "pending" }]) {
        const db = fakeDb(contractorUser, withWork(work), [], undefined, undefined, [file("f1")]);
        await expect(
          caller().contractorUpdate({ id: "r1", action: "update", note: "بدأنا", imageIds: ["f1"] })
        ).rejects.toMatchObject({ code: "CONFLICT" });
        expect(db.writes).not.toHaveBeenCalled();
      }
      fakeDb(contractorUser, withWork(null));
      const accepted = (await caller().contractorRespond({ id: "r1", decision: "accept" })) as any;
      expect(accepted.data.contractorWork).toMatchObject({ contractorId: "c1", decision: "accepted" });
      expect(accepted.data.updates.at(-1).note).toContain("قبل");
      fakeDb(contractorUser, withWork({ decision: "accepted" }));
      await expect(caller().contractorRespond({ id: "r1", decision: "reject", reason: "x" })).rejects.toMatchObject({
        code: "CONFLICT",
      });
      fakeDb(contractorUser, withWork(null));
      await expect(caller().contractorRespond({ id: "r1", decision: "reject" })).rejects.toThrow("سبب");
      const { writes } = fakeDb(contractorUser, withWork(null));
      expect(await caller().contractorRespond({ id: "r1", decision: "reject", reason: "خارج تخصصنا" })).toEqual({
        rejected: true,
      });
      const saved = writes.mock.calls.find(c => c[1] === opsRecords)![2];
      expect(saved.data.contractorId).toBeUndefined();
      expect(saved.data.contractorWork).toBeUndefined();
      expect(saved.data.contractorRejection).toMatchObject({ contractorId: "c1", reason: "خارج تخصصنا" });
      // Other contractors and staff cannot respond.
      for (const actor of [admin, { ...employee, id: 7, employeeId: "w1", openId: "w" }]) {
        fakeDb(actor, withWork(null));
        await expect(
          opsRouter.createCaller(ctx(actor)).contractorRespond({ id: "r1", decision: "accept" })
        ).rejects.toMatchObject({ code: "FORBIDDEN" });
      }
    });
    it("posts updates with photos before it can report the work done", async () => {
      const caller = () => opsRouter.createCaller(ctx(contractorUser));
      let db = fakeDb(contractorUser, withWork({ decision: "accepted" }), [], undefined, undefined, [file("f1")]);
      const updated = await caller().contractorUpdate({ id: "r1", action: "update", note: "بدأنا", imageIds: ["f1"] });
      expect(updated.status).toBe("قيد الانتظار");
      expect(updated.data.contractorImages).toEqual(["f1"]);
      expect(updated.data.contractorWork).toMatchObject({ progressUpdates: 1, progressPhotos: 1 });
      expect(updated.data.cost).toBeUndefined();
      expect(db.writes.mock.calls.map(c => c[1])).toEqual([opsRecords, opsAudit]);
      // "Done" is refused until an update with photos was posted.
      for (const progress of [
        { progressUpdates: 0, progressPhotos: 0 },
        { progressUpdates: 2, progressPhotos: 0 },
      ]) {
        db = fakeDb(contractorUser, withWork({ decision: "accepted", ...progress }), [], undefined, undefined, [file("f3")]);
        await expect(
          caller().contractorUpdate({ id: "r1", action: "done", note: "تم", imageIds: ["f3"] })
        ).rejects.toMatchObject({ code: "CONFLICT" });
        expect(db.writes).not.toHaveBeenCalled();
      }
      const ready = { decision: "accepted", progressUpdates: 1, progressPhotos: 1 };
      fakeDb(contractorUser, withWork(ready));
      await expect(caller().contractorUpdate({ id: "r1", action: "done", note: "تم", imageIds: [] })).rejects.toThrow("صورة");
      for (const bad of [
        file("f2", { createdBy: 99 }),
        file("f2", { recordId: "r3" }),
        file("f2", { mimeType: "application/pdf" }),
      ]) {
        db = fakeDb(contractorUser, withWork(ready), [], undefined, undefined, [bad]);
        await expect(
          caller().contractorUpdate({ id: "r1", action: "done", note: "تم", imageIds: ["f2"] })
        ).rejects.toMatchObject({ code: "FORBIDDEN" });
        expect(db.writes).not.toHaveBeenCalled();
      }
      fakeDb(contractorUser, withWork(ready), [], undefined, undefined, [file("f3")]);
      const done = await caller().contractorUpdate({ id: "r1", action: "done", note: "تم الإصلاح", imageIds: ["f3"] });
      expect(done.status).toBe("مكتمل");
      expect(done.completedAt).toBeTruthy();
      expect(done.data.completionImages).toEqual(["f3"]);
      // Not assigned, archived, or closed requests are refused; so are non-contractors.
      for (const id of ["r2", "r3", "r-old"]) {
        fakeDb(contractorUser, withWork(ready));
        await expect(caller().contractorUpdate({ id, action: "update", note: "x", imageIds: [] })).rejects.toThrow();
      }
      fakeDb(contractorUser, withWork(ready, "مكتمل"));
      await expect(
        caller().contractorUpdate({ id: "r1", action: "update", note: "x", imageIds: [] })
      ).rejects.toMatchObject({ code: "CONFLICT" });
      const workerUser = { ...employee, id: 7, employeeId: "w1", openId: "w" };
      for (const actor of [admin, workerUser]) {
        fakeDb(actor, withWork(ready));
        await expect(
          opsRouter.createCaller(ctx(actor)).contractorUpdate({ id: "r1", action: "update", note: "x", imageIds: [] })
        ).rejects.toMatchObject({ code: "FORBIDDEN" });
      }
    });
    it("is assigned by the admin only, to an active contractor, on any open request", async () => {
      const workerUser = { ...employee, id: 7, employeeId: "w1", openId: "w" };
      fakeDb(workerUser, rows());
      await expect(
        opsRouter.createCaller(ctx(workerUser)).assignContractor({ id: "r3", contractorId: "c1" })
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
      const { writes } = fakeDb(admin, rows());
      const caller = opsRouter.createCaller(ctx(admin));
      const assigned = await caller.assignContractor({ id: "r3", contractorId: "c1" });
      expect(assigned.data).toMatchObject({
        contractorId: "c1",
        contractor: "c1",
        contractorWork: { contractorId: "c1", decision: "pending", progressUpdates: 0, progressPhotos: 0 },
      });
      expect(assigned.status).toBe("جديد");
      expect(assigned.data.history.at(-1).note).toContain("c1");
      expect(writes.mock.calls.map(c => c[1])).toEqual([opsRecords, opsAudit]);
      // Legacy imported statuses can be (re)assigned; unassigning clears the link.
      fakeDb(admin, rows());
      const cleared = await caller.assignContractor({ id: "r1", contractorId: null });
      expect(cleared.data.contractorId).toBeUndefined();
      expect(cleared.data.contractor).toBe("");
      for (const contractorId of ["w1", "m1", "missing"]) {
        fakeDb(admin, rows());
        await expect(caller.assignContractor({ id: "r3", contractorId })).rejects.toThrow("المقاول");
      }
      // The generic save cannot change the assignment.
      fakeDb(admin, rows());
      await expect(
        caller.save({ id: "r3", kind: "maintenance", name: "r3", data: { contractorId: "c1" } })
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
    });
    it("lets staff reference only their own uploads as request photos", async () => {
      const workerUser = { ...employee, id: 7, employeeId: "w1", openId: "w" };
      const own = [
        ...rows(),
        record("rw", "maintenance", { mosqueId: "m1", assigneeId: "w1", status: "جديد" }),
      ];
      const save = () =>
        opsRouter
          .createCaller(ctx(workerUser))
          .save({ id: "rw", kind: "maintenance", name: "rw", data: { images: ["fx"] } });
      for (const bad of [
        { createdBy: 99 },
        { recordId: "r1" },
        { mimeType: "application/pdf" },
      ]) {
        const { writes } = fakeDb(workerUser, own, [], undefined, undefined, [
          { id: "fx", recordId: "rw", mimeType: "image/jpeg", createdBy: 7, ...bad },
        ]);
        await expect(save()).rejects.toMatchObject({ code: "FORBIDDEN" });
        expect(writes).not.toHaveBeenCalled();
      }
      fakeDb(workerUser, own, [], undefined, undefined, [
        { id: "fx", recordId: "rw", mimeType: "image/jpeg", createdBy: 7 },
      ]);
      expect((await save()).data.images).toEqual(["fx"]);
    });
    it("tags contractor entries and flags them as unseen until the admin opens the request", async () => {
      const caller = () => opsRouter.createCaller(ctx(contractorUser));
      // Tags are stored for the admin; the contractor's own projection keeps only the note fields.
      const saved = (db: ReturnType<typeof fakeDb>) => db.writes.mock.calls.find(c => c[1] === opsRecords)![2];
      let first = fakeDb(contractorUser, withWork(null));
      await caller().contractorRespond({ id: "r1", decision: "accept" });
      const accepted = { data: saved(first).data };
      expect(accepted.data.updates.at(-1)).toMatchObject({
        source: "contractor",
        kind: "accept",
        contractorId: "c1",
        contractorName: "c1",
      });
      expect(accepted.data.contractorActivity).toMatchObject({ kind: "accept", contractorId: "c1" });
      first = fakeDb(contractorUser, withWork({ decision: "accepted" }), [], undefined, undefined, [file("f1")]);
      await caller().contractorUpdate({ id: "r1", action: "update", note: "بدأنا", imageIds: ["f1"] });
      const updated = { data: saved(first).data };
      expect(updated.data.updates.at(-1)).toMatchObject({ source: "contractor", kind: "update", images: ["f1"] });
      // Only the admin can clear the marker.
      fakeDb(contractorUser, withWork(null));
      await expect(caller().markContractorSeen({ id: "r1" })).rejects.toMatchObject({ code: "FORBIDDEN" });
      const activity = { at: "2026-12-01T10:00:00.000Z", kind: "update", contractorId: "c1", contractorName: "c1" };
      const withActivity = (seenAt?: string) =>
        rows().map(r =>
          r.id === "r1"
            ? { ...r, data: { ...r.data, contractorActivity: activity, ...(seenAt ? { contractorSeenAt: seenAt } : {}) } }
            : r
        );
      let db = fakeDb(admin, withActivity());
      await opsRouter.createCaller(ctx(admin)).markContractorSeen({ id: "r1" });
      const set = db.writes.mock.calls.find(c => c[1] === opsRecords)![2];
      expect(set.data.contractorSeenAt > activity.at).toBe(true);
      // "Last updated" is kept: opening a request is not a change to it.
      const original = withActivity().find(r => r.id === "r1")!;
      expect(new Date(set.updatedAt).toISOString()).toBe(new Date(original.updatedAt).toISOString());
      db = fakeDb(admin, withActivity("2026-12-02T00:00:00.000Z"));
      await opsRouter.createCaller(ctx(admin)).markContractorSeen({ id: "r1" });
      expect(db.writes).not.toHaveBeenCalled();
    });
    it("validates the contractor scope on the profile", async () => {
      fakeDb(admin, [record("inst-a", "institution"), record("m1", "mosque", { institutionId: "inst-a" })]);
      const saved = await opsRouter.createCaller(ctx(admin)).save({
        kind: "employee",
        name: "مقاول",
        institutionId: "inst-a",
        mosqueId: "m1",
        data: { active: true, scope: "contractor", supervisesAllMosques: true, mosqueIds: ["m1"] },
      });
      expect(saved).toMatchObject({ institutionId: null, mosqueId: null });
      expect(saved.data).toMatchObject({ scope: "contractor", supervisesAllMosques: false, mosqueIds: [], dailyTasks: [] });
    });
  });
  it("requires an institution for a donor account and gives it no mosque or daily tasks", async () => {
    fakeDb(admin, [record("inst-a", "institution"), record("m1", "mosque", { institutionId: "inst-a" })]);
    const caller = opsRouter.createCaller(ctx(admin));
    await expect(
      caller.save({ kind: "employee", name: "d", data: { active: true, scope: "donor" } })
    ).rejects.toThrow("المؤسسة");
    const donor = await caller.save({
      kind: "employee",
      name: "d",
      institutionId: "inst-a",
      mosqueId: "m1",
      data: {
        active: true,
        scope: "donor",
        supervisesAllMosques: true,
        mosqueIds: ["m1"],
        dailyTasks: [{ id: "x", name: "x", type: "متابعة مهام العمال", weekdays: [0] }],
      },
    });
    expect(donor.institutionId).toBe("inst-a");
    expect(donor.mosqueId).toBeNull();
    expect(donor.data).toMatchObject({ scope: "donor", supervisesAllMosques: false, mosqueIds: [], dailyTasks: [] });
  });
  it("validates recurring daily task templates on the employee profile", async () => {
    fakeDb(admin, []);
    const caller = opsRouter.createCaller(ctx(admin));
    const base = { active: true, scope: "all" };
    const tpl = { id: "t1", name: "متابعة مهام العمال", type: "متابعة مهام العمال", weekdays: [0, 1, 2, 3, 4] };
    const saved = await caller.save({ kind: "employee", name: "m", data: { ...base, dailyTasks: [tpl] } });
    expect(saved.data.dailyTasks).toHaveLength(1);
    for (const bad of [
      [{ ...tpl, type: "زيارة مسجد" }],
      [{ ...tpl, type: "زيارة ميدانية حسب الجدول" }],
      [{ ...tpl, weekdays: [] }],
      [{ ...tpl, weekdays: [7] }],
      [{ ...tpl, name: " " }],
      [tpl, { ...tpl }],
    ])
      await expect(
        caller.save({ kind: "employee", name: "m", data: { ...base, dailyTasks: bad } })
      ).rejects.toThrow();
  });
  it("enforces one mosque per worker, one institution per supervisor, all for the field monitor", async () => {
    fakeDb(admin, [
      record("inst-a", "institution"),
      record("m1", "mosque", { institutionId: "inst-a" }),
      record("m2", "mosque", { institutionId: "inst-a" }),
    ]);
    const caller = opsRouter.createCaller(ctx(admin));
    for (const mosqueIds of [[], ["m1", "m2"]])
      await expect(
        caller.save({
          kind: "employee",
          name: "w",
          data: { active: true, scope: "mosque", mosqueIds },
        })
      ).rejects.toThrow("مسجد واحد");
    const worker = await caller.save({
      kind: "employee",
      name: "w",
      data: {
        active: true,
        scope: "mosque",
        mosqueIds: ["m1"],
        supervisesAllMosques: true,
      },
    });
    expect(worker.mosqueId).toBe("m1");
    expect(worker.data.supervisesAllMosques).toBe(false);
    await expect(
      caller.save({
        kind: "employee",
        name: "s",
        data: { active: true, scope: "institution" },
      })
    ).rejects.toThrow("المؤسسة");
    const monitor = await caller.save({
      kind: "employee",
      name: "f",
      institutionId: "inst-a",
      data: { active: true, scope: "all", mosqueIds: ["m1"] },
    });
    expect(monitor.data.supervisesAllMosques).toBe(true);
    expect(monitor.data.mosqueIds).toEqual([]);
    expect(monitor.institutionId).toBeNull();
    await expect(
      caller.save({
        kind: "employee",
        name: "legacy",
        data: { active: true, mosqueIds: ["m1", "m2"] },
      })
    ).rejects.toThrow("مسجد واحد");
  });
  it("defaults the flag to false and grants no broad scope for missing, inactive, archived or mismatched profiles", async () => {
    const directory = [
      record("unassigned-m", "mosque"),
      record("unassigned-request", "maintenance", {
        mosqueId: "unassigned-m",
        assigneeId: "employee-3",
      }),
    ];
    const profile = record("employee-2", "employee", {
      data: { active: true },
    });
    for (const profiles of [
      [],
      [profile],
      [{ ...profile, data: { active: true, supervisesAllMosques: false } }],
      [{ ...profile, data: { active: true, supervisesAllMosques: "true" } }],
      [{ ...profile, data: { active: false, supervisesAllMosques: true } }],
      [{ ...profile, data: { supervisesAllMosques: true } }],
      [
        {
          ...profile,
          archivedAt: today,
          data: { active: true, supervisesAllMosques: true },
        },
      ],
      [
        {
          ...profile,
          id: "employee-3",
          data: { active: true, supervisesAllMosques: true },
        },
      ],
    ]) {
      const scoped = scopeRecords(employee, [...profiles, ...directory]);
      expect(
        scoped.some(r => r.kind === "mosque" || r.kind === "maintenance")
      ).toBe(false);
    }
    expect(employeeProjection(profile).data.supervisesAllMosques).toBe(false);
    const { writes } = fakeDb(employee, [profile, ...directory]);
    await expect(
      opsRouter.createCaller(ctx(employee)).save({
        id: profile.id,
        kind: "employee",
        name: profile.name,
        data: { supervisesAllMosques: true },
      })
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(writes).not.toHaveBeenCalled();
    fakeDb(admin);
    const caller = opsRouter.createCaller(ctx(admin));
    expect(
      (
        await caller.save({
          kind: "employee",
          name: "new",
          data: { active: true },
        })
      ).data.supervisesAllMosques
    ).toBe(false);
    await expect(
      caller.save({
        kind: "employee",
        name: "invalid",
        data: { supervisesAllMosques: "true" },
      })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
  it("does not expose unknown nested financial payloads", () => {
    const projected = employeeProjection(
      record("m", "maintenance", {
        data: {
          cost: 200,
          financial: { secret: true },
          quotes: [400],
          notes: "note",
          history: [{ status: "معتمد", note: "note", before: { cost: 200 } }],
        },
      })
    );
    expect(projected.data.cost).toBeUndefined();
    expect(projected.data.financial).toBeUndefined();
    expect(projected.data.history[0].before).toBeUndefined();
  });
  it("projects employee safe profile and task execution fields without financial fields", () => {
    expect(
      employeeProjection(
        record("employee-2", "employee", {
          data: {
            title: "مراقب",
            email: "employee@example.invalid",
            active: true,
            salary: 5000,
          },
        })
      ).data
    ).toEqual({
      title: "مراقب",
      email: "employee@example.invalid",
      active: true,
      supervisesAllMosques: false,
    });
    const data = {
      visitedMosqueIds: ["m"],
      newRequestIds: ["request"],
      requestedUpdates: "متابعة",
    };
    expect(
      employeeProjection(record("t", "task", { data: { ...data, cost: 100 } }))
        .data
    ).toEqual(data);
  });
  it("validates exact assigned visited mosques and pre-patch accessible request sets", () => {
    const task = record("task", "task", {
      mosqueId: "m1",
      assigneeId: employee.employeeId,
      data: { type: "زيارة مسجد", mosqueIds: ["m2"] },
    });
    const requestRows = [
      record("r1", "maintenance", { mosqueId: "m1" }),
      record("r2", "maintenance", { mosqueId: "m2" }),
      record("foreign", "maintenance", {
        mosqueId: "m3",
        createdBy: employee.id,
      }),
      record("hidden", "maintenance", {
        mosqueId: "m1",
        assigneeId: "employee-3",
      }),
      record("archived", "maintenance", { mosqueId: "m1", archivedAt: today }),
    ];
    const available = scopeRecords(employee, [task, ...requestRows]);
    expect(
      available.filter(r => r.kind === "maintenance").map(r => r.id)
    ).toEqual(["r1", "r2", "foreign", "archived"]);
    for (const visited of [[], ["m1"], ["m2"], ["m1", "m2"]])
      expect(() =>
        validateEmployeeOperationalPatch(
          task,
          {
            visitedMosqueIds: visited,
            newRequestIds: visited.map(id => (id === "m1" ? "r1" : "r2")),
            requestedUpdates: "متابعة",
          },
          available
        )
      ).not.toThrow();
    for (const patch of [
      { visitedMosqueIds: ["m3"] },
      { visitedMosqueIds: ["m1", "m1"] },
      { visitedMosqueIds: ["m1"], newRequestIds: ["r2"] },
      { newRequestIds: ["foreign"] },
      { newRequestIds: ["hidden"] },
      { newRequestIds: ["missing"] },
      { newRequestIds: ["archived"] },
      { newRequestIds: ["r1", "r1"] },
      { newRequestIds: [42] },
      { newRequestIds: "r1" },
      { newRequestIds: [" "] },
      { newRequestIds: ["x".repeat(65)] },
      { newRequestIds: Array.from({ length: 201 }, (_, i) => `r${i}`) },
      { requestedUpdates: { cost: 1 } },
      { requestedUpdates: "x".repeat(20001) },
      { mosqueIds: ["m3"] },
      { taskType: "مهام إدارية أخرى" },
      { cost: 100 },
    ])
      expect(() =>
        validateEmployeeOperationalPatch(task, patch, available)
      ).toThrow();
    const visit = record("visit", "visit", {
      mosqueId: "m1",
      data: { mosqueIds: ["m2"] },
    });
    expect(() =>
      validateEmployeeOperationalPatch(
        visit,
        {
          newRequestIds: ["r1", "r2"],
          requestedUpdates: "",
          observations: "مشاهدات",
          updateDate: today,
        },
        available
      )
    ).not.toThrow();
    for (const patch of [
      { newRequestIds: ["foreign"] },
      { observations: [] },
      { observations: "x".repeat(20001) },
      { updateDate: "2026-02-30" },
      { updateDate: null },
      { updateDate: "" },
      { visitedMosqueIds: ["m1"] },
    ])
      expect(() =>
        validateEmployeeOperationalPatch(visit, patch, available)
      ).toThrow();
  });
  it("keeps visited IDs optional and permits non-visit maintenance assignment links with an empty visited list", () => {
    const visitTask = record("t", "task", {
      mosqueId: "m",
      data: { type: "زيارة مسجد" },
    });
    const requests = [
      record("r", "maintenance", { mosqueId: "m" }),
      record("other", "maintenance", { mosqueId: "other-m" }),
    ];
    expect(() =>
      validateEmployeeOperationalPatch(
        visitTask,
        { newRequestIds: ["r"] },
        requests
      )
    ).not.toThrow();
    const task = record("t", "task", {
      data: { type: "تحديث طلبات الصيانة", maintenanceIds: ["r"] },
    });
    expect(() =>
      validateEmployeeOperationalPatch(
        task,
        { visitedMosqueIds: [], newRequestIds: ["r"] },
        requests
      )
    ).not.toThrow();
    expect(() =>
      validateEmployeeOperationalPatch(
        task,
        { visitedMosqueIds: [], newRequestIds: ["other"] },
        requests
      )
    ).toThrow();
  });
  it("saves task/visit form fields while rejecting foreign requests and assignment/cost patches", async () => {
    for (const kind of ["task", "visit"] as const) {
      const own = record("own", kind, {
        assigneeId: employee.employeeId,
        mosqueId: "m",
        data: { mosqueIds: ["m"] },
      });
      const fixtures = [
        own,
        record("m", "mosque"),
        record("employee-2", "employee"),
        record("request", "maintenance", { mosqueId: "m" }),
        record("foreign", "maintenance", {
          mosqueId: "other-m",
          createdBy: employee.id,
        }),
      ];
      const { writes } = fakeDb(employee, fixtures);
      const caller = opsRouter.createCaller(ctx(employee));
      const data = {
        newRequestIds: ["request"],
        requestedUpdates: "متابعة",
        ...(kind === "task"
          ? { visitedMosqueIds: ["m"] }
          : { observations: "مشاهدات", updateDate: today }),
      };
      const saved = await caller.save({
        id: own.id,
        kind,
        name: own.name,
        data,
      });
      expect(saved.data).toMatchObject(data);
      expect(
        writes.mock.calls.some(c => c[0] === "update" && c[1] === opsRecords)
      ).toBe(true);
      writes.mockClear();
      for (const patch of [
        { newRequestIds: ["foreign"] },
        { cost: 100 },
        { mosqueIds: ["other-m"] },
      ])
        await expect(
          caller.save({ id: own.id, kind, name: own.name, data: patch })
        ).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(
        caller.save({
          id: own.id,
          kind,
          name: own.name,
          assigneeId: "employee-3",
        })
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
      expect(writes).not.toHaveBeenCalled();
    }
  });
  it("rejects cross-employee task changes with no writes", async () => {
    const other = record("other", "task", { assigneeId: "employee-3" });
    const { writes } = fakeDb(employee, [other]);
    const caller = opsRouter.createCaller(ctx(employee));
    await expect(
      caller.save({
        id: "other",
        kind: "task",
        name: "other",
        data: { notes: "hack" },
      })
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(
      caller.completeTask({ id: "other", note: "hack" })
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(writes).not.toHaveBeenCalled();
  });
  it("rejects future task and previous task changes", async () => {
    for (const day of ["2099-01-01", "2026-01-01"]) {
      const own = record("own", "task", {
        assigneeId: employee.employeeId,
        dueDate: day,
      });
      const { writes } = fakeDb(employee, [own]);
      await expect(
        opsRouter
          .createCaller(ctx(employee))
          .completeTask({ id: "own", note: "note" })
      ).rejects.toThrow();
      expect(writes).not.toHaveBeenCalled();
    }
  });
  it("rejects generic writes of administrative types", async () => {
    for (const kind of [
      "institution",
      "employee",
      "mosque",
      "product",
      "balance",
      "supply",
      "movement",
      "report",
      "asset",
      "schedule",
    ] as const) {
      const { writes } = fakeDb(employee);
      await expect(
        opsRouter.createCaller(ctx(employee)).save({ kind, name: "x" })
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
      expect(writes).not.toHaveBeenCalled();
    }
  });
  it("rejects costing changes and reassignment on accessible maintenance", async () => {
    const own = record("own", "maintenance", {
      assigneeId: employee.employeeId,
      status: "جديد",
    });
    const { writes } = fakeDb(employee, [own]);
    const caller = opsRouter.createCaller(ctx(employee));
    await expect(
      caller.save({
        id: "own",
        kind: "maintenance",
        name: "own",
        data: { cost: 500 },
      })
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      caller.save({
        id: "own",
        kind: "maintenance",
        name: "own",
        assigneeId: "employee-3",
      })
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(writes).not.toHaveBeenCalled();
  });
  it("files and audit on inaccessible records are denied before data retrieval", async () => {
    fakeDb(employee, [record("other", "task", { assigneeId: "employee-3" })]);
    const caller = opsRouter.createCaller(ctx(employee));
    await expect(caller.files({ id: "other" })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    await expect(caller.audit({ id: "other" })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });
  it("only administrators can adjust inventory, settings, users, schedules or archive records", async () => {
    const { writes } = fakeDb(employee);
    const caller = opsRouter.createCaller(ctx(employee));
    await expect(
      caller.stockMove({
        mosqueId: "m",
        productId: "p",
        quantity: 1,
        type: "adjust",
        date: today,
      })
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(caller.settings({ patch: {} })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await expect(caller.remove({ id: "m" })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await expect(
      caller.generateVisits({ scheduleId: "s", from: today, to: today })
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(writes.mock.calls.some(c => c[1] === opsRecords)).toBe(false);
  });
  it("rejects deletion and editing of immutable stock movements", async () => {
    const movement = record("movement", "movement");
    const { writes } = fakeDb(admin, [movement]);
    const caller = opsRouter.createCaller(ctx(admin));
    await expect(caller.remove({ id: movement.id })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await expect(
      caller.save({ kind: "movement", name: "edited", id: movement.id })
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(writes).not.toHaveBeenCalled();
  });
  it("cannot fabricate migration or bootstrap settings", async () => {
    const { writes } = fakeDb(admin);
    const caller = opsRouter.createCaller(ctx(admin));
    for (const key of [
      "initialAdminHash",
      "initialAdminConsumed",
      "migration",
      "adminGate",
    ])
      await expect(
        caller.settings({ patch: { [key]: { status: "completed" } } })
      ).rejects.toThrow();
    expect(writes).not.toHaveBeenCalled();
  });
  it("cannot deactivate or demote the last active administrator", async () => {
    const { writes } = fakeDb(admin);
    const caller = opsRouter.createCaller(ctx(admin));
    await expect(
      caller.setUser({ id: admin.id, role: "user", active: false })
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(writes.mock.calls.some(c => c[1] === users)).toBe(false);
  });
});

describe("stock and workflow pure validation", () => {
  it("converts approved cartons explicitly and preserves base units", () => {
    expect(stockQuantity(2, "كرتون", { unit: "علبة", cartonFactor: 12 })).toBe(
      24
    );
    expect(stockQuantity(2, "جالون", { unit: "جالون", cartonFactor: 4 })).toBe(
      2
    );
    expect(() =>
      stockQuantity(2, "لتر", { unit: "جالون", cartonFactor: 4 })
    ).toThrow();
    expect(() => stockQuantity(2, "كرتون", { unit: "علبة" })).toThrow();
    expect(() => stockQuantity(Infinity, undefined, {})).toThrow();
  });
  it("prohibits negative stock and invalid supply/issue quantities", () => {
    expect(nextStockBalance(10, 2, "supply")).toBe(12);
    expect(nextStockBalance(10, 2, "issue")).toBe(8);
    expect(() => nextStockBalance(10, 11, "issue")).toThrow();
    expect(() => nextStockBalance(10, -11, "adjust")).toThrow();
    expect(() => nextStockBalance(10, -2, "supply")).toThrow();
    expect(() => nextStockBalance(10, Infinity, "adjust")).toThrow();
    expect(() => nextStockBalance(10, NaN, "adjust")).toThrow();
  });
  it("adjusts to absolute targets, including zero, and rejects negative targets", () => {
    expect(nextStockBalance(10, 3, "adjust")).toBe(3);
    expect(nextStockBalance(10, 0, "adjust")).toBe(0);
    expect(() => nextStockBalance(10, -1, "adjust")).toThrow();
  });
  it("generic balance target save records accurate movement and limits-only save records none", async () => {
    const balance = {
      ...record("b", "balance", {
        mosqueId: "m",
        institutionId: "i",
        data: { productId: "p", unit: "علبة", quantity: 10 },
      }),
      uniqueKey: "balance:m:p",
    };
    const fixtures = [
      balance,
      record("i", "institution"),
      record("m", "mosque", { institutionId: "i" }),
      record("p", "product", { data: { unit: "علبة", cartonFactor: 12 } }),
    ];
    for (const target of [3, 0]) {
      const { writes } = fakeDb(admin, fixtures);
      const saved = await opsRouter.createCaller(ctx(admin)).save({
        id: "b",
        kind: "balance",
        name: "b",
        data: { quantity: target },
      });
      expect(saved.data.quantity).toBe(target);
      const movement = writes.mock.calls.find(
        c =>
          c[0] === "insert" && c[1] === opsRecords && c[2].kind === "movement"
      )?.[2];
      expect(movement.data).toMatchObject({
        type: "adjust",
        quantity: target,
        inputQuantity: target,
        before: 10,
        after: target,
      });
    }
    const { writes } = fakeDb(admin, fixtures);
    const saved = await opsRouter.createCaller(ctx(admin)).save({
      id: "b",
      kind: "balance",
      name: "b",
      data: { maxStock: 30, alertAt: 5 },
    });
    expect(saved.data).toMatchObject({
      quantity: 10,
      maxStock: 30,
      alertAt: 5,
    });
    expect(
      writes.mock.calls.filter(c => c[0] === "insert" && c[1] === opsRecords)
    ).toEqual([]);
    expect(saved.data.lastAdjustment).toBeUndefined();
    expect(
      writes.mock.calls.find(c => c[0] === "update" && c[1] === opsRecords)?.[2]
    ).not.toHaveProperty("uniqueKey");
  });
  it("converts a carton adjustment target once and preserves movement input and base quantity", async () => {
    fakeDb(admin, [
      record("m", "mosque"),
      record("p", "product", { data: { unit: "علبة", cartonFactor: 12 } }),
      {
        ...record("b", "balance", {
          mosqueId: "m",
          data: { productId: "p", unit: "علبة", quantity: 10 },
        }),
        uniqueKey: "balance:m:p",
      },
    ]);
    const { balance, movement } = await opsRouter
      .createCaller(ctx(admin))
      .stockMove({
        mosqueId: "m",
        productId: "p",
        quantity: 2,
        unit: "كرتون",
        type: "adjust",
        date: today,
      });
    expect(balance.data.quantity).toBe(24);
    expect(movement.data).toMatchObject({
      quantity: 24,
      inputQuantity: 2,
      inputUnit: "كرتون",
      before: 10,
      after: 24,
    });
  });
  it("requires a fresh explicit factor for every unit change and retains the note requirement", async () => {
    const product = record("p", "product", {
      data: {
        unit: "علبة",
        unitConversionFactor: 2,
        unitChangeNote: "تحويل سابق",
      },
    });
    const balance = {
      ...record("b", "balance", {
        mosqueId: "m",
        data: { productId: "p", unit: "علبة", quantity: 10 },
      }),
      uniqueKey: "balance:m:p",
    };
    for (const fixtures of [[product], [product, balance]]) {
      const { writes } = fakeDb(admin, fixtures);
      await expect(
        opsRouter
          .createCaller(ctx(admin))
          .save({ id: "p", kind: "product", name: "p", data: { unit: "وحدة" } })
      ).rejects.toMatchObject({ code: "CONFLICT" });
      expect(writes.mock.calls.filter(c => c[1] === opsRecords)).toEqual([]);
    }
    const { writes } = fakeDb(admin, [product, balance]);
    const saved = await opsRouter.createCaller(ctx(admin)).save({
      id: "p",
      kind: "product",
      name: "p",
      data: {
        unit: "وحدة",
        unitConversionFactor: 3,
        unitChangeNote: "تحويل جديد",
      },
    });
    expect(saved.data.unitHistory.at(-1).factor).toBe(3);
    expect(
      writes.mock.calls.find(
        c =>
          c[0] === "update" &&
          c[1] === opsRecords &&
          c[2].data.productId === "p"
      )?.[2].data
    ).toMatchObject({ quantity: 30, unit: "وحدة" });
    fakeDb(admin, [record("p", "product", { data: { unit: "علبة" } })]);
    await expect(
      opsRouter.createCaller(ctx(admin)).save({
        id: "p",
        kind: "product",
        name: "p",
        data: { unit: "وحدة", unitConversionFactor: 3 },
      })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
  it("generates visit tasks with both type fields and preserves schedule natural keys", async () => {
    const schedule = record("s", "schedule", {
      status: "معتمد",
      assigneeId: employee.employeeId,
      mosqueId: "m",
      data: { recurrence: "daily" },
    });
    const { writes } = fakeDb(admin, [
      schedule,
      record("m", "mosque"),
      record("employee-2", "employee"),
    ]);
    const result = await opsRouter.createCaller(ctx(admin)).generateVisits({
      scheduleId: "s",
      from: today,
      to: today,
    });
    expect(result).toEqual({ created: 1 });
    const inserts = writes.mock.calls
      .filter(c => c[0] === "insert" && c[1] === opsRecords)
      .map(c => c[2]);
    expect(inserts.find(r => r.kind === "task")).toMatchObject({
      uniqueKey: `schedule-task:s:${today}`,
      data: { type: "زيارة مسجد", taskType: "زيارة مسجد" },
    });
    expect(inserts.find(r => r.kind === "task")?.name).toBe(
      visitTaskName(["m"])
    );
    expect(visitTaskName(["جامع أ", "مسجد ب"])).toBe(
      "زيارة ميدانية لجامع أ ومسجد ب، وتعبئة المحضر"
    );
    expect(inserts.find(r => r.kind === "visit")?.uniqueKey).toBe(
      `schedule-visit:s:${today}:m`
    );
    expect(
      writes.mock.calls.find(c => c[0] === "update" && c[1] === opsRecords)?.[2]
    ).not.toHaveProperty("uniqueKey");
  });
  it("request stages: admin picks any stage, staff change nothing, completion needs a photo", () => {
    expect(MAINTENANCE_STAGES).toEqual([
      "جديد", "قيد المعاينة", "قيد التسعير", "انتظار رد المؤسسة", "قيد التنفيذ", "مكتمل", "متأخر", "ملغي",
    ]);
    const move = (from: string, to: string, admin = true, proof = 0) => () =>
      validateMaintenanceTransition(from, to, admin, false, undefined, proof);
    expect(move("جديد", "قيد التنفيذ", false)).toThrow("لمسؤول التشغيل فقط");
    for (const [from, to] of [
      ["جديد", "قيد المعاينة"],
      ["قيد المعاينة", "قيد التسعير"],
      ["قيد التسعير", "انتظار رد المؤسسة"],
      ["انتظار رد المؤسسة", "قيد التنفيذ"],
      ["قيد التنفيذ", "جديد"],
      ["قيد التنفيذ", "متأخر"],
      ["متأخر", "ملغي"],
      ["ملغي", "جديد"],
      // Older statuses move into the new stages, never back into older ones.
      ["قيد الانتظار", "قيد التنفيذ"],
    ])
      expect(move(from, to)).not.toThrow();
    for (const old of ["مقبول", "بانتظار التمويل", "تمت المراجعة", "مرفوض"])
      expect(move("جديد", old, true, 1)).toThrow("مرحلة صيانة غير صحيحة");
    expect(move("قيد التنفيذ", "مكتمل")).toThrow("صور إنجاز");
    expect(move("قيد التنفيذ", "مكتمل", true, 1)).not.toThrow();
    // Every older status maps onto a current stage.
    for (const stage of Object.values(LEGACY_MAINTENANCE_STATUS_MAP))
      expect(MAINTENANCE_STAGES).toContain(stage);
  });
  it("suggests the stage that follows, pricing going to the institution first", () => {
    const next = nextMaintenanceStage;
    expect(next("جديد")).toBe("قيد المعاينة");
    expect(next("قيد المعاينة")).toBe("قيد التسعير");
    expect(next("قيد التسعير")).toBe("انتظار رد المؤسسة");
    expect(next("انتظار رد المؤسسة")).toBe("قيد التنفيذ");
    expect(next("قيد التنفيذ")).toBe("مكتمل");
    expect(next("متأخر")).toBe("قيد التنفيذ");
    expect(next("مكتمل")).toBeUndefined();
    expect(next("ملغي")).toBeUndefined();
  });
  describe("status permission granted to an employee (owner decision 2026-12-27)", () => {
    const file = (createdBy: number, id = "f1") => ({ id, recordId: "r1", mimeType: "image/jpeg", createdBy });
    const setup = (status: string, granted: boolean, files: any[] = [], data = {}) =>
      fakeDb(
        employee,
        [
          record("m1", "mosque"),
          record(employee.employeeId!, "employee", {
            data: { active: true, scope: "all", supervisesAllMosques: true, maintenanceStatus: granted },
          }),
          record("r1", "maintenance", { status, mosqueId: "m1", data }),
        ],
        [],
        undefined,
        undefined,
        files
      );
    const move = (status: string, data?: Record<string, any>) =>
      opsRouter.createCaller(ctx(employee)).transition({ id: "r1", status, note: "تحديث", data });
    it("moves a request and records who did it; refused without the grant", async () => {
      const { writes } = setup("قيد التسعير", true);
      const moved = await move("قيد التنفيذ");
      expect(moved.status).toBe("قيد التنفيذ");
      const row = writes.mock.calls.find(c => c[1] === opsRecords)![2];
      expect(row.data.history.at(-1)).toMatchObject({ status: "قيد التنفيذ", actorId: employee.id });
      const denied = setup("قيد التسعير", false);
      await expect(move("قيد التنفيذ")).rejects.toMatchObject({ code: "FORBIDDEN" });
      expect(denied.writes).not.toHaveBeenCalled();
    });
    it("leaves cancelling and reopening a cancelled request to the admin", async () => {
      for (const [from, to] of [
        ["جديد", "ملغي"],
        ["ملغي", "جديد"],
        ["مرفوض", "جديد"],
      ]) {
        setup(from, true);
        await expect(move(to)).rejects.toThrow("لمسؤول التشغيل فقط");
      }
    });
    it("completes only with a photo of their own or one already shown on the request", async () => {
      setup("قيد التنفيذ", true);
      await expect(move("مكتمل")).rejects.toThrow("صور إنجاز");
      setup("قيد التنفيذ", true, [file(employee.id)]);
      expect((await move("مكتمل", { completionImages: ["f1"] })).status).toBe("مكتمل");
      setup("قيد التنفيذ", true, [file(99)], { contractorImages: ["f1"] });
      expect((await move("مكتمل", { completionImages: ["f1"] })).status).toBe("مكتمل");
      setup("قيد التنفيذ", true, [file(99)]);
      await expect(move("مكتمل", { completionImages: ["f1"] })).rejects.toThrow("صورة غير صالحة");
    });
  });
  describe("delete permission granted to an employee (owner decision 2026-12-30)", () => {
    const setup = (data: Record<string, any>) =>
      fakeDb(employee, [
        record("m1", "mosque"),
        record(employee.employeeId!, "employee", {
          data: { active: true, scope: "all", supervisesAllMosques: true, ...data },
        }),
        record("r1", "maintenance", { status: "جديد", mosqueId: "m1" }),
        record("t1", "task", { status: "مطلوب", mosqueId: "m1", assigneeId: employee.employeeId }),
      ]);
    const remove = (id: string) => opsRouter.createCaller(ctx(employee)).remove({ id });
    it("archives a maintenance request and records who did it", async () => {
      const { writes } = setup({ maintenanceDelete: true });
      await expect(remove("r1")).resolves.toEqual({ success: true });
      expect(writes.mock.calls.find(c => c[1] === opsRecords)![2].archivedAt).toBeTruthy();
      expect(writes.mock.calls.some(c => c[2]?.action === "archive" && c[2]?.recordId === "r1")).toBe(true);
    });
    it("is refused without the grant, to read-only scopes and for other records", async () => {
      for (const [data, id] of [
        [{}, "r1"],
        [{ maintenanceStatus: true }, "r1"],
        [{ maintenanceDelete: true, active: false }, "r1"],
        [{ maintenanceDelete: true, scope: "contractor" }, "r1"],
        [{ maintenanceDelete: true }, "t1"],
      ] as const) {
        const { writes } = setup(data);
        await expect(remove(id)).rejects.toMatchObject({ code: "FORBIDDEN" });
        expect(writes).not.toHaveBeenCalled();
      }
    });
  });
  it("shows an institution its requests per stage and its own wallet only", async () => {
    const donorUser = { ...employee, id: 9, employeeId: "d1", openId: "d" };
    const year = new Date(Date.now() + 3 * 3600e3).getUTCFullYear();
    const money = (id: string, kind: "funding" | "expense", institutionId: string, amount: number, date: string, status = "مدونة") =>
      record(id, kind, { institutionId, status, date, data: { amount, vendor: "مورد سري" } });
    fakeDb(donorUser, [
      record("d1", "employee", { institutionId: "inst-a", data: { active: true, scope: "donor" } }),
      record("inst-a", "institution"),
      record("inst-b", "institution"),
      record("a1", "mosque", { institutionId: "inst-a" }),
      record("b1", "mosque", { institutionId: "inst-b" }),
      record("q1", "maintenance", { mosqueId: "a1", status: "جديد" }),
      record("q2", "maintenance", { mosqueId: "a1", status: "انتظار رد المؤسسة" }),
      record("q3", "maintenance", { mosqueId: "a1", status: "تمت المراجعة" }),
      record("q4", "maintenance", { mosqueId: "a1", status: "ملغي" }),
      record("q5", "maintenance", { mosqueId: "b1", status: "جديد" }),
      money("f1", "funding", "inst-a", 1000, `${year - 1}-01-05`),
      money("x1", "expense", "inst-a", 100.25, `${year}-01-05`),
      money("x2", "expense", "inst-a", 50, `${year - 1}-12-05`),
      money("x3", "expense", "inst-a", 70, `${year}-01-05`, "بانتظار الفاتورة"),
      money("x4", "expense", "inst-b", 999, `${year}-01-05`),
    ]);
    const dash = await opsRouter.createCaller(ctx(donorUser)).donorDashboard();
    expect(Object.fromEntries(dash.stages.map(s => [s.status, s.count]))).toEqual({
      جديد: 1, "قيد المعاينة": 0, "قيد التسعير": 0, "انتظار رد المؤسسة": 1, "قيد التنفيذ": 0, مكتمل: 1, متأخر: 0, ملغي: 1,
    });
    expect(dash.wallet).toEqual({ remaining: 849.75, year: String(year), yearSpent: 100.25 });
    expect(JSON.stringify(dash)).not.toContain("مورد سري");
  });
  it("a submitted visit report marks the visit «منفذة» once, keeping its history", () => {
    const actor = { id: 7, name: "مراقب" };
    const done = visitDoneColumns(
      { status: "مجدولة", completedAt: null, data: { history: [{ status: "مجدولة" }] } },
      actor,
      "رفع المحضر"
    );
    expect(done?.status).toBe("منفذة");
    expect(done?.completedAt).toBeInstanceOf(Date);
    expect(done?.data.history).toHaveLength(2);
    expect(done?.data.history[1]).toMatchObject({ status: "منفذة", actorId: 7 });
    expect(
      visitDoneColumns({ status: "منفذة", completedAt: null, data: {} }, actor, "x")
    ).toBeNull();
    expect(
      visitDoneColumns({ status: "مجدولة", completedAt: new Date(), data: {} }, actor, "x")
    ).toBeNull();
  });
  it("report items ticked «رفع طلب صيانة» become «جديد» requests on approval", () => {
    const report: any = {
      status: "معتمد",
      absentSections: ["ww"],
      checks: {
        mh1: { rating: "يوجد", note: " المكيف لا يعمل ", images: ["p1"], maintenance: true },
        mh9: { rating: "يوجد", note: "لمبة", images: ["p2"] },
        mw10: { rating: "لا يوجد", maintenance: true },
        ww1: { rating: "يوجد", note: "x", images: ["p3"], maintenance: true },
        yd12: { rating: "يوجد", note: "السماعة", images: ["p4"], maintenance: true },
      },
    };
    expect(maintenanceItems(report).map(i => i.item.key)).toEqual(["mh1", "yd12"]);
    expect(maintenanceCategoryOf("تشغيل جميع وحدات التكييف")).toEqual({
      type: "تكييف",
      subType: "المكيف لا يبرد",
    });
    expect(maintenanceCategoryOf("خلو المكيفات من تسريب المياه").subType).toBe(
      "تسريب ماء من المكيف"
    );
    expect(maintenanceCategoryOf("ضبط الساعات ولوحة مواقيت الصلاة").type).toBe("أخرى");
    let n = 0;
    const rows = visitMaintenanceRequests(
      report,
      { id: "v1", mosqueId: "m1", assigneeId: "e1" },
      {
        institutionId: "i1",
        requester: "المراقب",
        actor: { id: 1, name: "المدير" },
        at: "2026-12-15T10:00:00.000Z",
        date: "2026-12-15",
        newId: () => `r${++n}`,
        photosOf: k => [`copy-${k}`],
      }
    );
    expect(rows).toHaveLength(2);
    expect(rows[0].row).toMatchObject({
      id: "r1",
      kind: "maintenance",
      status: "جديد",
      mosqueId: "m1",
      institutionId: "i1",
      uniqueKey: "visit-report:v1:mh1",
      name: "تكييف — تشغيل جميع وحدات التكييف",
    });
    expect(rows[0].row.data).toMatchObject({
      type: "تكييف",
      description: "فحص مصلى الرجال — تشغيل جميع وحدات التكييف: المكيف لا يعمل",
      images: ["copy-mh1"],
      visitId: "v1",
      requester: "المراقب",
    });
    expect(rows[1].row.data.type).toBe("صوتيات");
    expect(checkVisitReport({ ...report, checks: { mh1: { rating: "يوجد", maintenance: "yes" } } }))
      .toContain("رفع طلب صيانة");
    expect(checkVisitReport({ status: "مسودة", checks: {}, maintenanceRequestIds: { zz: "r1" } }))
      .toContain("طلبات الصيانة");
  });
  it("the visit task completes only when all its visits are done", () => {
    const actor = { id: 7, name: "مراقب" };
    const task = { status: "مطلوب", completedAt: null, data: {} };
    const v = (status: string, mosqueId: string, archived = false) => ({
      status,
      mosqueId,
      completedAt: null,
      archivedAt: archived ? new Date() : null,
    });
    expect(
      taskDoneColumns(task, [v("منفذة", "a"), v("مجدولة", "b")], actor, "n")
    ).toBeNull();
    const done = taskDoneColumns(
      task,
      [v("منفذة", "a"), v("منفذة", "b"), v("مجدولة", "c", true)],
      actor,
      "n"
    );
    expect(done?.status).toBe("مكتمل");
    expect(done?.data.visitedMosqueIds).toEqual(["a", "b"]);
    expect(taskDoneColumns(task, [], actor, "n")).toBeNull();
    expect(
      taskDoneColumns({ ...task, status: "مكتمل" }, [v("منفذة", "a")], actor, "n")
    ).toBeNull();
  });
  it("emergency parallel flow still requires admin approval and a reason", () => {
    expect(() =>
      validateMaintenanceTransition(
        "جديد",
        "قيد التنفيذ",
        true,
        true,
        "تسرب خطر",
        0
      )
    ).not.toThrow();
    expect(() =>
      validateMaintenanceTransition("جديد", "قيد التنفيذ", true, true, "", 0)
    ).toThrow();
    expect(() =>
      validateMaintenanceTransition(
        "جديد",
        "قيد التنفيذ",
        false,
        true,
        "سبب",
        0
      )
    ).toThrow();
  });
  it("strictly validates actual ISO dates, including leap dates", () => {
    expect(isIsoDate("2024-02-29")).toBe(true);
    for (const x of [
      "2023-02-29",
      "2026-02-31",
      "26/11/2026",
      "2026-1-01",
      "invalid",
      "2026-11-26T00:00:00Z",
    ])
      expect(isIsoDate(x)).toBe(false);
  });
  it("maps row dates to strings and omits internal natural keys", () => {
    const r = record("x", "task");
    const result = serializeRecord({
      ...r,
      createdBy: null,
      uniqueKey: "secret",
      createdAt: new Date(r.createdAt),
      updatedAt: new Date(r.updatedAt),
      completedAt: new Date(r.createdAt),
      archivedAt: null,
    });
    expect(typeof result.createdAt).toBe("string");
    expect(result.completedAt).toBe(r.createdAt);
    expect(result.createdBy).toBe(0);
    expect(result).not.toHaveProperty("uniqueKey");
  });
});

describe("authoritative asset natural keys", () => {
  const links = [
    record("i", "institution"),
    record("j", "institution"),
    record("m", "mosque", { institutionId: "i" }),
  ];
  const asset = record("asset", "asset", {
    mosqueId: "m",
    institutionId: "i",
    data: { assetCode: " AC-01 " },
  });
  it("normalizes asset codes and rejects missing, malformed, or overlong codes", () => {
    expect(assetUniqueKey(" AC-01 ")).toBe("asset:ac-01");
    expect(assetUniqueKey("ac-01")).toBe(assetUniqueKey(" AC-01 "));
    for (const code of [null, 1, "", "  ", "a\u0000b", "a".repeat(186)])
      expect(() => assetUniqueKey(code)).toThrow();
    expect(assetUniqueKey("a".repeat(185)).length).toBe(191);
  });
  it("persists derived keys on inserts, code updates, and archive without releasing archived codes", async () => {
    let { writes } = fakeDb(admin, links);
    await opsRouter.createCaller(ctx(admin)).save({
      kind: "asset",
      name: "asset",
      mosqueId: "m",
      institutionId: "i",
      data: { assetCode: " AC-01 " },
    });
    expect(
      writes.mock.calls.find(c => c[0] === "insert" && c[1] === opsRecords)?.[2]
        .uniqueKey
    ).toBe("asset:ac-01");
    ({ writes } = fakeDb(admin, [asset, ...links]));
    await opsRouter.createCaller(ctx(admin)).save({
      id: asset.id,
      kind: "asset",
      name: asset.name,
      data: { assetCode: " AC-02 " },
    });
    expect(
      writes.mock.calls.find(c => c[0] === "update" && c[1] === opsRecords)?.[2]
        .uniqueKey
    ).toBe("asset:ac-02");
    ({ writes } = fakeDb(admin, [asset, ...links]));
    await opsRouter.createCaller(ctx(admin)).remove({ id: asset.id });
    expect(
      writes.mock.calls.find(c => c[0] === "update" && c[1] === opsRecords)?.[2]
    ).toMatchObject({ uniqueKey: "asset:ac-01", archivedAt: expect.any(Date) });
  });
  it("translates UNIQUE constraint races on inserts and updates to a friendly conflict", async () => {
    for (const id of [undefined, asset.id]) {
      const { writes } = fakeDb(
        admin,
        [asset, ...links],
        [],
        undefined,
        (_op, table, values) =>
          table === opsRecords && values.uniqueKey === "asset:ac-02"
            ? { cause: { code: "ER_DUP_ENTRY", errno: 1062 } }
            : undefined
      );
      await expect(
        opsRouter.createCaller(ctx(admin)).save({
          id,
          kind: "asset",
          name: "asset",
          mosqueId: "m",
          institutionId: "i",
          data: { assetCode: "AC-02" },
        })
      ).rejects.toMatchObject({
        code: "CONFLICT",
        message: expect.stringContaining("الرقم التعريفي مستخدم"),
      });
      expect(writes.mock.calls.filter(c => c[1] === opsAudit)).toEqual([]);
    }
  });
  it("rejects inconsistent current institution/mosque links and incomplete asset links", async () => {
    for (const input of [
      { id: asset.id, institutionId: "j" },
      { id: asset.id, mosqueId: null },
      { institutionId: "i" },
    ]) {
      const { writes } = fakeDb(admin, [asset, ...links]);
      await expect(
        opsRouter.createCaller(ctx(admin)).save({
          ...input,
          kind: "asset",
          name: "asset",
          data: { assetCode: "AC-01" },
        })
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });
      expect(writes).not.toHaveBeenCalled();
    }
  });
});

describe("task and linked visit integrity", () => {
  const task = record("t", "task", {
    mosqueId: "m1",
    assigneeId: employee.employeeId,
    data: {
      type: "زيارة مسجد",
      taskType: "زيارة مسجد",
      mosqueIds: ["m2"],
      visitedMosqueIds: ["m1", "m2"],
      visitIds: ["v1", "v2"],
    },
  });
  const visits = ["m1", "m2"].map((mosqueId, i) =>
    record(`v${i + 1}`, "visit", {
      mosqueId,
      assigneeId: employee.employeeId,
      status: "مجدولة",
      data: {
        taskId: "t",
        mosqueIds: [mosqueId],
        notes: `ملاحظة خاصة ${i + 1}`,
        observations: "مشاهدات",
        newRequestIds: [],
        requestedUpdates: "متابعة",
      },
    })
  );
  const directory = [
    record("m1", "mosque"),
    record("m2", "mosque"),
    record("m3", "mosque"),
    record("employee-2", "employee"),
    record("employee-3", "employee"),
  ];
  it("validates complete stored coverage and exact linked visit assignment/date/scope before completion", () => {
    expect(() => validateVisitTaskCompletion(task, visits)).not.toThrow();
    for (const visitedMosqueIds of [
      [],
      ["m1"],
      ["m1", "m2", "m3"],
      ["m1", "m1", "m2"],
    ])
      expect(() =>
        validateVisitTaskCompletion(
          { ...task, data: { ...task.data, visitedMosqueIds } },
          visits
        )
      ).toThrow();
    for (const invalid of [
      { ...visits[0], assigneeId: "employee-3" },
      { ...visits[0], date: "2026-01-01" },
      { ...visits[0], dueDate: "2026-01-01" },
      { ...visits[0], mosqueId: "m3" },
      { ...visits[0], archivedAt: "2026-01-01T00:00:00Z" },
      { ...visits[0], data: { ...visits[0].data, mosqueIds: ["m3"] } },
      { ...visits[0], data: { ...visits[0].data, taskId: "other" } },
    ])
      expect(() =>
        validateVisitTaskCompletion(task, [invalid, visits[1]])
      ).toThrow();
    expect(() => validateVisitTaskCompletion(task, [visits[0]])).toThrow();
    expect(() =>
      validateVisitTaskCompletion(
        { ...task, data: { ...task.data, type: "مهام إدارية أخرى" } },
        visits
      )
    ).toThrow();
  });
  it("prohibits reassignment/date/scope/type edits for tasks with linked visits but allows notes", async () => {
    const caller = opsRouter.createCaller(ctx(admin));
    for (const patch of [
      { assigneeId: "employee-3" },
      { date: "2026-01-01" },
      { dueDate: "2026-01-01" },
      { mosqueId: "m3" },
      { data: { mosqueIds: ["m3"] } },
      { data: { type: "مهام إدارية أخرى", taskType: "مهام إدارية أخرى" } },
    ]) {
      const { writes } = fakeDb(admin, [task, ...visits, ...directory]);
      await expect(
        caller.save({ id: task.id, kind: "task", name: task.name, ...patch })
      ).rejects.toMatchObject({ code: "CONFLICT" });
      expect(writes).not.toHaveBeenCalled();
    }
    const { writes } = fakeDb(admin, [task, ...visits, ...directory]);
    expect(
      (
        await caller.save({
          id: task.id,
          kind: "task",
          name: task.name,
          data: { notes: "ملاحظات جديدة", mosqueIds: ["m2"] },
        })
      ).data.notes
    ).toBe("ملاحظات جديدة");
    expect(
      writes.mock.calls.filter(c => c[0] === "update" && c[1] === opsRecords)
    ).toHaveLength(1);
  });
  it("rejects API completion without coverage and inconsistent visits without writes", async () => {
    for (const actor of [employee, admin]) {
      for (const fixtures of [
        [{ ...task, data: { ...task.data, visitedMosqueIds: [] } }, ...visits],
        [task, { ...visits[0], assigneeId: "employee-3" }, visits[1]],
        [task, { ...visits[0], archivedAt: "2026-01-01T00:00:00Z" }, visits[1]],
      ]) {
        const { writes } = fakeDb(actor, [...fixtures, ...directory]);
        await expect(
          opsRouter
            .createCaller(ctx(actor))
            .completeTask({ id: task.id, note: "إنجاز" })
        ).rejects.toThrow();
        expect(writes).not.toHaveBeenCalled();
      }
    }
    const { writes } = fakeDb(admin, [
      { ...task, data: { ...task.data, visitedMosqueIds: [] } },
      ...visits,
      ...directory,
    ]);
    await expect(
      opsRouter
        .createCaller(ctx(admin))
        .save({
          id: task.id,
          kind: "task",
          name: task.name,
          status: "مكتمل",
          data: { notes: "إنجاز" },
        })
    ).rejects.toThrow();
    expect(writes).not.toHaveBeenCalled();
  });
  it("completes a visit task only when every mosque's report is filed, for the admin too", async () => {
    const withReport = (v: OpsRecord, status?: string) => ({
      ...v,
      data: { ...v.data, ...(status ? { report: { status } } : {}) },
    });
    for (const actor of [employee, admin])
      for (const second of [undefined, "مسودة"]) {
        const { writes } = fakeDb(actor, [
          task,
          withReport(visits[0], "معتمد"),
          withReport(visits[1], second),
          ...directory,
        ]);
        await expect(
          opsRouter
            .createCaller(ctx(actor))
            .completeTask({ id: task.id, note: "إنجاز" })
        ).rejects.toThrow(/محضر/);
        expect(writes).not.toHaveBeenCalled();
      }
  });
  it("refuses marking a visit done by hand without its report", async () => {
    const { writes } = fakeDb(admin, [task, ...visits, ...directory]);
    await expect(
      opsRouter.createCaller(ctx(admin)).save({
        id: "v1",
        kind: "visit",
        name: "v1",
        status: "منفذة",
        data: { notes: "تمت" },
      })
    ).rejects.toThrow(/محضر/);
    expect(writes).not.toHaveBeenCalled();
  });
  it("creates one linked visit per mosque for a manually added visit task", async () => {
    const { writes } = fakeDb(admin, directory);
    const saved = await opsRouter.createCaller(ctx(admin)).save({
      kind: "task",
      name: "زيارة",
      status: "مطلوب",
      assigneeId: "employee-2",
      mosqueId: "m1",
      date: today,
      dueDate: today,
      data: { type: "زيارة مسجد", taskType: "زيارة مسجد", mosqueIds: ["m1", "m2"] },
    });
    const created = writes.mock.calls
      .filter(c => c[0] === "insert" && c[1] === opsRecords)
      .map(c => c[2])
      .filter(r => r.kind === "visit");
    expect(created.map(v => v.mosqueId).sort()).toEqual(["m1", "m2"]);
    expect(created.every(v => v.data.taskId === saved.id && v.date === today)).toBe(true);
    expect(saved.data.visitIds).toHaveLength(2);
  });
  it("preserves finalized visit evidence and pending visit documentation and keeps repeat completion idempotent", async () => {
    const finalVisit = {
      ...visits[0],
      status: "منفذة",
      completedAt: "2026-01-01T00:00:00Z",
      data: {
        ...visits[0].data,
        completionNote: "إثبات سابق",
        completionImages: ["proof"],
        report: { status: "معتمد" },
      },
    };
    const filedVisit = {
      ...visits[1],
      data: { ...visits[1].data, report: { status: "بانتظار الاعتماد النهائي" } },
    };
    const { writes } = fakeDb(employee, [
      task,
      finalVisit,
      filedVisit,
      ...directory,
    ]);
    const completed = await opsRouter
      .createCaller(ctx(employee))
      .completeTask({ id: task.id, note: "توثيق المهمة" });
    expect(completed.status).toBe("مكتمل");
    const updates = writes.mock.calls
      .filter(c => c[0] === "update" && c[1] === opsRecords)
      .map(c => c[2]);
    expect(updates).toHaveLength(2);
    const updatedVisit = updates.find(r => r.data.taskId === task.id);
    expect(updatedVisit.data).toMatchObject({
      notes: visits[1].data.notes,
      observations: "مشاهدات",
      requestedUpdates: "متابعة",
      newRequestIds: [],
      completionNote: "توثيق المهمة",
    });
    expect(updatedVisit.data.history.at(-1).note).toBe("توثيق المهمة");
    expect(
      writes.mock.calls.filter(c => c[1] === opsAudit).map(c => c[2].recordId)
    ).toEqual(["v2", "t"]);
    const repeat = fakeDb(employee, [
      completed,
      { ...finalVisit, archivedAt: "2026-01-01T00:00:00Z" },
      visits[1],
      ...directory,
    ]);
    expect(
      await opsRouter
        .createCaller(ctx(employee))
        .completeTask({ id: task.id, note: "تكرار" })
    ).toEqual(completed);
    expect(repeat.writes).not.toHaveBeenCalled();
  });
  it("inserts a directly completed new task instead of updating a missing record", async () => {
    const { writes } = fakeDb(admin, directory);
    const saved = await opsRouter
      .createCaller(ctx(admin))
      .save({
        kind: "task",
        name: "إنجاز",
        assigneeId: employee.employeeId,
        dueDate: today,
        status: "مكتمل",
        data: { type: "مهام إدارية أخرى", notes: "إنجاز مباشر" },
      });
    expect(saved.completedAt).toBeTruthy();
    expect(
      writes.mock.calls.filter(c => c[0] === "insert" && c[1] === opsRecords)
    ).toHaveLength(1);
    expect(
      writes.mock.calls.filter(c => c[0] === "update" && c[1] === opsRecords)
    ).toHaveLength(0);
  });
});

describe("maintenance asset link validation", () => {
  const maintenance = record("request", "maintenance", {
    status: "جديد",
    mosqueId: "m",
    assigneeId: employee.employeeId,
  });
  const asset = record("a", "asset", {
    mosqueId: "m",
    data: { assetCode: "A-1" },
  });
  const fixtures = [
    maintenance,
    asset,
    record("m", "mosque"),
    record("employee-2", "employee"),
    record("foreign", "asset", { mosqueId: "other-m" }),
    record("archived", "asset", {
      mosqueId: "m",
      archivedAt: "2026-01-01T00:00:00Z",
    }),
    record("not-asset", "product"),
  ];
  it("accepts optional single/multiple same-mosque assets for admin maintenance", async () => {
    for (const data of [
      { assetId: "a" },
      { assetIds: ["a"] },
      { assetId: "a", assetIds: ["a"] },
      { assetId: null, assetIds: [] },
    ]) {
      fakeDb(admin, fixtures);
      expect(
        (
          await opsRouter
            .createCaller(ctx(admin))
            .save({
              id: maintenance.id,
              kind: "maintenance",
              name: maintenance.name,
              data,
            })
        ).data
      ).toMatchObject(data);
    }
  });
  it("rejects foreign, missing, archived, wrong-kind, and malformed asset links before writes", async () => {
    for (const data of [
      { assetId: "foreign" },
      { assetIds: ["foreign"] },
      { assetId: "missing" },
      { assetId: "archived" },
      { assetId: "not-asset" },
      { assetId: 1 },
      { assetIds: ["a", "a"] },
      { assetIds: "a" },
    ]) {
      const { writes } = fakeDb(admin, fixtures);
      await expect(
        opsRouter
          .createCaller(ctx(admin))
          .save({
            id: maintenance.id,
            kind: "maintenance",
            name: maintenance.name,
            data,
          })
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });
      expect(writes).not.toHaveBeenCalled();
    }
  });
  it("does not grant employees new asset-link editing or administrative asset visibility", async () => {
    const { writes } = fakeDb(employee, fixtures);
    await expect(
      opsRouter
        .createCaller(ctx(employee))
        .save({
          id: maintenance.id,
          kind: "maintenance",
          name: maintenance.name,
          data: { assetId: "a" },
        })
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(scopeRecords(employee, fixtures).some(r => r.kind === "asset")).toBe(
      false
    );
    expect(writes).not.toHaveBeenCalled();
  });
});
describe("field visit report (محضر الزيارة)", () => {
  const full = () => ({
    status: "مسودة",
    workerPresent: "نعم",
    checks: Object.fromEntries(REPORT_ITEM_KEYS.map(k => [k, { rating: "لا يوجد" }])),
    images: [],
  });
  const visit = (report?: any) =>
    record("v1", "visit", {
      status: "مجدولة",
      mosqueId: "m1",
      assigneeId: employee.employeeId,
      date: "2026-01-01",
      data: report ? { report } : {},
    });
  const saved = (db: ReturnType<typeof fakeDb>) =>
    db.writes.mock.calls.find(c => c[1] === opsRecords)![2];
  it("checks the report shape and requires every item before approval", () => {
    expect(checkVisitReport(full())).toBeNull();
    expect(checkVisitReport({ ...full(), status: "معتمد" })).toBeNull();
    expect(REPORT_ITEM_KEYS).toHaveLength(101);
    expect(checkVisitReport({ ...full(), checks: { mh1: { rating: "لا يوجد" } }, status: "معتمد" })).toMatch("لجميع البنود");
    expect(checkVisitReport({ ...full(), checks: { mh1: { rating: "جيد" } } })).toMatch("تقييم");
    expect(checkVisitReport({ ...full(), checks: { unknown: { rating: "لا يوجد" } } })).toMatch("غير معروف");
    // Old-form keys are no longer accepted for new drafts.
    expect(checkVisitReport({ ...full(), checks: { menHall1: { rating: "لا يوجد" } } })).toMatch("غير معروف");
    // «لا يوجد»: the women's sections can be skipped, but not every section, and only known ones.
    const withoutWomen = {
      ...full(),
      status: "معتمد",
      absentSections: ["wh", "ww"],
      checks: Object.fromEntries(
        REPORT_ITEM_KEYS.filter(k => !/^w[hw]\d/.test(k)).map(k => [k, { rating: "لا يوجد" }])
      ),
    };
    expect(checkVisitReport(withoutWomen)).toBeNull();
    expect(checkVisitReport({ ...withoutWomen, absentSections: [] })).toMatch("لجميع البنود");
    expect(checkVisitReport({ ...full(), absentSections: ["nope"] })).toMatch("القسم غير موجود");
    expect(checkVisitReport({ ...full(), absentSections: ["mh", "mw", "wh", "ww", "yd"] })).toMatch("القسم غير موجود");
    // «يوجد» needs both the note and a photo of the item before approval; drafts may be saved without.
    const noted = (item: object) => ({ ...full(), checks: { ...full().checks, mw1: { rating: "يوجد", ...item } } });
    expect(checkVisitReport(noted({}))).toBeNull();
    expect(checkVisitReport({ ...noted({}), status: "معتمد" })).toMatch("اكتب الملاحظة");
    expect(checkVisitReport({ ...noted({ note: "   ", images: ["f1"] }), status: "معتمد" })).toMatch("اكتب الملاحظة");
    expect(checkVisitReport({ ...noted({ note: "تسريب" }), status: "معتمد" })).toMatch("التقط صورة");
    expect(checkVisitReport({ ...noted({ note: "تسريب", images: ["f1"] }), status: "معتمد" })).toBeNull();
    // «لا يوجد» needs neither; the old تم / لم يتم answers are no longer accepted.
    expect(checkVisitReport({ ...full(), status: "معتمد" })).toBeNull();
    expect(checkVisitReport({ ...full(), checks: { mh1: { rating: "تم" } } })).toMatch("تقييم بند");
    expect(checkVisitReport(noted({ images: ["a", "b", "c", "d"] }))).toMatch("صور البند");
    expect(checkVisitReport({ ...noted({ images: ["f1"] }), images: ["f1"] })).toMatch("أكثر من مرة");
    expect(checkVisitReport({ ...full(), arrivalTime: "25:00" })).toMatch("وقت");
    expect(checkVisitReport({ ...full(), extra: 1 })).toMatch("غير معروف");
  });
  it("saves drafts with a server stamp, never approves through save, and locks an approved report", async () => {
    let db = fakeDb(admin, [record("m1", "mosque"), record(employee.employeeId!, "employee", { data: { active: true } }), visit()]);
    const caller = opsRouter.createCaller(ctx(admin));
    await caller.save({ id: "v1", kind: "visit", name: "v1", data: { report: { ...full(), submittedBy: "مزوّر" } } });
    const draft = saved(db).data.report;
    expect(draft).toMatchObject({ status: "مسودة", savedBy: admin.name });
    expect(draft.submittedBy).toBeUndefined();
    fakeDb(admin, [record("m1", "mosque"), record(employee.employeeId!, "employee", { data: { active: true } }), visit()]);
    await expect(
      caller.save({ id: "v1", kind: "visit", name: "v1", data: { report: { ...full(), status: "معتمد" } } })
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    const approved = { ...full(), status: "معتمد", submittedBy: admin.name };
    fakeDb(admin, [record("m1", "mosque"), record(employee.employeeId!, "employee", { data: { active: true } }), visit(approved)]);
    await expect(
      caller.save({ id: "v1", kind: "visit", name: "v1", data: { report: { ...approved, summary: "تعديل" } } })
    ).rejects.toThrow("معتمد");
    // Resending the approved report unchanged (a save of other fields) is allowed.
    db = fakeDb(admin, [record("m1", "mosque"), record(employee.employeeId!, "employee", { data: { active: true } }), visit(approved)]);
    await caller.save({ id: "v1", kind: "visit", name: "v1", data: { report: approved, notes: "x" } });
    expect(saved(db).data.report).toEqual(approved);
  });
  it("lets an employee fill reports only when the admin granted the visit-report permission", async () => {
    const profile = (data: Record<string, any>) =>
      record(employee.employeeId!, "employee", { data: { active: true, scope: "all", supervisesAllMosques: true, ...data } });
    const caller = opsRouter.createCaller(ctx(employee));
    fakeDb(employee, [record("m1", "mosque"), profile({}), visit()]);
    await expect(
      caller.save({ id: "v1", kind: "visit", name: "v1", data: { report: full() } })
    ).rejects.toThrow("صلاحية");
    const db = fakeDb(employee, [record("m1", "mosque"), profile({ visitReports: true }), visit()]);
    await caller.save({ id: "v1", kind: "visit", name: "v1", data: { report: full() } });
    expect(saved(db).data.report).toMatchObject({ status: "مسودة", savedBy: employee.name });
  });
  it("accepts an item's note photo only when the monitor uploaded it to this visit", async () => {
    const profile = record(employee.employeeId!, "employee", {
      data: { active: true, scope: "all", supervisesAllMosques: true, visitReports: true },
    });
    const withPhoto = () => {
      const r = full();
      return { ...r, checks: { ...r.checks, mw1: { rating: "يوجد", note: "تسريب", images: ["fx"] } } };
    };
    const save = () =>
      opsRouter
        .createCaller(ctx(employee))
        .save({ id: "v1", kind: "visit", name: "v1", data: { report: withPhoto() } });
    const good = { id: "fx", recordId: "v1", mimeType: "image/jpeg", createdBy: employee.id };
    for (const bad of [{ createdBy: 99 }, { recordId: "other" }, { mimeType: "application/pdf" }]) {
      const { writes } = fakeDb(employee, [record("m1", "mosque"), profile, visit()], [], undefined, undefined, [
        { ...good, ...bad },
      ]);
      await expect(save()).rejects.toMatchObject({ code: "FORBIDDEN" });
      expect(writes).not.toHaveBeenCalled();
    }
    const db = fakeDb(employee, [record("m1", "mosque"), profile, visit()], [], undefined, undefined, [good]);
    await save();
    expect(saved(db).data.report.checks.mw1.images).toEqual(["fx"]);
  });
  it("stores the permission as a boolean and never on donor or contractor accounts", async () => {
    const caller = opsRouter.createCaller(ctx(admin));
    let db = fakeDb(admin, [record("m1", "mosque")]);
    await caller.save({ kind: "employee", name: "e", data: { active: true, scope: "all", visitReports: true } });
    expect(saved(db).data.visitReports).toBe(true);
    db = fakeDb(admin, [record("m1", "mosque")]);
    await caller.save({ kind: "employee", name: "c", data: { active: true, scope: "contractor", visitReports: true } });
    expect(saved(db).data.visitReports).toBe(false);
    fakeDb(admin, [record("m1", "mosque")]);
    await expect(
      caller.save({ kind: "employee", name: "e", data: { active: true, scope: "all", visitReports: "yes" } })
    ).rejects.toThrow("منطقية");
  });
});
describe("finance ledger (wallets, invoices, deposits)", () => {
  const inst = (id = "i1") => record(id, "institution");
  const mosque = (id = "m1", institutionId = "i1") => record(id, "mosque", { institutionId });
  const fin = (data: Record<string, any> = {}) =>
    record(employee.employeeId!, "employee", {
      data: { active: true, scope: "all", supervisesAllMosques: true, finance: true, ...data },
    });
  const expense = (id: string, extra: Partial<OpsRecord> = {}, data: Record<string, any> = {}) =>
    record(id, "expense", {
      status: "بانتظار الفاتورة",
      institutionId: "i1",
      mosqueId: "m1",
      date: "2026-12-01",
      data: { amount: 100, vendor: "مورد", category: "العناية", ...data },
      ...extra,
    });
  const recordWrites = (db: ReturnType<typeof fakeDb>) =>
    db.writes.mock.calls.filter(c => c[1] === opsRecords).map(c => c[2]);
  const input = {
    mosqueId: "m1",
    date: "2026-12-01",
    amount: 250.75,
    vendor: "مؤسسة التوريد",
    category: "العناية",
  };

  it("computes each wallet from deposits and recorded invoices only", () => {
    const rows = [
      record("f1", "funding", { institutionId: "i1", data: { type: "إيداع", amount: 1000 } }),
      record("f2", "funding", { institutionId: "i1", data: { type: "تسوية", amount: -50 } }),
      record("f3", "funding", { institutionId: "i2", data: { type: "إيداع", amount: 999 } }),
      expense("e1", { status: "مدونة" }, { amount: 200.5, category: "العناية" }),
      expense("e2", { status: "مدونة", date: "2026-11-03" }, { amount: 0.1, category: "الهوية" }),
      expense("e3", {}, { amount: 100 }),
      expense("e4", { status: "مدونة", archivedAt: "2026-12-02T00:00:00.000Z" }, { amount: 300 }),
    ];
    const w = walletSummary(rows, "i1");
    expect(w).toMatchObject({ funded: 950, spent: 200.6, remaining: 749.4, pending: 100, pendingCount: 1 });
    expect(w.byCategory[0]).toEqual({ category: "العناية", amount: 200.5 });
    expect(w.byMonth.map(m => m.month)).toEqual(["2026-11", "2026-12"]);
    expect(linkedInvoicesTotal(rows, "none")).toBeNull();
  });
  it("validates amounts to at most two decimals", () => {
    expect(checkAmount(10.25)).toBeNull();
    expect(checkAmount(10.255)).toMatch("منزلتين");
    expect(checkAmount(0)).toMatch("صفر");
    expect(checkAmount(-5)).toMatch("موجب");
    expect(checkAmount(-5, true)).toBeNull();
    expect(checkAmount("abc")).toMatch("غير صحيح");
  });
  it("is closed to employees without the finance permission and to donors", async () => {
    for (const profile of [fin({ finance: false }), fin({ scope: "donor" })]) {
      fakeDb(employee, [inst(), mosque(), profile]);
      await expect(opsRouter.createCaller(ctx(employee)).financeOverview()).rejects.toMatchObject({
        code: "FORBIDDEN",
      });
    }
    fakeDb(employee, [inst(), mosque(), fin(), expense("e1")]);
    const overview = await opsRouter.createCaller(ctx(employee)).financeOverview();
    expect(overview.canFund).toBe(false);
    expect(overview.entries.map(r => r.id)).toEqual(["e1"]);
  });
  it("creates an invoice as pending, in the wallet of the mosque's institution", async () => {
    const db = fakeDb(employee, [inst(), mosque(), fin()]);
    const saved = await opsRouter.createCaller(ctx(employee)).saveExpense(input);
    expect(saved).toMatchObject({ kind: "expense", status: "بانتظار الفاتورة", institutionId: "i1" });
    expect(recordWrites(db)[0].data).toMatchObject({ amount: 250.75, vendor: "مؤسسة التوريد" });
  });
  it("rejects bad invoices: future date, wrong request, unknown category, other wallet", async () => {
    const other = record("r2", "maintenance", { mosqueId: "m2", status: "جديد" });
    const cases: [any, string][] = [
      [{ ...input, date: "2999-01-01" }, "المستقبل"],
      [{ ...input, maintenanceId: "r2" }, "لا يتبع"],
      [{ ...input, category: "سفر" }, "تصنيف المصروف"],
      [{ ...input, institutionId: "i2" }, "لا يتبع"],
      [{ ...input, amount: 1.001 }, "منزلتين"],
    ];
    for (const [bad, message] of cases) {
      const { writes } = fakeDb(employee, [inst(), inst("i2"), mosque(), mosque("m2"), other, fin()]);
      await expect(opsRouter.createCaller(ctx(employee)).saveExpense(bad)).rejects.toThrow(message);
      expect(writes).not.toHaveBeenCalled();
    }
  });
  it("records an invoice only with an attached file, then sets the linked request's cost", async () => {
    const request = record("r1", "maintenance", { mosqueId: "m1", status: "قيد التنفيذ" });
    const pending = expense("e1", {}, { amount: 120, maintenanceId: "r1" });
    const caller = opsRouter.createCaller(ctx(employee));
    let db = fakeDb(employee, [inst(), mosque(), fin(), request, pending]);
    await expect(caller.recordExpense({ id: "e1" })).rejects.toThrow("ارفع");
    expect(db.writes).not.toHaveBeenCalled();
    db = fakeDb(employee, [inst(), mosque(), fin(), request, pending], [], undefined, undefined, [
      { id: "file1", recordId: "e1" },
    ]);
    const recorded = await caller.recordExpense({ id: "e1" });
    expect(recorded.status).toBe("مدونة");
    const cost = recordWrites(db).find(v => v.data?.actualCost !== undefined);
    expect(cost.data).toMatchObject({ actualCost: 120, actualCostSource: "invoices" });
  });
  it("keeps recorded invoices and deposits under admin control", async () => {
    const caller = opsRouter.createCaller(ctx(employee));
    fakeDb(employee, [inst(), mosque(), fin(), expense("e1", { status: "مدونة" })]);
    await expect(caller.saveExpense({ ...input, id: "e1" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    fakeDb(employee, [inst(), mosque(), fin(), expense("e1", { status: "مدونة" })]);
    await expect(caller.voidFinance({ id: "e1", reason: "خطأ" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    fakeDb(employee, [inst(), fin()]);
    await expect(
      caller.saveFunding({ institutionId: "i1", type: "إيداع", date: "2026-12-01", amount: 1000 })
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    const admin$ = opsRouter.createCaller(ctx(admin));
    fakeDb(admin, [inst()]);
    await expect(
      admin$.saveFunding({ institutionId: "i1", type: "إيداع", date: "2026-12-01", amount: -10 })
    ).rejects.toThrow("موجب");
    fakeDb(admin, [inst()]);
    const adj = await admin$.saveFunding({ institutionId: "i1", type: "تسوية", date: "2026-12-01", amount: -10 });
    expect(adj).toMatchObject({ kind: "funding", institutionId: "i1", data: { amount: -10 } });
  });
  it("cancels with a reason and clears the request cost the invoices had set", async () => {
    const request = record("r1", "maintenance", {
      mosqueId: "m1",
      data: { actualCost: 120, actualCostSource: "invoices" },
    });
    const db = fakeDb(admin, [inst(), mosque(), request, expense("e1", { status: "مدونة" }, { amount: 120, maintenanceId: "r1" })]);
    const caller = opsRouter.createCaller(ctx(admin));
    await expect(caller.voidFinance({ id: "e1", reason: " " })).rejects.toThrow("سبب");
    await caller.voidFinance({ id: "e1", reason: "فاتورة مكررة" });
    const writes = recordWrites(db);
    expect(writes.find(v => v.archivedAt)?.data).toMatchObject({ voidReason: "فاتورة مكررة" });
    expect(writes.find(v => v.data?.actualCostSource === null)?.data.actualCost).toBeNull();
  });
  it("never lets the generic record paths touch finance entries", async () => {
    const caller = opsRouter.createCaller(ctx(admin));
    fakeDb(admin, [inst(), expense("e1")]);
    await expect(caller.save({ kind: "expense", name: "x", data: { amount: 1 } })).rejects.toThrow("المالية");
    fakeDb(admin, [inst(), expense("e1")]);
    await expect(caller.remove({ id: "e1" })).rejects.toThrow("المالية");
  });
  it("lets only finance-permission profiles resolve invoices (for their files)", () => {
    const rows = [inst(), mosque(), expense("e1"), record("f1", "funding", { institutionId: "i1" })];
    expect(scopeRecords(employee, [...rows, fin()]).map(r => r.id)).toEqual(
      expect.arrayContaining(["e1", "f1"])
    );
    expect(scopeRecords(employee, [...rows, fin({ finance: false })]).map(r => r.id)).not.toContain("e1");
  });
  it("stores the finance permission as a boolean and never on donor accounts", async () => {
    const caller = opsRouter.createCaller(ctx(admin));
    let db = fakeDb(admin, [inst()]);
    await caller.save({ kind: "employee", name: "e", data: { active: true, scope: "all", finance: true } });
    expect(recordWrites(db)[0].data.finance).toBe(true);
    db = fakeDb(admin, [inst()]);
    await caller.save({ kind: "employee", name: "d", institutionId: "i1", data: { active: true, scope: "donor", finance: true } });
    expect(recordWrites(db)[0].data.finance).toBe(false);
  });
});describe("executive director account (view-only)", () => {
  const exec = { ...employee, id: 21, employeeId: "x1", openId: "x" };
  const rows = () => [
    record("x1", "employee", { data: { active: true, scope: "executive" } }),
    record("i1", "institution"),
    record("m1", "mosque", { institutionId: "i1", data: { phone: "05", notes: "داخلي" } }),
    record("w1", "employee", { data: { active: true, scope: "mosque", mosqueIds: ["m1"], phone: "055" } }),
    record("r1", "maintenance", { mosqueId: "m1", status: "جديد", data: { cost: 900, supplier: "مورد" } }),
    record("e1", "expense", { institutionId: "i1", mosqueId: "m1", status: "مدونة", data: { amount: 50, category: "نظافة" } }),
    record("f1", "funding", { institutionId: "i1", data: { type: "إيداع", amount: 1000 } }),
    record("rep", "report"),
    record("a1", "asset"),
  ];

  it("sees every record unprojected, finance included, and is flagged in the snapshot", async () => {
    const seen = scopeRecords(exec, rows());
    expect(seen.map(r => r.id).sort()).toEqual(rows().map(r => r.id).sort());
    expect(seen.find(r => r.id === "r1")!.data).toMatchObject({ cost: 900, supplier: "مورد" });
    fakeDb(exec, rows());
    const snap = await opsRouter.createCaller(ctx(exec)).snapshot();
    expect(snap.user.executive).toBe(true);
    expect(snap.users).toEqual([]);
    expect(snap.backups).toEqual([]);
    fakeDb(exec, rows());
    const overview = await opsRouter.createCaller(ctx(exec)).financeOverview();
    expect(overview.canFund).toBe(false);
    expect(overview.entries.map(r => r.id).sort()).toEqual(["e1", "f1"]);
  });

  it("refuses every write with FORBIDDEN and writes nothing", async () => {
    const attempts: [string, (c: any) => Promise<unknown>][] = [
      ["save", c => c.save({ kind: "maintenance", name: "x", mosqueId: "m1", status: "جديد" })],
      ["save task", c => c.save({ kind: "task", name: "t", mosqueId: "m1", status: "مطلوب" })],
      ["transition", c => c.transition({ id: "r1", status: "مكتمل", note: "تم" })],
      ["remove", c => c.remove({ id: "r1" })],
      ["saveExpense", c => c.saveExpense({ mosqueId: "m1", date: "2026-12-01", amount: 5, vendor: "v", category: "نظافة" })],
      ["saveFunding", c => c.saveFunding({ institutionId: "i1", type: "إيداع", date: "2026-12-01", amount: 5 })],
      ["voidFinance", c => c.voidFinance({ id: "e1", reason: "خطأ" })],
    ];
    for (const [name, attempt] of attempts) {
      const { writes } = fakeDb(exec, rows());
      await expect(attempt(opsRouter.createCaller(ctx(exec))), name).rejects.toMatchObject({
        code: "FORBIDDEN",
        message: expect.stringContaining("للاطلاع فقط"),
      });
      expect(writes, name).not.toHaveBeenCalled();
    }
  });

  it("views institution and worker accounts only, writing nothing but the audit entry", async () => {
    const all = [
      ...rows(),
      record("d1", "employee", { institutionId: "i1", data: { active: true, scope: "donor" } }),
      record("mon", "employee", { data: { active: true, scope: "all" } }),
      record("con", "employee", { data: { active: true, scope: "contractor" } }),
      record("off", "employee", { data: { active: false, scope: "mosque", mosqueIds: ["m1"] } }),
    ];
    const view = (employeeId: string, start = false) => {
      const db = fakeDb(exec, all, [], call => (call === 1 ? [exec] : []));
      return { db, result: opsRouter.createCaller(ctx(exec)).previewAs({ employeeId, start }) };
    };
    const donor = await view("d1").result;
    expect(donor.donor?.institution.id).toBe("i1");
    expect(donor.snapshot.records.map(r => r.id).sort()).toEqual(["d1", "i1"]);
    const worker = view("w1", true);
    expect((await worker.result).snapshot.user).toMatchObject({ employeeId: "w1", role: "user" });
    expect(worker.db.writes).toHaveBeenCalledTimes(1);
    expect(worker.db.writes.mock.calls[0][1]).toBe(opsAudit);
    for (const id of ["mon", "con", "off", "x1"]) {
      const refused = view(id, true);
      await expect(refused.result, id).rejects.toMatchObject({ code: "FORBIDDEN" });
      expect(refused.db.writes, id).not.toHaveBeenCalled();
    }
  });
  it("sums the dashboard from the records", () => {
    const base = rows().filter(r => r.kind !== "maintenance");
    const view = executiveOverview(
      [
        ...base,
        record("d1", "employee", { institutionId: "i1", data: { active: true, scope: "donor" } }),
        record("q1", "maintenance", { mosqueId: "m1", status: "مكتمل", date: "2026-12-02" }),
        record("q2", "maintenance", { mosqueId: "m1", status: "جديد", date: "2026-11-01" }),
        record("q3", "maintenance", { mosqueId: "m1", status: "متأخر", date: "2026-12-20" }),
        record("q4", "maintenance", { mosqueId: "m1", status: "ملغي", date: "2026-12-20" }),
        record("k1", "task", { assigneeId: "w1", status: "مكتمل", date: "2026-12-10", dueDate: "2026-12-10" }),
        record("k2", "task", { assigneeId: "w1", status: "مطلوب", date: "2026-12-30", dueDate: "2026-12-30" }),
        record("s1", "visit", { mosqueId: "m1", status: "منفذة", date: "2026-12-03", dueDate: null }),
        record("s2", "visit", { mosqueId: "m1", status: "مجدولة", date: "2026-12-29", dueDate: null }),
      ],
      "2026-12-28"
    );
    expect(view.requests).toEqual({ total: 3, done: 1, open: 2, late: 1, old: 1, percent: 33 });
    expect(view.visits).toEqual({ done: 1, total: 1 });
    expect(view.months.slice(-2)).toEqual([
      { month: "2026-11", done: 0, open: 1 },
      { month: "2026-12", done: 1, open: 1 },
    ]);
    expect(view.institutions).toHaveLength(1);
    expect(view.institutions[0]).toMatchObject({ accountId: "d1", mosques: 1, open: 2, remaining: 950, usedPercent: 5 });
    expect(view.workers).toEqual([{ id: "w1", name: "w1", mosqueName: "m1", done: 1, total: 1, percent: 100 }]);
  });
  it("loses everything when the profile is deactivated", async () => {
    const off = [record("x1", "employee", { data: { active: false, scope: "executive" } }), ...rows().slice(1)];
    expect(scopeRecords(exec, off).map(r => r.id)).not.toContain("r1");
    fakeDb(exec, off);
    await expect(opsRouter.createCaller(ctx(exec)).financeOverview()).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
  });

  it("is saved by the admin with no mosque, work or permissions attached", async () => {
    const db = fakeDb(admin, [record("m1", "mosque")]);
    await opsRouter.createCaller(ctx(admin)).save({
      kind: "employee",
      name: "المدير التنفيذي",
      mosqueId: "m1",
      data: {
        active: true,
        scope: "executive",
        mosqueIds: ["m1"],
        finance: true,
        visitReports: true,
        dailyTasks: [{ id: "d", name: "x", type: "نظافة", frequency: "يومي" }],
      },
    });
    const saved = db.writes.mock.calls.find(c => c[1] === opsRecords)![2];
    expect(saved.mosqueId).toBeNull();
    expect(saved.institutionId).toBeNull();
    expect(saved.data).toMatchObject({
      scope: "executive",
      mosqueIds: [],
      dailyTasks: [],
      finance: false,
      visitReports: false,
      supervisesAllMosques: false,
    });
  });
});
describe("institution contracts", () => {
  const contract = {
    title: "عقد تشغيل",
    signedAt: "2026-02-02",
    startDate: "2026-02-02",
    endDate: "2027-02-01",
    totalValue: 1000,
    items: [{ label: "بند", amount: 1000 }],
    payment: ["دفعة"],
    mosques: ["مسجد"],
    scope: [],
    firstObligations: [],
    secondObligations: [],
    deadlines: [{ label: "تقرير", limit: "5 أيام" }],
    authority: [{ action: "صرف", rule: "يعتمد" }],
    general: [],
    annexes: [],
    fileId: "secret-file",
  };
  it("validates the contract and reports how long is left", () => {
    expect(checkContract(contract)).toBeNull();
    expect(checkContract({ ...contract, endDate: "2025-01-01" })).toMatch(/قبل/);
    expect(checkContract({ ...contract, endDate: "1/2/2027" })).toMatch(/التاريخ/);
    expect(checkContract({ ...contract, iban: "x" })).toMatch(/غير معروف/);
    expect(contractStatus(contract, "2026-06-01")).toMatchObject({ state: "active" });
    expect(contractStatus(contract, "2027-01-01")).toMatchObject({ state: "ending", daysLeft: 31 });
    expect(contractStatus(contract, "2027-03-01").state).toBe("expired");
    expect(contractStatus(undefined, "2027-03-01").state).toBe("none");
  });
  it("never shows the contract to non-admin accounts", () => {
    const supervisor = { ...employee, id: 31, employeeId: "sup", openId: "sup" };
    const rows = [
      record("sup", "employee", { institutionId: "inst-a", data: { active: true, scope: "institution" } }),
      record("inst-a", "institution", { data: { contact: "x", contract } }),
      record("a1", "mosque", { institutionId: "inst-a" }),
    ];
    const seen = scopeRecords(supervisor, rows).find(r => r.id === "inst-a");
    expect(seen).toBeDefined();
    expect(JSON.stringify(seen)).not.toMatch(/secret-file|عقد تشغيل/);
    expect(scopeRecords(admin, rows).find(r => r.id === "inst-a")!.data.contract.fileId).toBe("secret-file");
  });
  it("shows each institution account its own contract only, without internal notes", async () => {
    const donorUser = { ...employee, id: 9, employeeId: "d1", openId: "d" };
    const rows = [
      record("d1", "employee", { institutionId: "inst-a", data: { active: true, scope: "donor" } }),
      record("inst-a", "institution", { data: { contract: { ...contract, notes: "ملاحظة داخلية" } } }),
      record("inst-b", "institution", { data: { contract: { ...contract, title: "عقد مؤسسة أخرى" } } }),
      record("a1", "mosque", { institutionId: "inst-a" }),
    ];
    fakeDb(donorUser, rows);
    const dash = await opsRouter.createCaller(ctx(donorUser)).donorDashboard();
    expect(dash.contract).toMatchObject({ title: "عقد تشغيل", fileId: "secret-file", totalValue: 1000 });
    expect(JSON.stringify(dash)).not.toMatch(/ملاحظة داخلية|عقد مؤسسة أخرى/);
  });
  it("opens only the institution's own logo and contract, never its other files", async () => {
    const donorUser = { ...employee, id: 9, employeeId: "d1", openId: "d" };
    const rows = [
      record("d1", "employee", { institutionId: "inst-a", data: { active: true, scope: "donor" } }),
      record("inst-a", "institution", { data: { contract, logoFileId: "logo-a", coverFileId: "cover-a" } }),
      record("inst-b", "institution", { data: { logoFileId: "logo-b" } }),
    ];
    const open = (id: string, recordId: string, mimeType: string) => {
      fakeDb(donorUser, rows, [], undefined, undefined, [{ id, recordId, mimeType, createdBy: 1 }]);
      return findAccessibleFile(donorUser, id);
    };
    await expect(open("logo-a", "inst-a", "image/png")).resolves.toMatchObject({ id: "logo-a" });
    await expect(open("secret-file", "inst-a", "application/pdf")).resolves.toMatchObject({ id: "secret-file" });
    await expect(open("cover-a", "inst-a", "image/png")).rejects.toThrow();
    await expect(open("other-pdf", "inst-a", "application/pdf")).rejects.toThrow();
    await expect(open("logo-b", "inst-b", "image/png")).rejects.toThrow();
    fakeDb(donorUser, rows);
    const dash = await opsRouter.createCaller(ctx(donorUser)).donorDashboard();
    expect(dash.institution.logoFileId).toBe("logo-a");
  });
  it("words request names and addresses for the institution's page", () => {
    expect(requestTitle("طلب صيانة 26179 — تغير كهرباء / تغيير سبوت لايت [نجفة ]")).toEqual({
      title: "تغيير سبوت لايت (نجفة)",
      category: "كهرباء",
      number: "26179",
    });
    expect(requestTitle("كهرباء وإنارة — إنارة لا تعمل")).toEqual({
      title: "إنارة لا تعمل",
      category: "كهرباء وإنارة",
      number: null,
    });
    expect(requestTitle("تسرب")).toEqual({ title: "تسرب", category: null, number: null });
    expect(shortAddress("EDSC3728، 3728 10أ، 7448، حي طيبة، الدمام 32273، السعودية, الدمام, 32273, السعودية")).toBe(
      "حي طيبة، الدمام"
    );
    expect(shortAddress(null)).toBeNull();
  });
});
describe("visit report two-step approval", () => {
  const monitorUser = { ...employee, id: 21, employeeId: "mon", openId: "mon" };
  const fullChecks = { mh1: { rating: "لا يوجد" } };
  const visitWith = (report: any, extra: any = {}) =>
    record("v1", "visit", {
      mosqueId: "a1",
      assigneeId: "mon",
      status: "منفذة",
      data: { report },
      ...extra,
    });
  it("locks a report the monitor submitted until the admin approves or returns it", async () => {
    const pending = { status: "بانتظار الاعتماد النهائي", checks: fullChecks, submittedBy: "مراقب" };
    // A submitted report must be complete, like an approved one.
    expect(checkVisitReport(pending)).toMatch(/يوجد/);
    const rows = [
      record("mon", "employee", { data: { active: true, scope: "all", visitReports: true } }),
      record("a1", "mosque"),
      visitWith(pending),
    ];
    const { writes } = fakeDb(monitorUser, rows);
    await expect(
      opsRouter.createCaller(ctx(monitorUser)).save({
        id: "v1",
        kind: "visit",
        name: "v1",
        status: "منفذة",
        mosqueId: "a1",
        data: { report: { status: "مسودة", checks: { mh1: { rating: "يوجد", note: "x" } } } },
      } as any)
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(writes).not.toHaveBeenCalled();
  });
  it("publishes only finally approved reports to the institution's donor account", async () => {
    const donorUser = { ...employee, id: 9, employeeId: "d1", openId: "d" };
    const rows = [
      record("d1", "employee", { institutionId: "inst-a", data: { active: true, scope: "donor" } }),
      record("inst-a", "institution"),
      record("a1", "mosque", { institutionId: "inst-a" }),
      record("b1", "mosque", { institutionId: "inst-b" }),
      visitWith({ status: "معتمد", checks: fullChecks, pdfFileId: "pdf-ok", approvedAt: today }, { date: today }),
      record("v2", "visit", {
        mosqueId: "a1",
        data: { report: { status: "بانتظار الاعتماد النهائي", checks: fullChecks } },
      }),
      record("v3", "visit", {
        mosqueId: "b1",
        data: { report: { status: "معتمد", checks: fullChecks, pdfFileId: "pdf-other" } },
      }),
    ];
    fakeDb(donorUser, rows);
    const dash = await opsRouter.createCaller(ctx(donorUser)).donorDashboard();
    expect(dash.mosques.map(m => m.id)).toEqual(["a1"]);
    expect(dash.mosques[0].reports).toEqual([
      { visitId: "v1", date: today, approvedAt: today, score: 100, remarks: 0, pdfFileId: "pdf-ok" },
    ]);
    expect(JSON.stringify(dash)).not.toMatch(/pdf-other|v2/);
  });
});
describe("visit report «ملاحظة: يوجد / لا يوجد»", () => {
  it("maps drafts made with the old تم / لم يتم answers onto the new options", () => {
    const old = {
      status: "مسودة" as const,
      checks: { mh1: { rating: "تم" }, mh2: { rating: "لم يتم", note: "عطل" }, mh3: { rating: "" } },
    } as any;
    const now = currentFormReport(old);
    expect(now.checks.mh1.rating).toBe("لا يوجد");
    expect(now.checks.mh2).toEqual({ rating: "يوجد", note: "عطل" });
    expect(now.checks.mh3.rating).toBe("");
  });
  it("scores the share of items without a remark and lists what «يوجد» still lacks", () => {
    const report = {
      status: "مسودة" as const,
      absentSections: ["wh", "ww", "yd", "mw"],
      checks: {
        mh1: { rating: "يوجد" as const },
        mh2: { rating: "يوجد" as const, note: "تسريب" },
        mh3: { rating: "يوجد" as const, note: "كسر", images: ["p"] },
        mh4: { rating: "لا يوجد" as const },
      },
    };
    expect(reportScore(report)).toMatchObject({ answered: 4, score: 25 });
    expect(itemsMissingNote(report)).toEqual(["mh1"]);
    expect(itemsMissingPhoto(report)).toEqual(["mh1", "mh2"]);
  });
});

describe("owner requests of 2026-12-28", () => {
  const inst = (id = "i1", data = {}) => record(id, "institution", { name: "مؤسسة " + id, status: "نشط", data });
  const mosque = (id: string, institutionId = "i1") => record(id, "mosque", { name: "مسجد " + id, institutionId });
  const donor: OpsActor = { ...employee, id: 9, employeeId: "d1", openId: "d" };
  const donorProfile = record("d1", "employee", {
    name: "حساب مؤسسة",
    institutionId: "i1",
    data: { active: true, scope: "donor" },
  });
  const inserted = (writes: any) =>
    writes.mock.calls.filter((c: any) => c[0] === "insert" && c[1] === opsRecords).map((c: any) => c[2]);

  describe("preventive maintenance plans", () => {
    const data = {
      frequency: "ربعي",
      category: "تكييف",
      subType: "تنظيف الفلاتر",
      description: "تنظيف",
      mosqueIds: ["m1", "m2"],
      startDate: addDays(today, 10),
      leadDays: 14,
    };
    const plan = (extra: Record<string, any> = {}, status = "نشط") =>
      record("p1", "plan", { name: "صيانة التكييف", status, data: { ...data, ...extra } });
    it("computes quarterly and yearly due dates, keeping to short months", () => {
      expect(planDueDates({ frequency: "ربعي", startDate: "2027-01-31" }, "2027-01-01", "2027-12-31")).toEqual([
        "2027-01-31", "2027-04-30", "2027-07-31", "2027-10-31",
      ]);
      expect(planDueDates({ frequency: "سنوي", startDate: "2027-03-01" }, "2028-01-01", "2029-12-31")).toEqual([
        "2028-03-01", "2029-03-01",
      ]);
      expect(addMonths("2027-01-15", -3)).toBe("2026-10-15");
      expect(planPeriodLabel("ربعي", "2027-04-01")).toBe("الربع الثاني 2027");
      expect(checkPlan({ ...data, mosqueIds: [] })).toMatch("مسجد");
      expect(checkPlan(data)).toBeNull();
    });
    it("raises one request per mosque ahead of its date, and never twice", async () => {
      const rows = [mosque("m1"), mosque("m2"), plan()];
      const { writes } = fakeDb(admin, rows);
      expect(await ensurePlanRequests()).toBe(2);
      const requests = inserted(writes);
      expect(requests.map((r: any) => r.mosqueId)).toEqual(["m1", "m2"]);
      expect(requests[0]).toMatchObject({
        kind: "maintenance",
        status: "جديد",
        institutionId: "i1",
        dueDate: data.startDate,
        uniqueKey: `plan:p1:m1:${data.startDate}`,
        data: { planId: "p1", type: "تكييف" },
      });
      const again = fakeDb(admin, [
        ...rows,
        { ...record("r1", "maintenance"), uniqueKey: `plan:p1:m1:${data.startDate}` },
      ]);
      expect(await ensurePlanRequests()).toBe(1);
      expect(inserted(again.writes)[0].mosqueId).toBe("m2");
    });
    it("raises nothing for a paused, deleted or not yet due plan", async () => {
      for (const p of [
        plan({}, "موقوف"),
        { ...plan(), archivedAt: "2026-12-01T00:00:00.000Z" },
        plan({ startDate: addDays(today, 40) }),
      ]) {
        const { writes } = fakeDb(admin, [mosque("m1"), mosque("m2"), p]);
        expect(await ensurePlanRequests()).toBe(0);
        expect(writes).not.toHaveBeenCalled();
      }
    });
    it("is managed by the admin only and validated", async () => {
      const input = { kind: "plan" as const, name: "خطة", status: "نشط", data };
      fakeDb(admin, [mosque("m1"), mosque("m2")]);
      expect((await opsRouter.createCaller(ctx(admin)).save(input)).kind).toBe("plan");
      fakeDb(admin, [mosque("m1"), mosque("m2")]);
      await expect(
        opsRouter.createCaller(ctx(admin)).save({ ...input, data: { ...data, frequency: "يومي" } })
      ).rejects.toThrow("تكرار");
      const { writes } = fakeDb(employee, [
        mosque("m1"),
        record(employee.employeeId!, "employee", { data: { active: true, scope: "all", supervisesAllMosques: true } }),
      ]);
      await expect(opsRouter.createCaller(ctx(employee)).save(input)).rejects.toMatchObject({ code: "FORBIDDEN" });
      expect(writes).not.toHaveBeenCalled();
    });
  });

  it("marks an open request late once per due date, and leaves closed ones alone", async () => {
    const due = addDays(today, -1);
    const open = record("r1", "maintenance", { status: "قيد التنفيذ", dueDate: due });
    const { writes } = fakeDb(admin, [open]);
    expect(await markLateRequests()).toBe(1);
    const row = writes.mock.calls.find(c => c[1] === opsRecords)![2];
    expect(row).toMatchObject({ status: "متأخر", data: { lateMarkedFor: due } });
    for (const other of [
      { ...open, status: "مكتمل" },
      { ...open, status: "ملغي" },
      { ...open, dueDate: today },
      { ...open, dueDate: null },
      { ...open, data: { lateMarkedFor: due } }, // the admin moved it on
    ]) {
      const db = fakeDb(admin, [other]);
      expect(await markLateRequests()).toBe(0);
      expect(db.writes).not.toHaveBeenCalled();
    }
    expect(isLate(record("r", "maintenance", { status: "متأخر", dueDate: null }))).toBe(true);
    expect(isLate(record("r", "maintenance", { status: "ملغي", dueDate: due }))).toBe(false);
  });

  describe("development requests of an institution", () => {
    const input = { title: "مظلات", description: "تظليل الساحة", mosqueId: "m1" };
    const dev = (id: string, institutionId: string, extra: Partial<OpsRecord> = {}) =>
      record(id, "development", {
        institutionId, status: "جديد", createdBy: 9, data: { description: "نص", notes: "داخلي", history: [] }, ...extra,
      });
    it("is submitted for the account's own institution and mosques only", async () => {
      const rows = [donorProfile, inst(), inst("i2"), mosque("m1"), mosque("m2", "i2")];
      const { writes } = fakeDb(donor, rows);
      const saved = await opsRouter.createCaller(ctx(donor)).submitDevelopment(input);
      expect(saved).toMatchObject({ kind: "development", status: "جديد", institutionId: "i1", mosqueId: "m1" });
      expect(inserted(writes)).toHaveLength(1);
      const foreign = fakeDb(donor, rows);
      await expect(
        opsRouter.createCaller(ctx(donor)).submitDevelopment({ ...input, mosqueId: "m2" })
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
      expect(foreign.writes).not.toHaveBeenCalled();
      const worker = record(employee.employeeId!, "employee", { data: { active: true, scope: "mosque", mosqueIds: ["m1"] } });
      for (const actor of [employee, admin]) {
        fakeDb(actor, [...rows, worker]);
        await expect(opsRouter.createCaller(ctx(actor)).submitDevelopment(input)).rejects.toMatchObject({ code: "FORBIDDEN" });
      }
    });
    it("shows an institution only its own requests, without internal notes", () => {
      const rows = [donorProfile, inst(), dev("a", "i1"), dev("b", "i2"), dev("c", "i1", { archivedAt: "2026-12-01T00:00:00.000Z" })];
      const seen = scopeRecords(donor, rows).filter(r => r.kind === "development");
      expect(seen.map(r => r.id)).toEqual(["a"]);
      expect(JSON.stringify(seen)).not.toContain("داخلي");
      const worker = { ...employee };
      expect(
        scopeRecords(worker, [...rows, record(worker.employeeId!, "employee", { data: { active: true, scope: "all", supervisesAllMosques: true } })])
          .some(r => r.kind === "development")
      ).toBe(false);
    });
    it("is answered by the admin with a note; photos only while it is new", async () => {
      fakeDb(admin, [inst(), dev("a", "i1")]);
      const saved = await opsRouter.createCaller(ctx(admin)).transition({ id: "a", status: "قيد الدراسة", note: "ندرسه" });
      expect(saved.data.history.at(-1)).toMatchObject({ status: "قيد الدراسة", note: "ندرسه" });
      fakeDb(donor, [donorProfile, inst(), dev("a", "i1")]);
      await expect(
        opsRouter.createCaller(ctx(donor)).transition({ id: "a", status: "مكتمل", note: "x" })
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
      expect(() => assertAttachmentWriteAccess(donor, dev("a", "i1"))).not.toThrow();
      expect(() => assertAttachmentWriteAccess(donor, dev("a", "i1", { status: "معتمد" }))).toThrow();
      expect(() => assertAttachmentWriteAccess(donor, dev("a", "i1", { createdBy: 5 }))).toThrow();
    });
  });

  it("shows a mosque worker only what their own mosque has in stock", async () => {
    const worker = record(employee.employeeId!, "employee", { data: { active: true, scope: "mosque", mosqueIds: ["m1"] } });
    const balance = (id: string, mosqueId: string, productId: string, quantity: number, extra = {}) =>
      record(id, "balance", { mosqueId, data: { productId, quantity }, ...extra });
    fakeDb(employee, [
      worker, mosque("m1"), mosque("m2"),
      ...["p1", "p2", "p3", "p4"].map(id => record(id, "product", { data: { unit: "علبة" } })),
      balance("b1", "m1", "p1", 4),
      balance("b2", "m1", "p2", 0),
      balance("b3", "m2", "p3", 9),
      balance("b4", "m1", "p4", 5, { archivedAt: "2026-12-01T00:00:00.000Z" }),
    ]);
    const stock = await opsRouter.createCaller(ctx(employee)).myStock();
    expect(stock.items).toEqual([{ productId: "p1", name: "p1", unit: "علبة", quantity: 4 }]);
  });

  describe("transfers and institution reports", () => {
    const transfer = {
      institutionId: "i1", mosqueId: "m1", date: "2026-11-01", amount: 1500.5,
      vendor: "شركة تبريد", category: "الصيانة", description: "صيانة مكيفات", transfer: true,
    };
    const expense = (id: string, extra: Partial<OpsRecord> = {}, amount = 100, data: Record<string, any> = {}) =>
      record(id, "expense", {
        status: "مدونة", institutionId: "i1", mosqueId: "m1", date: "2026-11-05",
        data: { amount, vendor: "مورد أ", category: "الصيانة", ...data }, ...extra,
      });
    const log = (text: string) => ({ history: { sourceText: text } });
    const request = (id: string, status: string, extra: Partial<OpsRecord> = {}) =>
      record(id, "maintenance", {
        mosqueId: "m1", date: "2026-11-02", dueDate: null, status, priority: "عالي",
        createdAt: "2026-11-02T06:00:00.000Z", ...extra,
      });
    const rows = [
      inst(), inst("i2"), mosque("m1"), mosque("m3"), mosque("m2", "i2"), donorProfile,
      record("f1", "funding", { institutionId: "i1", date: "2026-10-01", data: { type: "إيداع", amount: 1000 } }),
      expense("e1"),
      expense("e2", { mosqueId: null }, 50.25, { mosqueIds: ["m1", "m3"], category: "السقيا" }),
      expense("e3", { status: "بانتظار الفاتورة" }, 999),
      expense("e4", { institutionId: "i2", mosqueId: "m2" }, 777, { vendor: "مورد سري" }),
      expense("e5", { date: "2026-10-01" }, 200),
      expense("e6", { archivedAt: "2026-11-06T00:00:00.000Z" }, 666),
      expense("e7", { mosqueId: null }, 40, { category: "رواتب ومصروفات تشغيلية" }),
      request("r1", "مكتمل", {
        completedAt: "2026-11-03T10:00:00.000Z",
        data: { category: "تكييف", description: "عطل", images: ["f1", "f2"], completionImages: ["f2"], actualCost: 4321, supplier: "مورد داخلي", requester: "عامل" },
      }),
      request("r2", "ملغي"),
      request("r3", "قيد التنفيذ", { data: { requester: "عبدالعزيز" } }),
      request("r4", "جديد", { name: "طلب مؤسسة أخرى", mosqueId: "m2" }),
      request("r5", "مكتمل", { date: "2026-10-20" }),
      record("w1", "employee", { name: "عامل", data: { active: true, scope: "mosque", mosqueIds: ["m1"] } }),
    ];
    const november = { period: "monthly" as const, from: "2026-11-01", to: "2026-11-30", institutionId: "i1" };
    it("records a transfer at once for the admin, without an invoice; refused to others", async () => {
      fakeDb(admin, [inst(), mosque("m1")]);
      const saved = await opsRouter.createCaller(ctx(admin)).saveExpense(transfer);
      expect(saved).toMatchObject({ status: "مدونة", name: "تحويل — شركة تبريد", data: { transfer: true, amount: 1500.5 } });
      expect(walletSummary([saved], "i1").spent).toBe(1500.5);
      const db = fakeDb(employee, [
        inst(), mosque("m1"),
        record(employee.employeeId!, "employee", { data: { active: true, scope: "all", supervisesAllMosques: true, finance: true } }),
      ]);
      await expect(opsRouter.createCaller(ctx(employee)).saveExpense(transfer)).rejects.toMatchObject({ code: "FORBIDDEN" });
      expect(db.writes).not.toHaveBeenCalled();
    });
    it("splits a shared amount equally between mosques of the institution", async () => {
      const shared = { ...transfer, mosqueId: null, mosqueIds: ["m1", "m3"], amount: 100.01 };
      fakeDb(admin, [inst(), mosque("m1"), mosque("m3")]);
      const saved = await opsRouter.createCaller(ctx(admin)).saveExpense(shared);
      expect(walletSummary([saved], "i1").byMosque).toEqual([
        { mosqueId: "m1", amount: 50.01 },
        { mosqueId: "m3", amount: 50 },
      ]);
      const { writes } = fakeDb(admin, [inst(), inst("i2"), mosque("m1"), mosque("m2", "i2")]);
      await expect(
        opsRouter.createCaller(ctx(admin)).saveExpense({ ...shared, mosqueIds: ["m1", "m2"] })
      ).rejects.toThrow("لا يتبع");
      expect(writes).not.toHaveBeenCalled();
    });
    it("keeps recorded unequal shares until the amount or the mosques change", async () => {
      const shares = [{ mosqueId: "m1", amount: 70 }, { mosqueId: "m3", amount: 30 }];
      const entry = expense("e9", { mosqueId: null }, 100, { mosqueIds: ["m1", "m3"], shares });
      const byMosque = (r: OpsRecord) => walletSummary([r], "i1").byMosque.map(m => m.amount);
      expect(byMosque(entry)).toEqual([70, 30]);
      expect(byMosque(expense("e9", { mosqueId: null }, 90, { mosqueIds: ["m1", "m3"], shares }))).toEqual([45, 45]);
      const edit = { ...transfer, id: "e9", mosqueId: null, mosqueIds: ["m1", "m3"] };
      fakeDb(admin, [inst(), mosque("m1"), mosque("m3"), entry]);
      const kept = await opsRouter.createCaller(ctx(admin)).saveExpense({ ...edit, amount: 100 });
      expect(byMosque(kept)).toEqual([70, 30]);
      fakeDb(admin, [inst(), mosque("m1"), mosque("m3"), entry]);
      const changed = await opsRouter.createCaller(ctx(admin)).saveExpense({ ...edit, amount: 120 });
      expect(changed.data.shares).toBeUndefined();
      expect(byMosque(changed)).toEqual([60, 60]);
    });
    it("computes the monthly figures of one institution only", () => {
      const report = buildInstitutionReport(rows, { ...november, type: "both" });
      const f = report.finance!;
      expect(f).toMatchObject({ total: 190.25, operations: 3, served: 2, remaining: 609.75, operating: 40 });
      expect(f.tracks.map(x => x.amount)).toEqual([100, 50.25, 0, 0]);
      expect(f.mosques.map(m => [m.mosque, m.operations, m.total])).toEqual([
        ["مسجد m1", 2, 125.13],
        ["مسجد m3", 1, 25.12],
      ]);
      const x = report.technical!;
      expect(x).toMatchObject({ total: 2, done: 1, open: 1, documented: 1, untimed: 0 });
      expect(x.sla[0]).toMatchObject({ closed: 1, within: 1, after: 0 });
      expect(x.entries.map(e => e.account).sort()).toEqual(["حساب المسجد", "عبدالعزيز (يعمر)"]);
      expect(x.requests[0]).toMatchObject({ id: "r1", photo: "f2", title: "تكييف - عطل" });
      expect(JSON.stringify(report)).not.toMatch(/سري|4321|داخلي|مؤسسة أخرى/);
      expect(buildInstitutionReport(rows, { ...november, type: "financial" }).technical).toBeNull();
      expect(buildInstitutionReport(rows, { ...november, type: "technical" }).finance).toBeNull();
    });
    it("computes the half-year months, quarters and wallet", () => {
      const report = buildInstitutionReport(rows, {
        type: "technical", period: "half", from: "2026-07-01", to: "2026-12-31", institutionId: "i1",
      });
      expect(report).toMatchObject({ type: "financial", technical: null });
      const f = report.finance!;
      expect(f.months.map(m => m.total)).toEqual([0, 0, 0, 200, 150.25, 0]);
      expect(f.quarters.map(q => q.total)).toEqual([0, 350.25]);
      expect(f).toMatchObject({ available: 1000, total: 390.25, remaining: 609.75 });
    });
    it("accepts only whole months and calendar halves", () => {
      expect(reportRange("monthly", "2026-11")).toEqual({ from: "2026-11-01", to: "2026-11-30" });
      expect(reportRange("half", "2026-07")).toEqual({ from: "2026-07-01", to: "2026-12-31" });
      for (const [p, s] of [["half", "2026-04"], ["quarter", "2026-01"], ["monthly", "2026-13"], ["monthly", ""]])
        expect(reportRange(p, s)).toBeNull();
    });
    it("measures the response time against the approved targets", () => {
      // Thursday 2026-11-05 09:00 Riyadh: five working days end on Thursday the 12th.
      const created = "2026-11-05T06:00:00.000Z";
      expect(new Date(responseDeadline(created, "عالي")).toISOString()).toBe("2026-11-07T06:00:00.000Z");
      expect(new Date(responseDeadline(created, "متوسط")).toISOString()).toBe("2026-11-12T06:00:00.000Z");
      expect(new Date(responseDeadline(created, "منخفض")).toISOString()).toBe("2026-12-05T06:00:00.000Z");
      // The log text of an imported request: the first «مكتمل», in Riyadh time.
      const text =
        "تعديل الحالة: قيد العمل ← مكتمل عبدالعزيز نوفمبر 15, 2026 14:59:15 تعديل الحالة: مكتمل ← قيد العمل عبدالعزيز نوفمبر 15, 2026 14:58:57 تعديل الحالة: مقبول ← مكتمل Reviewable Id: - ← 26 عبدالعزيز نوفمبر 15, 2026 14:56:22 تعديل الحالة: قيد الانتظار ← مقبول مساجد نوفمبر 12, 2026 16:25:04";
      const imported = request("x", "مكتمل", {
        priority: "متوسط",
        data: { ...log(text), importProvenance: { sourceCreatedAt: "2026-11-11T12:36:52.000000Z" } },
      });
      expect(firstCompletedAt(imported)).toBe("2026-11-15T11:56:22.000Z");
      expect(requestClosure(imported)).toBe("within");
      expect(requestClosure({ ...imported, priority: "عالي" })).toBe("after");
      expect(requestClosure(request("y", "مكتمل"))).toBe("unknown");
      const renamed = { history: [{ status: "مكتمل", at: "2026-12-28T00:00:00.000Z", renamed: true }] };
      expect(requestClosure(request("y", "مكتمل", { data: renamed }))).toBe("unknown");
      expect(requestClosure(request("z", "متأخر"))).toBe("open");
    });
    it("keeps the imported log when a stage is added", () => {
      const moved = withHistory(log("السجل الأصلي"), { status: "قيد التنفيذ" });
      expect(moved.sourceHistory).toEqual({ sourceText: "السجل الأصلي" });
      expect(moved.history).toEqual([{ status: "قيد التنفيذ" }]);
      expect(withHistory(moved, { status: "مكتمل" })).toMatchObject({
        sourceHistory: { sourceText: "السجل الأصلي" },
        history: [{ status: "قيد التنفيذ" }, { status: "مكتمل" }],
      });
    });
    it("gives an institution its own report whatever it asks for; closed to field staff", async () => {
      const ask = { period: "monthly", start: "2026-11", type: "financial", institutionId: "i2" };
      fakeDb(donor, rows);
      expect((await institutionReportPdf(donor, ask)).fileName).toContain("مؤسسة i1");
      fakeDb(admin, rows);
      expect((await institutionReportPdf(admin, ask)).fileName).toContain("مؤسسة i2");
      const executive = record(employee.employeeId!, "employee", { data: { active: true, scope: "executive" } });
      fakeDb(employee, [...rows, executive]);
      expect((await institutionReportPdf(employee, ask)).fileName).toContain("مؤسسة i2");
      const monitor = record(employee.employeeId!, "employee", { data: { active: true, scope: "all", supervisesAllMosques: true, finance: true } });
      fakeDb(employee, [...rows, monitor]);
      await expect(institutionReportPdf(employee, ask)).rejects.toMatchObject({ code: "FORBIDDEN" });
      for (const [bad, message] of [
        [{ ...ask, institutionId: null }, "المؤسسة"],
        [{ ...ask, start: "2999-01" }, "لم تبدأ"],
        [{ ...ask, period: "quarter" }, "الشهر"],
        [{ ...ask, type: "toString" }, "نوع"],
      ] as const) {
        fakeDb(admin, rows);
        await expect(institutionReportPdf(admin, bad)).rejects.toThrow(message);
      }
    });
    it("renders both templates, with and without artwork and data", async () => {
      const fs = await import("node:fs");
      const png = { fileName: "p.png", mimeType: "image/png", bytes: fs.readFileSync("client/public/brand/yaamur-logo.png") };
      const none = { logo: null, cover: null, photos: new Map(), issuedAt: "2026-12-28" };
      const art = { ...none, logo: png, cover: png, photos: new Map([["f2", png]]) };
      const half = { type: "both" as const, period: "half" as const, from: "2026-07-01", to: "2026-12-31", institutionId: "i1" };
      for (const type of ["financial", "technical", "both"] as const) {
        const bytes = await renderMonthlyReport({ ...art, report: buildInstitutionReport(rows, { ...november, type }) });
        expect(bytes.subarray(0, 5).toString()).toBe("%PDF-");
      }
      for (const [render, input] of [
        [renderMonthlyReport, { ...november, type: "both" as const }],
        [renderHalfYearReport, half],
      ] as const) {
        const empty = buildInstitutionReport([inst(), mosque("m1")], input);
        expect((await render({ ...none, report: empty })).length).toBeGreaterThan(5000);
        expect((await render({ ...art, report: buildInstitutionReport(rows, input) })).length).toBeGreaterThan(5000);
      }
    });
  });
});
