import { useState, type FormEvent } from "react";
import { Copy, KeyRound, UserPlus } from "lucide-react";
import type { OpsUser } from "@shared/ops";
import { useOps } from "@/contexts/OpsContext";
import { isPreviewMode, PREVIEW_READ_ONLY } from "@/lib/ops-api";
import { Field, InfoNotice, Modal } from "@/components/ops/ui";

/**
 * Admin-only UI for the existing server routes POST /api/local-auth/accounts and /reset.
 * The temporary password is shown once, in this dialog only; it is never stored client-side.
 */
async function postLocalAuth(path: "accounts" | "reset", body: object) {
  if (isPreviewMode()) throw new Error(PREVIEW_READ_ONLY);
  const response = await fetch(`/api/local-auth/${path}`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const json = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(json?.error || "تعذر تنفيذ العملية");
  return json as { user: OpsUser; temporaryPassword: string };
}

function OneTimePassword({
  name,
  email,
  password,
  onClose,
}: {
  name: string;
  email: string;
  password: string;
  onClose: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const message = `رابط منصة التشغيل: ${window.location.origin}\nالبريد: ${email}\nكلمة المرور المؤقتة: ${password}\nسيُطلب منك تغييرها عند أول دخول.`;
  return (
    <>
      <InfoNotice tone="amber">
        تظهر كلمة المرور المؤقتة <b>مرة واحدة فقط</b>. انسخها الآن وأرسلها إلى{" "}
        {name} بطريقة خاصة. سيُطلب منه تغييرها عند أول دخول.
      </InfoNotice>
      <div className="form-grid">
        <Field label="البريد">
          <input value={email} readOnly dir="ltr" />
        </Field>
        <Field label="كلمة المرور المؤقتة">
          <input value={password} readOnly dir="ltr" style={{ fontFamily: "monospace" }} />
        </Field>
      </div>
      <div className="form-actions">
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => {
            void navigator.clipboard?.writeText(message).then(() => setCopied(true));
          }}
        >
          <Copy size={16} /> {copied ? "تم النسخ" : "نسخ رسالة الدخول"}
        </button>
        <button type="button" className="btn btn-ghost" onClick={onClose}>
          تم، إغلاق
        </button>
      </div>
    </>
  );
}

export function CreateLoginAccount({ onClose }: { onClose: () => void }) {
  const { records, users, refresh } = useOps();
  const linked = new Set(users.map(u => u.employeeId).filter(Boolean));
  const candidates = records.filter(
    r => r.kind === "employee" && !r.archivedAt && r.data.active === true && !linked.has(r.id)
  );
  const [employeeId, setEmployeeId] = useState("");
  const [email, setEmail] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<{ name: string; email: string; password: string } | null>(
    null
  );
  const employee = candidates.find(r => r.id === employeeId);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (pending) return;
    setError("");
    if (!employee) return setError("اختر ملف الموظف.");
    if (!email.trim()) return setError("اكتب البريد الإلكتروني.");
    setPending(true);
    try {
      const out = await postLocalAuth("accounts", {
        employeeId: employee.id,
        name: employee.name,
        email: email.trim(),
      });
      setResult({ name: employee.name, email: out.user.email ?? email.trim(), password: out.temporaryPassword });
      await refresh();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "تعذر إنشاء الحساب");
    } finally {
      setPending(false);
    }
  }

  return (
    <Modal open title="إنشاء حساب دخول" onClose={() => !pending && onClose()}>
      {result ? (
        <OneTimePassword {...result} onClose={onClose} />
      ) : (
        <form onSubmit={e => void submit(e)}>
          <InfoNotice>
            يرى الموظف بعد الدخول مساجده المسجلة في ملفه فقط، ويرفع لها طلبات الصيانة.
          </InfoNotice>
          <div className="form-grid">
            <Field label="ملف الموظف" required>
              <select
                value={employeeId}
                required
                onChange={e => {
                  setEmployeeId(e.target.value);
                  const r = candidates.find(c => c.id === e.target.value);
                  if (r && !email && typeof r.data.email === "string") setEmail(r.data.email);
                }}
              >
                <option value="">اختر الموظف</option>
                {candidates.map(r => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                    {r.data.title ? ` — ${r.data.title}` : ""}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="البريد الإلكتروني للدخول" required>
              <input
                type="email"
                dir="ltr"
                required
                value={email}
                onChange={e => setEmail(e.target.value)}
                placeholder="name@example.com"
              />
            </Field>
          </div>
          {!candidates.length && (
            <InfoNotice tone="amber">
              كل ملفات الموظفين النشطة مرتبطة بحسابات. أضف ملف موظف أولًا من «إضافة موظف».
            </InfoNotice>
          )}
          {error && (
            <p className="error-text" role="alert">
              {error}
            </p>
          )}
          <div className="form-actions">
            <button className="btn btn-primary" disabled={pending}>
              <UserPlus size={16} /> {pending ? "جارٍ الإنشاء…" : "إنشاء الحساب"}
            </button>
            <button type="button" className="btn btn-ghost" disabled={pending} onClick={onClose}>
              إلغاء
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}

export function ResetLoginPassword({ account, onClose }: { account: OpsUser; onClose: () => void }) {
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [password, setPassword] = useState("");
  async function reset() {
    if (pending) return;
    setError("");
    setPending(true);
    try {
      const out = await postLocalAuth("reset", { userId: account.id });
      setPassword(out.temporaryPassword);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "تعذر إعادة الضبط");
    } finally {
      setPending(false);
    }
  }
  return (
    <Modal open title="إعادة ضبط كلمة المرور" onClose={() => !pending && onClose()}>
      {password ? (
        <OneTimePassword
          name={account.name || "الموظف"}
          email={account.email || ""}
          password={password}
          onClose={onClose}
        />
      ) : (
        <>
          <InfoNotice>
            ستُلغى كلمة مرور <b>{account.name || account.email}</b> الحالية وتُسجَّل
            جلساته خروجًا، وتظهر لك كلمة مؤقتة جديدة مرة واحدة.
          </InfoNotice>
          {error && (
            <p className="error-text" role="alert">
              {error}
            </p>
          )}
          <div className="form-actions">
            <button className="btn btn-danger" disabled={pending} onClick={() => void reset()}>
              <KeyRound size={16} /> {pending ? "جارٍ الضبط…" : "إعادة الضبط"}
            </button>
            <button className="btn btn-ghost" disabled={pending} onClick={onClose}>
              إلغاء
            </button>
          </div>
        </>
      )}
    </Modal>
  );
}
