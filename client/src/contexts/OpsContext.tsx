import {
  createContext,
  useContext,
  useState,
  useCallback,
  useEffect,
  useRef,
  type ReactNode,
} from "react";
import type { OpsSnapshot, SaveRecord } from "@shared/ops";
import { api, setPreviewMode, setReadOnlyAccount, type MyStock } from "@/lib/ops-api";
import { toast } from "sonner";
import type { DonorDashboard } from "@shared/ops-indicators";
import { executiveMayView } from "@shared/executive-view";
/** Who can be previewed, captured from the viewer's own snapshot before previewing. */
export interface PreviewOption {
  employeeId: string;
  name: string;
  account: string | null; // login e-mail, or null when the employee has no login account
  role: string;
  institution: boolean; // an institution's follow-up account
}
interface OpsContextValue {
  snapshot: OpsSnapshot | null;
  records: OpsSnapshot["records"];
  user: OpsSnapshot["user"] | null;
  users: OpsSnapshot["users"];
  loading: boolean;
  error: string | null;
  busy: boolean;
  refresh: () => Promise<void>;
  save: (input: SaveRecord) => Promise<any>;
  transition: (input: {
    id: string;
    status: string;
    note: string;
    data?: Record<string, any>;
  }) => Promise<any>;
  remove: (id: string) => Promise<any>;
  run: <T>(fn: () => Promise<T>, message?: string) => Promise<T>;
  /** Read-only "view as" preview: every account for the admin, institutions and workers for the executive. */
  preview: PreviewOption | null;
  previewStock: MyStock | null;
  previewDonor: DonorDashboard | null;
  previewOptions: PreviewOption[];
  canPreview: boolean;
  /** The viewer is the executive director, who is not told who has a login. */
  executivePreview: boolean;
  startPreview: (employeeId: string) => Promise<void>;
  stopPreview: () => Promise<void>;
}
const Context = createContext<OpsContextValue | null>(null);
// Only the previewed employee id is kept (per tab); the server re-checks the viewer on every call.
const PREVIEW_KEY = "yaamur-preview-as";
function readPreviewKey(): string | null {
  try {
    return sessionStorage.getItem(PREVIEW_KEY);
  } catch {
    return null;
  }
}
function writePreviewKey(id: string | null) {
  try {
    if (id) sessionStorage.setItem(PREVIEW_KEY, id);
    else sessionStorage.removeItem(PREVIEW_KEY);
  } catch {
    // Preview simply will not survive a reload.
  }
}
export const roleLabel = (data: Record<string, any>) =>
  data.scope === "executive"
    ? "المدير التنفيذي · اطلاع فقط"
    : data.scope === "donor"
    ? "متابعة أداء · مؤسسة مانحة"
    : data.scope === "contractor"
    ? "مقاول"
    :
  data.scope === "all" || (data.scope === undefined && data.supervisesAllMosques === true)
    ? "مراقب ميداني"
    : data.scope === "institution"
      ? "مشرف"
      : "موظف مسجد";
