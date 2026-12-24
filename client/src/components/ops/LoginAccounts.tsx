import { useState, type FormEvent } from "react";
import { Copy, KeyRound, UserPlus } from "lucide-react";
import type { OpsRecord, OpsUser } from "@shared/ops";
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

/** Opened from the employee's own file, so the employee is already chosen. */
export function CreateLoginAccount({
  employee,
  onClose,
}: {
  employee: OpsRecord;
  onClose: () => void;
}) {
  const { refresh } = useOps();
  const [email, setEmail] = useState(String(employee.data.email || ""));
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<{ name: string; email: string; password: string } | null>(
    null
  );

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (pending) return;
    setError("");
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
            حساب دخول لـ <b>{employee.name}</b>. يُستخدم البريد اسمًا للدخول فقط، ولا
            تُرسل المنصة إليه رسائل، فاختر بريدًا يسهل على الموظف كتابته.
          </InfoNotice>
          <div className="form-grid">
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
