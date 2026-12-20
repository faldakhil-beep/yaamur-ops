import { useRef, useState, type FormEvent } from "react";
import { Loader2, LockKeyhole, LogOut } from "lucide-react";
import { Field } from "@/components/ops/ui";

type EmployeeLoginProps = {
  mode: "login" | "change";
  onLogout?: () => Promise<void>;
  logoutBusy?: boolean;
};

const REQUEST_ERROR = "تعذر إتمام الطلب. تحقق من بياناتك وحاول مرة أخرى.";
/**
 * «تذكرني»: only the e-mail and the choice are kept on this device. The password is never
 * stored by the platform; the browser's own password manager may offer to save it.
 */
const REMEMBER_KEY = "yaamur-remember-login";
function readRemembered(): { email: string; remember: boolean } {
  try {
    const raw = localStorage.getItem(REMEMBER_KEY);
    const v = raw ? JSON.parse(raw) : null;
    if (v && typeof v.email === "string") return { email: v.email, remember: true };
  } catch {
    // storage unavailable: nothing remembered
  }
  return { email: "", remember: false };
}
function writeRemembered(email: string | null) {
  try {
    if (email) localStorage.setItem(REMEMBER_KEY, JSON.stringify({ email }));
    else localStorage.removeItem(REMEMBER_KEY);
  } catch {
    // ignore
  }
}

async function submitCredentials(
  path: "/api/local-auth/login" | "/api/local-auth/change-password",
  credentials: Record<string, string | boolean>
): Promise<void> {
  let response: Response;
  let result: unknown;
  try {
    response = await fetch(path, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(credentials),
    });
    result = await response.json();
  } catch {
    throw new Error(REQUEST_ERROR);
  }
  if (
    !response.ok ||
    typeof result !== "object" ||
    result === null ||
    !("success" in result) ||
    result.success !== true
  ) {
    const message =
      typeof result === "object" &&
      result !== null &&
      "error" in result &&
      typeof result.error === "string" &&
      result.error.trim()
        ? result.error
        : REQUEST_ERROR;
    throw new Error(message);
  }
}

