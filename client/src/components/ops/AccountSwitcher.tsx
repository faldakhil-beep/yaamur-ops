import { Eye, LogOut, UsersRound } from "lucide-react";
import { useOps } from "@/contexts/OpsContext";

/** Admin-only "view as" selector: previews the platform exactly as an employee sees it (read-only). */
export function AccountSwitcher({ compact = false }: { compact?: boolean }) {
  const { canPreview, preview, previewOptions, startPreview, stopPreview, busy } = useOps();
  if (!canPreview) return null;
  const withAccount = previewOptions.filter(o => o.account);
  const without = previewOptions.filter(o => !o.account);
  return (
    <label className={"account-switcher " + (compact ? "compact" : "")} title="عرض المنصة بحساب موظف (للعرض فقط)">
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
        <option value="">حسابي (المدير)</option>
        {withAccount.length > 0 && (
          <optgroup label="حسابات الدخول">
            {withAccount.map(o => (
              <option key={o.employeeId} value={o.employeeId}>
                {o.name} · {o.role}
              </option>
            ))}
          </optgroup>
        )}
        {without.length > 0 && (
          <optgroup label="موظفون بدون حساب دخول">
            {without.map(o => (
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
  const { preview, stopPreview } = useOps();
  if (!preview) return null;
  return (
    <div className="preview-bar" role="status">
      <Eye size={17} aria-hidden />
      <span>
        معاينة <b>للعرض فقط</b>: المنصة كما يراها <b>{preview.name}</b> ({preview.role}
        {preview.account ? "" : " · بدون حساب دخول"})
      </span>
      <AccountSwitcher compact />
      <button className="btn btn-secondary small" onClick={() => void stopPreview()}>
        <LogOut size={14} /> العودة لحسابي
      </button>
    </div>
  );
}
