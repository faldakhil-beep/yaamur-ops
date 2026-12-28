import { createTRPCUntypedClient, httpBatchLink } from "@trpc/client";
import superjson from "superjson";
import { COOKIE_NAME } from "@shared/const";
import type {
  OpsSnapshot,
  SaveRecord,
  OpsRecord,
  AuditEntry,
  OpsFile,
} from "@shared/ops";
import type { DonorDashboard } from "@shared/ops-indicators";
import { READ_ONLY_MESSAGE } from "./access";
export interface FinanceOverview {
  canFund: boolean;
  institutions: { id: string; name: string }[];
  mosques: { id: string; name: string; institutionId: string | null }[];
  maintenance: { id: string; name: string; mosqueId: string | null; code: string | null; status: string }[];
  entries: OpsRecord[];
  files: Record<string, number>;
}
export interface ExpenseInput {
  id?: string;
  institutionId?: string | null;
  mosqueId?: string | null;
  /** Several mosques sharing the amount equally, instead of mosqueId. */
  mosqueIds?: string[];
  maintenanceId?: string | null;
  date: string;
  amount: number;
  vendor: string;
  invoiceNo?: string;
  category: string;
  description?: string;
  /** An amount already transferred to a provider: recorded at once, no invoice needed. */
  transfer?: boolean;
}
export interface FundingInput {
  id?: string;
  institutionId: string;
  type: string;
  date: string;
  amount: number;
  source?: string;
  notes?: string;
}
export interface MyStock {
  mosque: { id: string; name: string };
  items: { productId: string; name: string; unit: string; quantity: number }[];
  recent: {
    id: string;
    date: string | null;
    productName: string;
    quantity: number;
    unit: string;
    notes: string | null;
    actorName: string | null;
  }[];
}
function sessionHeaders(): Record<string, string> {
  try {
    const raw = sessionStorage.getItem("manus-cookie");
    const pair = raw
      ?.split(";")
      .find(s => s.trim().startsWith(COOKIE_NAME + "="));
    const token = pair?.trim().slice(COOKIE_NAME.length + 1);
    return token ? { Authorization: `Bearer ${token}` } : {};
  } catch {
    return {};
  }
}
const rpc = createTRPCUntypedClient({
  links: [
    httpBatchLink({
      url: "/api/trpc",
      transformer: superjson,
      headers: sessionHeaders,
      fetch: (input, init) => fetch(input, { ...init, credentials: "include" }),
    }),
  ],
});
/**
 * "View as" preview is strictly read-only: while it is on, every mutation is refused here,
 * before any request leaves the browser (the admin's own session is still the one in use).
 */
export const PREVIEW_READ_ONLY =
  "وضع المعاينة للعرض فقط؛ لا يمكن الحفظ أو الرفع نيابة عن الموظف. أنهِ المعاينة أولًا.";