export function EmployeeLogin({
  mode,
  onLogout,
  logoutBusy = false,
}: EmployeeLoginProps) {
  const changingPassword = mode === "change";
  const remembered = useRef(readRemembered()).current;
  const [email, setEmail] = useState(remembered.email);
  const [remember, setRemember] = useState(remembered.remember);
  const [password, setPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const disabled = busy || logoutBusy;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current || logoutBusy) return;
    setError("");
    if (changingPassword) {
      if (newPassword.length < 12 || newPassword.length > 128) {
        setError("يجب أن تكون كلمة المرور الجديدة بين 12 و128 حرفًا.");
        return;
      }
      if (newPassword !== confirmation) {
        setError("تأكيد كلمة المرور لا يطابق كلمة المرور الجديدة.");
        return;
      }
    }
    submitting.current = true;
    setBusy(true);
    try {
      await submitCredentials(
        changingPassword
          ? "/api/local-auth/change-password"
          : "/api/local-auth/login",
        changingPassword
          ? { currentPassword: password, newPassword, remember: readRemembered().remember }
          : { email: email.trim(), password, remember }
      );
      if (!changingPassword) writeRemembered(remember ? email.trim() : null);
    } catch (error: unknown) {
      setError(error instanceof Error ? error.message : REQUEST_ERROR);
      submitting.current = false;
      setBusy(false);
      return;
    }
    setPassword("");
    setNewPassword("");
    setConfirmation("");
    // Reload the authenticated queries from the server's cookie-based session.
    window.location.assign("/");
  }

  async function handleLogout() {
    if (disabled || !onLogout) return;
    setError("");
    try {
      await onLogout();
    } catch {
      setError("تعذر تسجيل الخروج. حاول مرة أخرى.");
    }
  }

  return (
    <>
      <div className="eyebrow">قسم التشغيل — يُعمِر</div>
      <h2>{changingPassword ? "تغيير كلمة المرور مطلوب" : "دخول الموظفين"}</h2>
      <p>
        {changingPassword
          ? "لحماية حسابك، يجب تغيير كلمة المرور المؤقتة قبل الوصول إلى مهامك وسجلات التشغيل."
          : "سجّل الدخول بالبريد الإلكتروني وكلمة المرور اللذين أصدرهما مسؤول التشغيل لحسابك."}
      </p>
      <form onSubmit={handleSubmit} aria-busy={busy}>
        <div className="form-grid">
          {!changingPassword && (
            <div className="full">
              <Field label="البريد الإلكتروني" required>
                <input
                  type="email"
                  name="email"
                  dir="ltr"
                  autoComplete="username"
                  value={email}
                  onChange={event => setEmail(event.target.value)}
                  disabled={disabled}
                  required
                />
              </Field>
            </div>
          )}
          <div className="full">
            <Field
              label={changingPassword ? "كلمة المرور الحالية" : "كلمة المرور"}
              required
            >
              <input
                type="password"
                name={changingPassword ? "currentPassword" : "password"}
                dir="ltr"
                autoComplete="current-password"
                value={password}
                onChange={event => setPassword(event.target.value)}
                disabled={disabled}
                required
              />
            </Field>
          </div>
          {changingPassword && (
            <>
              <div className="full">
                <Field
                  label="كلمة المرور الجديدة"
                  hint="من 12 إلى 128 حرفًا. اختر كلمة مرور خاصة بك."
                  required
                >
                  <input
                    type="password"
                    name="newPassword"
                    dir="ltr"
                    autoComplete="new-password"
                    minLength={12}
                    maxLength={128}
                    value={newPassword}
                    onChange={event => setNewPassword(event.target.value)}
                    disabled={disabled}
                    required
                  />
                </Field>
              </div>
              <div className="full">
                <Field label="تأكيد كلمة المرور الجديدة" required>
                  <input
                    type="password"
                    name="confirmPassword"
                    dir="ltr"
                    autoComplete="new-password"
                    minLength={12}
                    maxLength={128}
                    value={confirmation}
                    onChange={event => setConfirmation(event.target.value)}
                    disabled={disabled}
                    required
                  />
                </Field>
              </div>
            </>
          )}
        </div>
        {!changingPassword && (
          <label className="remember-me">
            <input
              type="checkbox"
              checked={remember}
              onChange={event => setRemember(event.target.checked)}
              disabled={disabled}
            />
            <span>تذكرني على هذا الجهاز</span>
            <small>يبقى الدخول 30 يومًا ويُحفظ البريد. لا تستخدمه على جهاز مشترك.</small>
          </label>
        )}
        {error && (
          <p className="error-text" role="alert">
            {error}
          </p>
        )}
        <button className="btn btn-primary" type="submit" disabled={disabled}>
          {busy ? (
            <Loader2 className="spin" size={16} />
          ) : (
            <LockKeyhole size={16} />
          )}
          {busy
            ? changingPassword
              ? "جارٍ حفظ كلمة المرور..."
              : "جارٍ تسجيل الدخول..."
            : changingPassword
              ? "حفظ كلمة المرور والمتابعة"
              : "تسجيل الدخول"}
        </button>
      </form>
      {changingPassword ? (
        <button
          className="btn btn-secondary"
          type="button"
          onClick={() => void handleLogout()}
          disabled={disabled || !onLogout}
        >
          {logoutBusy ? (
            <Loader2 className="spin" size={16} />
          ) : (
            <LogOut size={16} />
          )}
          {logoutBusy ? "جارٍ تسجيل الخروج..." : "تسجيل الخروج"}
        </button>
      ) : (
        // The old "admin login via Manus" button was removed (owner request 2026-12-09):
        // Manus sign-in is not used on the local platform; everyone signs in above.
        <p className="muted small">
          حسابات الموظفين يصدرها المدير فقط. لا يوجد تسجيل عام أو إنشاء حساب
          ذاتي. للحصول على بيانات الدخول، تواصل مع مسؤول التشغيل.
        </p>
      )}
    </>
  );
}
