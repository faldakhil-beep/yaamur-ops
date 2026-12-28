import { z } from "zod";
import { ENTITY_KINDS } from "../shared/ops";
import { protectedProcedure, router } from "./_core/trpc";
import {
  assertWritable,
  claimAdmin,
  assignContractor,
  completeTask,
  contractorRespond,
  contractorUpdate,
  donorDashboard,
  ensurePlanRequests,
  generateVisits,
  isIsoDate,
  issueMyStock,
  listAudit,
  markContractorSeen,
  myMosqueStock,
  listFiles,
  patchSettings,
  previewAs,
  removeRecord,
  saveOpsRecord,
  setOpsUser,
  snapshot,
  stockMove,
  submitDevelopment,
  transitionRecord,
} from "./ops-service";
import {
  financeOverview,
  recordExpense,
  saveExpense,
  saveFunding,
  voidFinanceEntry,
} from "./finance-service";

const id = z.string().trim().min(1).max(64);
const data = z
  .record(z.string(), z.any())
  .refine(
    v => Buffer.byteLength(JSON.stringify(v)) <= 1024 * 1024,
    "بيانات السجل كبيرة جداً"
  );
const date = z.string().refine(isIsoDate, "تاريخ صحيح بصيغة YYYY-MM-DD مطلوب");
const saveInput = z
  .object({
    id: id.optional(),
    kind: z.enum(ENTITY_KINDS),
    name: z.string().trim().min(1).max(500),
    status: z.string().min(1).max(100).optional(),
    priority: z.string().min(1).max(40).optional(),
    institutionId: id.nullable().optional(),
    mosqueId: id.nullable().optional(),
    assigneeId: id.nullable().optional(),
    date: date.nullable().optional(),
    dueDate: date.nullable().optional(),
    completedAt: z.string().nullable().optional(),
    data: data.optional(),
  })
  .strict();

/**
 * All procedures require authentication; every mutation is refused for the view-only
 * executive account before reaching the service.
 */
const opsProcedure = protectedProcedure.use(async ({ ctx, type, next }) => {
  if (type === "mutation") await assertWritable(ctx.user);
  return next();
});