function optionsFrom(s: OpsSnapshot): PreviewOption[] {
  const accountOf = new Map(
    s.users.filter(u => u.employeeId).map(u => [u.employeeId!, u.email || "حساب دخول"])
  );
  return s.records
    .filter(r => r.kind === "employee" && !r.archivedAt && r.data.active !== false)
    .filter(r => s.user.role === "admin" || executiveMayView(r))
    .map(r => ({
      employeeId: r.id,
      name: r.name,
      account: accountOf.get(r.id) ?? null,
      role: roleLabel(r.data),
      institution: r.data.scope === "donor",
    }))
    .sort(
      (a, b) =>
        Number(!a.account) - Number(!b.account) || a.name.localeCompare(b.name, "ar")
    );
}
export function OpsProvider({ children }: { children: ReactNode }) {
  const [snapshot, setSnapshot] = useState<OpsSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<PreviewOption | null>(null);
  const [previewStock, setPreviewStock] = useState<MyStock | null>(null);
  const [previewDonor, setPreviewDonor] = useState<DonorDashboard | null>(null);
  const [previewOptions, setPreviewOptions] = useState<PreviewOption[]>([]);
  const [canPreview, setCanPreview] = useState(false);
  const [executivePreview, setExecutivePreview] = useState(false);
  const previewRef = useRef<string | null>(null);
  const refresh = useCallback(async () => {
    const target = previewRef.current;
    try {
      if (target) {
        const result = await api.previewAs(target);
        if (previewRef.current !== target) return; // switched meanwhile
        setSnapshot(result.snapshot);
        setPreviewStock(result.stock);setPreviewDonor(result.donor);
      } else {
        const s = await api.snapshot();
        if (previewRef.current) return;
        setSnapshot(s);
        setReadOnlyAccount(s.user.role !== "admin" && s.user.executive === true);
        const executive = s.user.role !== "admin" && s.user.executive === true;
        const viewer = s.user.active && (s.user.role === "admin" || executive);
        setCanPreview(viewer);
        setExecutivePreview(executive);
        if (viewer) {
          const options = optionsFrom(s);
          setPreviewOptions(options);
          // Resume a preview after a page reload in the same tab.
          const resume = readPreviewKey();
          const option = resume && options.find(o => o.employeeId === resume);
          if (option) {
            const result = await api.previewAs(option.employeeId);
            previewRef.current = option.employeeId;
            setPreviewMode(true);
            setPreview(option);
            setSnapshot(result.snapshot);
            setPreviewStock(result.stock);setPreviewDonor(result.donor);
          } else if (resume) writePreviewKey(null);
        } else writePreviewKey(null);
      }
      setError(null);
    } catch (e: any) {
      setError(e.message || "تعذر تحميل بيانات التشغيل");
    } finally {
      setLoading(false);
    }
  }, []);
  // Hide edit controls whenever the shown user is the view-only executive
  // (their own session, or the admin previewing their account).
  const shownExecutive = snapshot?.user.executive === true;
  useEffect(() => {
    document.body.classList.toggle("exec-readonly", shownExecutive);
  }, [shownExecutive]);
  useEffect(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), 60000);
    return () => clearInterval(timer);
  }, [refresh]);
  const startPreview = useCallback(
    async (employeeId: string) => {
      const option = previewOptions.find(o => o.employeeId === employeeId);
      if (!option) return;
      setBusy(true);
      try {
        const result = await api.previewAs(employeeId, true);
        previewRef.current = employeeId;
        writePreviewKey(employeeId);
        setPreviewMode(true);
        setPreview(option);
        setSnapshot(result.snapshot);
        setPreviewStock(result.stock);setPreviewDonor(result.donor);
        window.history.pushState(null, "", "/");
        window.dispatchEvent(new PopStateEvent("popstate"));
        toast.info(`تعرض الآن المنصة كما يراها ${option.name} (للعرض فقط)`);
      } catch (e: any) {
        toast.error(e.message || "تعذر بدء المعاينة");
      } finally {
        setBusy(false);
      }
    },
    [previewOptions]
  );
  const stopPreview = useCallback(async () => {
    previewRef.current = null;
    writePreviewKey(null);
    setPreviewMode(false);
    setPreview(null);
    setPreviewStock(null);
    setPreviewDonor(null);
    window.history.pushState(null, "", "/");
    window.dispatchEvent(new PopStateEvent("popstate"));
    await refresh();
  }, [refresh]);
  async function run<T>(fn: () => Promise<T>, message = "تم حفظ التحديث") {
    setBusy(true);
    try {
      const result = await fn();
      await refresh();
      if (message) toast.success(message);
      return result;
    } catch (e: any) {
      toast.error(e.message || "تعذر تنفيذ العملية");
      throw e;
    } finally {
      setBusy(false);
    }
  }
  return (
    <Context.Provider
      value={{
        snapshot,
        records: snapshot?.records ?? [],
        user: snapshot?.user ?? null,
        users: snapshot?.users ?? [],
        loading,
        error,
        busy,
        refresh,
        run,
        save: input => run(() => api.save(input)),
        transition: input => run(() => api.transition(input)),
        remove: id =>
          run(() => api.remove(id), "تمت أرشفة السجل دون حذف تاريخه"),
        preview,
        previewStock,
        previewDonor,
        previewOptions,
        canPreview,
        executivePreview,
        startPreview,
        stopPreview,
      }}
    >
      {children}
    </Context.Provider>
  );
}
export function useOps() {
  const value = useContext(Context);
  if (!value) throw new Error("OpsProvider missing");
  return value;
}