let previewMode = false;
export function setPreviewMode(on: boolean) {
  previewMode = on;
}
export function isPreviewMode() {
  return previewMode;
}
/** View-only executive account: writes are refused here too (the server refuses them anyway). */
let readOnlyAccount = false;
export function setReadOnlyAccount(on: boolean) {
  readOnlyAccount = on;
}
const READ_ONLY_ALLOWED = new Set(["tools.exportRecords"]);
function mutation(path: string, input?: unknown): Promise<unknown> {
  if (previewMode) return Promise.reject(new Error(PREVIEW_READ_ONLY));
  if (readOnlyAccount && !READ_ONLY_ALLOWED.has(path))
    return Promise.reject(new Error(READ_ONLY_MESSAGE));
  return rpc.mutation(path, input);
}
export const api = {
  previewAs: (employeeId: string, start = false) =>
    rpc.query("ops.previewAs", { employeeId, start }) as Promise<{
      snapshot: OpsSnapshot;
      stock: MyStock | null;
      donor: DonorDashboard | null;
    }>,
  donorDashboard: () => rpc.query("ops.donorDashboard") as Promise<DonorDashboard>,
  submitDevelopment: (input: { title: string; description: string; mosqueId: string | null }) =>
    mutation("ops.submitDevelopment", input) as Promise<OpsRecord>,
  assignContractor: (id: string, contractorId: string | null) =>
    mutation("ops.assignContractor", { id, contractorId }) as Promise<OpsRecord>,
  contractorRespond: (input: { id: string; decision: "accept" | "reject"; reason?: string }) =>
    mutation("ops.contractorRespond", input) as Promise<OpsRecord | { rejected: true }>,
  contractorUpdate: (input: {
    id: string;
    action: "update" | "done";
    note: string;
    imageIds: string[];
  }) => mutation("ops.contractorUpdate", input) as Promise<OpsRecord>,
  approveVisitReport: (id: string) =>
    mutation("tools.approveVisitReport", { id }) as Promise<{ success: true; fileId: string }>,
  returnVisitReport: (id: string, note: string) =>
    mutation("tools.returnVisitReport", { id, note }) as Promise<{ success: true }>,
  submitVisitReport: (id: string) =>
    mutation("tools.submitVisitReport", { id }) as Promise<{
      success: true;
      fileId: string;
    }>,
  markContractorSeen: (id: string) =>
    mutation("ops.markContractorSeen", { id }) as Promise<{ success: true }>,
  snapshot: () => rpc.query("ops.snapshot") as Promise<OpsSnapshot>,
  save: (input: SaveRecord) =>
    mutation("ops.save", input) as Promise<OpsRecord>,
  remove: (id: string) => mutation("ops.remove", { id }),
  transition: (input: {
    id: string;
    status: string;
    note: string;
    data?: Record<string, any>;
  }) => mutation("ops.transition", input) as Promise<OpsRecord>,
  stockMove: (input: {
    mosqueId: string;
    productId: string;
    quantity: number;
    type: "supply" | "issue" | "adjust";
    unit?: string;
    date: string;
    supplier?: string;
    notes?: string;
  }) => mutation("ops.stockMove", input),
  myStock: () => rpc.query("ops.myStock") as Promise<MyStock>,
  issueMyStock: (input: { productId: string; quantity: number; notes?: string }) =>
    mutation("ops.issueMyStock", input) as Promise<{ quantity: number }>,
  completeTask: (input: { id: string; note: string; noUpdates?: boolean }) =>
    mutation("ops.completeTask", input),
  generateVisits: (input: { scheduleId: string; from: string; to: string }) =>
    mutation("ops.generateVisits", input) as Promise<{ created: number }>,
  audit: (id: string) =>
    rpc.query("ops.audit", { id }) as Promise<AuditEntry[]>,
  files: (id: string) => rpc.query("ops.files", { id }) as Promise<OpsFile[]>,
  financeOverview: () => rpc.query("ops.financeOverview") as Promise<FinanceOverview>,
  saveExpense: (input: ExpenseInput) => mutation("ops.saveExpense", input) as Promise<OpsRecord>,
  recordExpense: (id: string) => mutation("ops.recordExpense", { id }) as Promise<OpsRecord>,
  saveFunding: (input: FundingInput) => mutation("ops.saveFunding", input) as Promise<OpsRecord>,
  voidFinance: (id: string, reason: string) =>
    mutation("ops.voidFinance", { id, reason }) as Promise<{ success: true }>,
  setUser: (input: {
    id: number;
    role: "admin" | "user";
    active: boolean;
    employeeId?: string | null;
  }) => mutation("ops.setUser", input),
  claimAdmin: (code: string) => mutation("ops.claimAdmin", { code }),
  settings: (patch: Record<string, any>) =>
    mutation("ops.settings", { patch }),
  upload: (input: {
    recordId: string;
    fileName: string;
    mimeType: string;
    base64: string;
  }) => mutation("tools.upload", input) as Promise<OpsFile>,
  export: (input: {
    format: "xlsx" | "pdf" | "pptx";
    kind?: string;
    ids?: string[];
    reportId?: string;
  }) =>
    mutation("tools.export", input) as Promise<{
      base64: string;
      fileName: string;
      mimeType: string;
    }>,
  analyzePdf: (fileId: string) =>
    mutation("tools.analyzePdf", { fileId }) as Promise<{
      data: Record<string, any>;
      warnings: string[];
      model: string;
    }>,
  parseExcel: (input: { base64: string; fileName: string }) =>
    mutation("tools.parseExcel", input) as Promise<{
      rows: any[];
      columns: string[];
    }>,
  backup: () =>
    mutation("tools.backup") as Promise<{
      id: string;
      fileName: string;
      records: number;
      files: number;
    }>,
  downloadBackup: (id: string) =>
    mutation("tools.downloadBackup", { id }) as Promise<{
      base64: string;
      fileName: string;
      mimeType: string;
    }>,
  scheduleBackup: (origin: string) =>
    mutation("tools.scheduleBackup", { origin }),
  previewImport: (input: { sourceName: string; rows: any[] }) =>
    mutation("migration.preview", input) as Promise<{
      validRows: any[];
      errors: { row: number; reason: string }[];
      duplicates: number;
      total: number;
    }>,
  commitImport: (input: {
    sourceName: string;
    rows: any[];
    expectedCounts?: Record<string, number>;
  }) =>
    mutation("migration.commit", input) as Promise<{
      imported: number;
      skipped: number;
      errors: any[];
      counts: Record<string, number>;
      batchId: string;
    }>,
  importHistory: () => rpc.query("migration.history") as Promise<any[]>,
};
export async function fileBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1]);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}
export function downloadResult(result: {
  base64: string;
  fileName: string;
  mimeType: string;
}) {
  const bytes = Uint8Array.from(atob(result.base64), c => c.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: result.mimeType }));
  const link = document.createElement("a");
  link.href = url;
  link.download = result.fileName;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
/** Fetches a private attachment with the session and returns an object URL (caller revokes). */
export async function fileObjectUrl(id: string): Promise<string> {
  const response = await fetch("/api/ops/files/" + encodeURIComponent(id), {
    credentials: "include",
    headers: sessionHeaders(),
  });
  if (!response.ok) throw new Error("تعذر عرض الصورة");
  return URL.createObjectURL(await response.blob());
}
/** Reading only, so a plain GET: works on the executive's view-only account too. */
export async function downloadInstitutionReport(input: {
  period: string;
  start: string;
  type: string;
  institutionId?: string;
}) {
  const query = new URLSearchParams({ period: input.period, start: input.start, type: input.type });
  if (input.institutionId) query.set("institutionId", input.institutionId);
  const response = await fetch("/api/ops/institution-report?" + query, {
    credentials: "include",
    headers: sessionHeaders(),
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new Error(body?.error || "تعذر تجهيز التقرير، حاول مرة أخرى.");
  }
  const name = /filename\*=UTF-8''([^;]+)/.exec(response.headers.get("Content-Disposition") ?? "");
  const url = URL.createObjectURL(await response.blob());
  const a = document.createElement("a");
  a.href = url;
  a.download = name ? decodeURIComponent(name[1]) : "تقرير.pdf";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
export async function downloadFile(id: string, name: string) {
  const response = await fetch("/api/ops/files/" + encodeURIComponent(id), {
    credentials: "include",
    headers: sessionHeaders(),
  });
  if (!response.ok)
    throw new Error("تعذر تنزيل المرفق أو لا توجد صلاحية للوصول إليه");
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