/** All procedures require real OAuth authentication. Service re-reads the actual DB actor on every operation. */
export const opsRouter = router({
  snapshot: opsProcedure.query(({ ctx }) => snapshot(ctx.user)),
  save: opsProcedure
    .input(saveInput)
    .mutation(async ({ ctx, input }) => {
      const saved = await saveOpsRecord(ctx.user, input);
      // A new or changed plan raises what is already due at once; the timer repeats it anyway.
      if (saved.kind === "plan")
        await ensurePlanRequests().catch(e => console.error("Plan requests failed:", e?.message));
      return saved;
    }),
  submitDevelopment: opsProcedure
    .input(
      z
        .object({
          title: z.string().trim().min(1).max(200),
          description: z.string().trim().min(1).max(5000),
          mosqueId: id.nullable().optional(),
        })
        .strict()
    )
    .mutation(({ ctx, input }) => submitDevelopment(ctx.user, input)),
  remove: opsProcedure
    .input(z.object({ id }).strict())
    .mutation(({ ctx, input }) => removeRecord(ctx.user, input.id)),
  transition: opsProcedure
    .input(
      z
        .object({
          id,
          status: z.string().min(1).max(100),
          note: z.string().min(1).max(10000),
          data: data.optional(),
        })
        .strict()
    )
    .mutation(({ ctx, input }) => transitionRecord(ctx.user, input)),
  stockMove: opsProcedure
    .input(
      z
        .object({
          mosqueId: id,
          productId: id,
          quantity: z.number().finite(),
          type: z.enum(["supply", "issue", "adjust"]),
          unit: z.string().min(1).max(40).optional(),
          date,
          supplier: z.string().max(500).optional(),
          notes: z.string().max(10000).optional(),
        })
        .strict()
    )
    .mutation(({ ctx, input }) => stockMove(ctx.user, input)),
  myStock: opsProcedure.query(({ ctx }) => myMosqueStock(ctx.user)),
  donorDashboard: opsProcedure.query(({ ctx }) => donorDashboard(ctx.user)),
  assignContractor: opsProcedure
    .input(z.object({ id, contractorId: id.nullable() }).strict())
    .mutation(({ ctx, input }) => assignContractor(ctx.user, input)),
  markContractorSeen: opsProcedure
    .input(z.object({ id }).strict())
    .mutation(({ ctx, input }) => markContractorSeen(ctx.user, input)),
  contractorRespond: opsProcedure
    .input(
      z
        .object({
          id,
          decision: z.enum(["accept", "reject"]),
          reason: z.string().trim().max(1000).optional(),
        })
        .strict()
    )
    .mutation(({ ctx, input }) => contractorRespond(ctx.user, input)),
  contractorUpdate: opsProcedure
    .input(
      z
        .object({
          id,
          action: z.enum(["update", "done"]),
          note: z.string().trim().min(1).max(2000),
          imageIds: z.array(id).max(10),
        })
        .strict()
    )
    .mutation(({ ctx, input }) => contractorUpdate(ctx.user, input)),
  previewAs: opsProcedure
    .input(z.object({ employeeId: id, start: z.boolean().optional() }).strict())
    .query(({ ctx, input }) => previewAs(ctx.user, input)),
  issueMyStock: opsProcedure
    .input(
      z
        .object({
          productId: id,
          quantity: z.number().finite().positive().max(100000),
          notes: z.string().max(500).optional(),
        })
        .strict()
    )
    .mutation(({ ctx, input }) => issueMyStock(ctx.user, input)),
  completeTask: opsProcedure
    .input(
      z
        .object({
          id,
          note: z.string().trim().min(1).max(10000),
          noUpdates: z.boolean().optional(),
        })
        .strict()
    )
    .mutation(({ ctx, input }) => completeTask(ctx.user, input)),
  generateVisits: opsProcedure
    .input(z.object({ scheduleId: id, from: date, to: date }).strict())
    .mutation(({ ctx, input }) => generateVisits(ctx.user, input)),
  audit: opsProcedure
    .input(z.object({ id }).strict())
    .query(({ ctx, input }) => listAudit(ctx.user, input.id)),
  files: opsProcedure
    .input(z.object({ id }).strict())
    .query(({ ctx, input }) => listFiles(ctx.user, input.id)),
  setUser: opsProcedure
    .input(
      z
        .object({
          id: z.number().int().positive(),
          role: z.enum(["admin", "user"]),
          active: z.boolean(),
          employeeId: id.nullable().optional(),
        })
        .strict()
    )
    .mutation(({ ctx, input }) => setOpsUser(ctx.user, input)),
  claimAdmin: opsProcedure
    .input(z.object({ code: z.string().min(8).max(512) }).strict())
    .mutation(({ ctx, input }) => claimAdmin(ctx.user, input.code)),
  settings: opsProcedure
    .input(z.object({ patch: data }).strict())
    .mutation(({ ctx, input }) => patchSettings(ctx.user, input.patch)),
  financeOverview: opsProcedure.query(({ ctx }) => financeOverview(ctx.user)),
  saveExpense: opsProcedure
    .input(
      z
        .object({
          id: id.optional(),
          institutionId: id.nullable().optional(),
          mosqueId: id.nullable().optional(),
          mosqueIds: z.array(id).max(200).optional(),
          maintenanceId: id.nullable().optional(),
          date: z.string().max(10),
          amount: z.number().finite(),
          vendor: z.string().max(300),
          invoiceNo: z.string().max(100).optional(),
          category: z.string().max(100),
          description: z.string().max(2000).optional(),
          transfer: z.boolean().optional(),
        })
        .strict()
    )
    .mutation(({ ctx, input }) => saveExpense(ctx.user, input)),
  recordExpense: opsProcedure
    .input(z.object({ id }).strict())
    .mutation(({ ctx, input }) => recordExpense(ctx.user, input.id)),
  saveFunding: opsProcedure
    .input(
      z
        .object({
          id: id.optional(),
          institutionId: id,
          type: z.string().max(20),
          date: z.string().max(10),
          amount: z.number().finite(),
          source: z.string().max(300).optional(),
          notes: z.string().max(2000).optional(),
        })
        .strict()
    )
    .mutation(({ ctx, input }) => saveFunding(ctx.user, input)),
  voidFinance: opsProcedure
    .input(z.object({ id, reason: z.string().max(1000) }).strict())
    .mutation(({ ctx, input }) => voidFinanceEntry(ctx.user, input)),
});
