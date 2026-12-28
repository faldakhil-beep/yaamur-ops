import { Eye, LogOut, UsersRound } from "lucide-react";
import { useOps } from "@/contexts/OpsContext";

/** "View as" selector: shows the platform exactly as the chosen account sees it (read-only). */
export function AccountSwitcher({ compact = false }: { compact?: boolean }) {
  const { canPreview, executivePreview, preview, previewOptions, startPreview, stopPreview, busy } = useOps();
  if (!canPreview) return null;
  const inFirst = (o: (typeof previewOptions)[number]) => (executivePreview ? o.institution : !!o.account);
  const first = previewOptions.filter(inFirst);
  const second = previewOptions.filter(o => !inFirst(o));
  return (
    <label className={"account-switcher " + (compact ? "compact" : "")} title="عرض المنصة بحساب آخر (للعرض فقط)">
      <UsersRound size={16} aria-hidden />
      <span className="sr-only">التبديل بين الحسابات</span>
      <select
        value={preview?.employeeId ?? ""}
        disabled={busy}
        onChange={e => {
          const id = e.target.value;
          void (id ? startPreview(id) : stopPreview());
        }}
      >
        <option value="">حسابي</option>
        {first.length > 0 && (
          <optgroup label={executivePreview ? "المؤسسات" : "حسابات الدخول"}>
            {first.map(o => (
              <option key={o.employeeId} value={o.employeeId}>
                {o.name} · {o.role}
              </option>
            ))}
          </optgroup>
        )}
        {second.length > 0 && (
          <optgroup label={executivePreview ? "العمال" : "موظفون بدون حساب دخول"}>
            {second.map(o => (
              <option key={o.employeeId} value={o.employeeId}>
                {o.name} · {o.role}
              </option>
            ))}
          </optgroup>
        )}
      </select>
    </label>
  );
}

export function PreviewBar() {
  const { preview, stopPreview, executivePreview } = useOps();
  if (!preview) return null;
  return (
    <div className="preview-bar" role="status">
      <Eye size={17} aria-hidden />
      <span>
        معاينة <b>للعرض فقط</b>: المنصة كما يراها <b>{preview.name}</b> ({preview.role}
        {preview.account || executivePreview ? "" : " · بدون حساب دخول"})
      </span>
      <AccountSwitcher compact />
      <button className="btn btn-secondary small" onClick={() => void stopPreview()}>
        <LogOut size={14} /> العودة لحسابي
      </button>
    </div>
  );
}
