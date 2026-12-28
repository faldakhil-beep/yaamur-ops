import { seesAll } from "@/lib/access";
import { useEffect, useMemo, useState } from "react";
import {
  Wallet,
  Receipt,
  PiggyBank,
  Hourglass,
  Plus,
  Download,
  CheckCircle2,
  Ban,
  Pencil,
  Send,
} from "lucide-react";
import { toast } from "sonner";
import { useOps } from "@/contexts/OpsContext";
import { api, type FinanceOverview } from "@/lib/ops-api";
import {
  AttachmentBox,
  DataTable,
  EmptyState,
  Field,
  InfoNotice,
  Modal,
  PageHead,
  Panel,
  RecordHistory,
  SearchBox,
  Spinner,
  Stat,
  StatusBadge,
  formatDate,
} from "@/components/ops/ui";
import {
  EXPENSE_CATEGORIES,
  EXPENSE_PENDING,
  EXPENSE_RECORDED,
  FUNDING_TYPES,
  checkAmount,
  expenseShares,
  unequalShares,
  hasFinancePermission,
  walletSummary,
  walletUsage,
  WALLET_LEVEL_LABEL,
  type WalletSummary,
} from "@shared/finance";
import { todayRiyadh, type OpsRecord } from "@shared/ops";

const sar = (v: number) =>
  new Intl.NumberFormat("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(v) +
  " ر.س";

/** Admin, or the signed-in employee's profile carries the finance permission. */
export function useFinanceAccess() {
  const { user, records } = useOps();
  if (seesAll(user)) return true;
  const profile = records.find(r => r.kind === "employee" && r.id === user?.employeeId);
  return hasFinancePermission(profile);
}

function sumWallets(list: WalletSummary[]) {
  const add = (k: "funded" | "spent" | "remaining" | "pending") =>
    Math.round(list.reduce((s, w) => s + w[k] * 100, 0)) / 100;
  const cats = new Map<string, number>();
  for (const w of list)
    for (const c of w.byCategory) cats.set(c.category, (cats.get(c.category) ?? 0) + c.amount);
  return {
    funded: add("funded"),
    spent: add("spent"),
    remaining: add("remaining"),
    pending: add("pending"),
    pendingCount: list.reduce((s, w) => s + w.pendingCount, 0),
    byCategory: [...cats.entries()]
      .map(([category, amount]) => ({ category, amount: Math.round(amount * 100) / 100 }))
      .sort((a, b) => b.amount - a.amount),
  };
}

export function FinancePage() {
  const allowed = useFinanceAccess();
  const { run, busy } = useOps();
  const [data, setData] = useState<FinanceOverview | null>(null);
  const [error, setError] = useState("");
  const [wallet, setWallet] = useState("all");
  const [kind, setKind] = useState("all");
  const [status, setStatus] = useState("all");
  const [month, setMonth] = useState("");
  const [search, setSearch] = useState("");
  const [showVoided, setShowVoided] = useState(false);
  const [editExpense, setEditExpense] = useState<OpsRecord | "new" | "transfer" | null>(null);
  const [editFunding, setEditFunding] = useState<OpsRecord | "new" | null>(null);
  const [detail, setDetail] = useState<OpsRecord | null>(null);

  const load = () =>
    api
      .financeOverview()
      .then(d => {
        setData(d);
        setError("");
        return d;
      })
      .catch(e => {
        setError(e.message);
        return null;
      });
  useEffect(() => {
    if (allowed) void load();
  }, [allowed]);

  const names = useMemo(() => {
    const m = new Map<string, string>();
    data?.institutions.forEach(i => m.set(i.id, i.name));
    data?.mosques.forEach(i => m.set(i.id, i.name));
    return m;
  }, [data]);

  if (!allowed)
    return (
      <EmptyState
        title="هذه الصفحة لأصحاب صلاحية المالية"
        description="اطلب من المدير تفعيل «صلاحية المالية» في ملفك."
      />
    );
  if (!data) return error ? <EmptyState title="تعذر تحميل البيانات المالية" description={error} /> : <Spinner />;

  const wallets = data.institutions.map(i => walletSummary(data.entries, i.id));
  const scoped = wallet === "all" ? wallets : wallets.filter(w => w.institutionId === wallet);
  const totals = sumWallets(scoped);
  const rows = data.entries
    .filter(r => (showVoided ? true : !r.archivedAt))
    .filter(r => wallet === "all" || r.institutionId === wallet)
    .filter(r => kind === "all" || r.kind === kind)
    .filter(r => status === "all" || (status === "void" ? !!r.archivedAt : r.status === status && !r.archivedAt))
    .filter(r => !month || (r.date || "").startsWith(month))
    .filter(r => {
      const q = search.trim();
      if (!q) return true;
      return [r.name, r.data.vendor, r.data.invoiceNo, r.data.description, r.data.source, names.get(r.mosqueId || "")]
        .filter(Boolean)
        .join(" ")
        .includes(q);
    })
    .sort((a, b) => (b.date || "").localeCompare(a.date || "") || b.createdAt.localeCompare(a.createdAt));
  const maxCat = Math.max(1, ...totals.byCategory.map(c => c.amount));

  function exportCsv() {
    const head = ["التاريخ", "النوع", "القيد", "المحفظة", "المسجد", "التصنيف", "رقم الفاتورة", "المبلغ", "الحالة", "عدد المرفقات"];
    const lines = rows.map(r => [
      r.date || "",
      r.kind === "expense" ? (r.data.transfer ? "تحويل" : "فاتورة") : r.data.type,
      r.name,
      names.get(r.institutionId || "") || "",
      names.get(r.mosqueId || "") || "",
      r.data.category || "",
      r.data.invoiceNo || "",
      String(r.kind === "expense" ? -Number(r.data.amount) : Number(r.data.amount)),
      r.archivedAt ? "ملغى" : r.status,
      String(data!.files[r.id] ?? 0),
    ]);
    const csv = [head, ...lines]
      .map(l => l.map(c => `"${String(c).replace(/"/g, '""')}"`).join(","))
      .join("\r\n");
    const url = URL.createObjectURL(new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `السجل-المالي-${todayRiyadh()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const refreshAfter = async (open?: OpsRecord) => {
    const d = await load();
    if (open && d) setDetail(d.entries.find(r => r.id === open.id) ?? null);
  };

  return (
    <div className="page-grid finance-page">
      <PageHead
        eyebrow="السجلات والمتابعة"
        title="المالية والمحافظ"
        subtitle="محفظة لكل مؤسسة داعمة: الإيداعات، والفواتير المدونة، والمتبقي. تُخصم الفاتورة بعد رفعها، ويُخصم التحويل لمزود الخدمة عند تسجيله."
        action={
          <>
            <button className="btn btn-secondary" onClick={exportCsv} disabled={!rows.length}>
              <Download size={16} /> تصدير Excel (CSV)
            </button>
            {data.canFund && (
              <button className="btn btn-secondary" onClick={() => setEditFunding("new")}>
                <PiggyBank size={16} /> تغذية محفظة
              </button>
            )}
            {data.canFund && (
              <button className="btn btn-secondary" onClick={() => setEditExpense("transfer")}>
                <Send size={16} /> تحويل لمزود خدمة
              </button>
            )}
            <button className="btn btn-primary" onClick={() => setEditExpense("new")}>
              <Plus size={16} /> فاتورة جديدة
            </button>
          </>
        }
      />

      <div className="wallet-tabs" role="tablist">
        <button className={wallet === "all" ? "active" : ""} onClick={() => setWallet("all")}>
          كل المحافظ
        </button>
        {data.institutions.map(i => (
          <button key={i.id} className={wallet === i.id ? "active" : ""} onClick={() => setWallet(i.id)}>
            {i.name}
          </button>
        ))}
      </div>

      <div className="stats-grid">
        <Stat label="إجمالي الإيداعات" value={sar(totals.funded)} icon={<PiggyBank />} />
        <Stat label="المصروفات المدونة" value={sar(totals.spent)} icon={<Receipt />} tone="amber" />
        <Stat
          label="المتبقي في المحفظة"
          value={sar(totals.remaining)}
          icon={<Wallet />}
          tone={totals.remaining < 0 ? "red" : "green"}
          note={totals.remaining < 0 ? "تجاوز الصرف الرصيد المودع" : undefined}
        />
        <Stat
          label="بانتظار الفاتورة"
          value={sar(totals.pending)}
          icon={<Hourglass />}
          note={`${totals.pendingCount} قيد لم يُخصم بعد`}
        />
      </div>

      {wallet === "all" && wallets.length > 0 && (
        <Panel title="أرصدة المحافظ" subtitle="المصروف من كل محفظة مقابل ما أُودع فيها.">
          <div className="wallet-cards">
            {wallets.map(w => {
              const used = w.funded > 0 ? Math.min(100, (w.spent / w.funded) * 100) : w.spent > 0 ? 100 : 0;
              const usage = walletUsage(w);
              const alertLevel = ["warn", "recharge", "empty"].includes(usage.level);
              return (
                <button key={w.institutionId} className="wallet-card" onClick={() => setWallet(w.institutionId)}>
                  <strong>{names.get(w.institutionId)}</strong>
                  <span className={"wallet-remaining " + (w.remaining < 0 ? "neg" : "")}>{sar(w.remaining)}</span>
                  <div className="wallet-meter" aria-hidden>
                    <i
                      style={{ width: used + "%" }}
                      className={w.remaining < 0 || usage.level === "recharge" || usage.level === "empty" ? "neg" : usage.level === "warn" ? "warn" : ""}
                    />
                  </div>
                  {alertLevel && (
                    <span className={"wallet-alert " + usage.level}>{WALLET_LEVEL_LABEL[usage.level]}</span>
                  )}
                  <small>
                    {w.funded > 0 ? `استُهلك ${usage.percent}% · ` : ""}صُرف {sar(w.spent)} من {sar(w.funded)}
                    {w.pendingCount ? ` · ${w.pendingCount} بانتظار الفاتورة` : ""}
                  </small>
                </button>
              );
            })}
          </div>
        </Panel>
      )}

      {totals.byCategory.length > 0 && (
        <Panel title="المصروفات حسب المسار" subtitle="الفواتير المدونة فقط.">
          <div className="category-bars">
            {totals.byCategory.map(c => (
              <div className="category-bar" key={c.category} title={`${c.category}: ${sar(c.amount)}`}>
                <span>{c.category}</span>
                <div>
                  <i style={{ width: (c.amount / maxCat) * 100 + "%" }} />
                </div>
                <b>{sar(c.amount)}</b>
              </div>
            ))}
          </div>
        </Panel>
      )}

      <Panel title="السجل المالي" subtitle={`${rows.length} قيد`}>
        <div className="filter-bar">
          <SearchBox value={search} onChange={setSearch} placeholder="المورد، رقم الفاتورة، المسجد..." />
          <select value={kind} onChange={e => setKind(e.target.value)} aria-label="نوع القيد">
            <option value="all">كل القيود</option>
            <option value="expense">الفواتير والتحويلات</option>
            <option value="funding">الإيداعات والتسويات</option>
          </select>
          <select value={status} onChange={e => setStatus(e.target.value)} aria-label="الحالة">
            <option value="all">كل الحالات</option>
            <option value={EXPENSE_PENDING}>{EXPENSE_PENDING}</option>
            <option value={EXPENSE_RECORDED}>{EXPENSE_RECORDED}</option>
            <option value="void">الملغاة</option>
          </select>
          <input type="month" value={month} onChange={e => setMonth(e.target.value)} aria-label="الشهر" />
          <label className="inline-check">
            <input type="checkbox" checked={showVoided} onChange={e => setShowVoided(e.target.checked)} /> إظهار الملغاة
          </label>
        </div>
        <DataTable
          rows={rows}
          onRow={setDetail}
          emptyTitle="لا توجد قيود"
          emptyDescription="ابدأ بتغذية المحفظة ثم أضف الفواتير مع صورها."
          columns={[
            { key: "date", label: "التاريخ", render: r => formatDate(r.date) },
            { key: "name", label: "القيد", render: r => r.name },
            { key: "wallet", label: "المحفظة", render: r => names.get(r.institutionId || "") || "—" },
            {
              key: "mosque",
              label: "المسجد",
              render: r =>
                r.data.mosqueIds?.length
                  ? `${r.data.mosqueIds.length} مساجد${unequalShares(r.data) ? "" : " بالتساوي"}`
                  : names.get(r.mosqueId || "") || "—",
            },
            {
              key: "category",
              label: "المسار",
              render: r => (r.kind === "expense" ? r.data.category : r.data.type),
            },
            {
              key: "amount",
              label: "المبلغ",
              render: r => (
                <b className={r.kind === "expense" ? "amount-out" : Number(r.data.amount) < 0 ? "amount-out" : "amount-in"} dir="ltr">
                  {r.kind === "expense" ? "−" : Number(r.data.amount) < 0 ? "" : "+"}
                  {sar(Number(r.data.amount))}
                </b>
              ),
            },
            {
              key: "status",
              label: "الحالة",
              render: r => <StatusBadge status={r.archivedAt ? "ملغى" : r.status} />,
            },
            { key: "files", label: "المرفقات", render: r => data.files[r.id] ?? 0 },
          ]}
        />
      </Panel>

      {editExpense && (
        <ExpenseForm
          data={data}
          record={typeof editExpense === "string" ? null : editExpense}
          transfer={
            typeof editExpense === "string"
              ? editExpense === "transfer"
              : editExpense.data.transfer === true
          }
          onClose={() => setEditExpense(null)}
          onSaved={async saved => {
            setEditExpense(null);
            await refreshAfter(saved);
          }}
        />
      )}
      {editFunding && (
        <FundingForm
          data={data}
          wallet={wallet}
          record={editFunding === "new" ? null : editFunding}
          onClose={() => setEditFunding(null)}
          onSaved={async saved => {
            setEditFunding(null);
            await refreshAfter(saved);
          }}
        />
      )}
      {detail && (
        <EntryDetail
          key={detail.id + detail.updatedAt}
          data={data}
          record={detail}
          names={names}
          busy={busy}
          onClose={() => setDetail(null)}
          onEdit={() => {
            if (detail.kind === "expense") setEditExpense(detail);
            else setEditFunding(detail);
            setDetail(null);
          }}
          onRecord={() =>
            void run(() => api.recordExpense(detail.id), "دُونت الفاتورة وخُصمت من المحفظة")
              .then(r => refreshAfter(r))
              .catch(() => {})
          }
          onVoid={reason =>
            void run(() => api.voidFinance(detail.id, reason), "أُلغي القيد مع حفظ سجله")
              .then(() => {
                setDetail(null);
                return load();
              })
              .catch(() => {})
          }
          onFilesChanged={() => void load()}
        />
      )}
    </div>
  );
}

function ExpenseForm({
  data,
  record,
  transfer,
  onClose,
  onSaved,
}: {
  data: FinanceOverview;
  record: OpsRecord | null;
  /** An amount already transferred to a service provider, instead of an invoice. */
  transfer: boolean;
  onClose: () => void;
  onSaved: (r: OpsRecord) => void;
}) {
  const { run, busy } = useOps();
  const [institutionId, setInstitutionId] = useState(record?.institutionId || "");
  const [mosqueId, setMosqueId] = useState(record?.mosqueId || "");
  // «عدة مساجد»: the amount is shared equally between the ticked ones.
  const [shared, setShared] = useState<string[] | null>(
    record?.data.mosqueIds?.length ? record.data.mosqueIds : null
  );
  const [maintenanceId, setMaintenanceId] = useState(record?.data.maintenanceId || "");
  const [date, setDate] = useState(record?.date || todayRiyadh());
  const [amount, setAmount] = useState(record ? String(record.data.amount) : "");
  const [vendor, setVendor] = useState(record?.data.vendor || "");
  const [invoiceNo, setInvoiceNo] = useState(record?.data.invoiceNo || "");
  const [category, setCategory] = useState(record?.data.category || EXPENSE_CATEGORIES[0]);
  const [description, setDescription] = useState(record?.data.description || "");
  const [problem, setProblem] = useState("");
  const mosques = data.mosques.filter(m => !institutionId || m.institutionId === institutionId);
  const requests = data.maintenance.filter(m => mosqueId && m.mosqueId === mosqueId);
  return (
    <Modal open title={
        transfer
          ? record ? "تعديل التحويل" : "تسجيل مبلغ محوّل لمزود خدمة"
          : record ? "تعديل الفاتورة" : "فاتورة جديدة"
      } onClose={onClose} wide>
      <form
        onSubmit={e => {
          e.preventDefault();
          const p = checkAmount(amount);
          if (p) return setProblem(p);
          if (!institutionId && !mosqueId) return setProblem("اختر المحفظة أو المسجد");
          if (shared && shared.length < 2) return setProblem("اختر مسجدين على الأقل لتوزيع المبلغ بينهما");
          setProblem("");
          void run(
            () =>
              api.saveExpense({
                id: record?.id,
                institutionId: institutionId || null,
                mosqueId: shared ? null : mosqueId || null,
                mosqueIds: shared ?? [],
                maintenanceId: maintenanceId || null,
                date,
                amount: Number(amount),
                vendor,
                invoiceNo,
                category,
                description,
                ...(transfer && !record ? { transfer: true } : {}),
              }),
            record
              ? "حُفظت التعديلات"
              : transfer
                ? "سُجل التحويل وخُصم من المحفظة"
                : "حُفظت الفاتورة؛ ارفع صورتها الآن لتدوينها"
          )
            .then(onSaved)
            .catch(() => {});
        }}
      >
        <div className="form-grid">
          <Field label="المحفظة (المؤسسة)" required>
            <select
              value={institutionId}
              onChange={e => {
                setInstitutionId(e.target.value);
                setMosqueId("");
                setShared(null);
                setMaintenanceId("");
              }}
            >
              <option value="">اختر المؤسسة</option>
              {data.institutions.map(i => (
                <option key={i.id} value={i.id}>
                  {i.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="المسجد" hint="اختياري؛ مصروف عام للمؤسسة إن تُرك فارغًا.">
            <select
              value={shared ? "shared" : mosqueId}
              onChange={e => {
                if (e.target.value === "shared") {
                  setShared(mosques.map(m => m.id));
                  setMosqueId("");
                  setMaintenanceId("");
                  return;
                }
                setShared(null);
                const m = data.mosques.find(x => x.id === e.target.value);
                setMosqueId(e.target.value);
                if (m?.institutionId) setInstitutionId(m.institutionId);
                setMaintenanceId("");
              }}
            >
              <option value="">— بدون مسجد —</option>
              {institutionId && mosques.length > 1 && (
                <option value="shared">عدة مساجد (توزيع بالتساوي)</option>
              )}
              {mosques.map(m => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label={transfer ? "تاريخ التحويل" : "تاريخ الفاتورة"} required>
            <input type="date" required value={date} max={todayRiyadh()} onChange={e => setDate(e.target.value)} />
          </Field>
          <Field label="المبلغ (ر.س) شامل الضريبة" required>
            <input
              required
              inputMode="decimal"
              dir="ltr"
              value={amount}
              onChange={e => setAmount(e.target.value)}
              placeholder="0.00"
            />
          </Field>
          <Field label={transfer ? "مزود الخدمة" : "المورد / الجهة"} required>
            <input required value={vendor} maxLength={300} onChange={e => setVendor(e.target.value)} />
          </Field>
          <Field label={transfer ? "رقم الحوالة أو الفاتورة" : "رقم الفاتورة"}>
            <input value={invoiceNo} maxLength={100} dir="ltr" onChange={e => setInvoiceNo(e.target.value)} />
          </Field>
          <Field label="المسار" required hint="يحدد مكان المبلغ في التقرير الشهري والنصفي.">
            <select value={category} onChange={e => setCategory(e.target.value)}>
              {EXPENSE_CATEGORIES.map(c => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </Field>
          <Field
            label="طلب الصيانة المرتبط"
            hint={mosqueId ? "اختياري؛ عند التدوين تصبح الفواتير المرتبطة هي التكلفة الفعلية للطلب." : "اختر المسجد أولًا."}
          >
            <select value={maintenanceId} disabled={!mosqueId} onChange={e => setMaintenanceId(e.target.value)}>
              <option value="">— بدون ربط —</option>
              {requests.map(m => (
                <option key={m.id} value={m.id}>
                  {(m.code ? m.code + " · " : "") + m.name} ({m.status})
                </option>
              ))}
            </select>
          </Field>
        </div>
        {shared && (
          <div className="field">
            <span>
              {record && unequalShares({ ...record.data, mosqueIds: shared, amount: Number(amount) })
                ? "موزَّع بحصص مسجلة لكل مسجد؛ تغيير المبلغ أو المساجد يعيد توزيعه بالتساوي على"
                : "يوزَّع المبلغ بالتساوي على"}
            </span>
            <div className="plan-mosques">
              {mosques.map(m => (
                <label key={m.id}>
                  <input
                    type="checkbox"
                    checked={shared.includes(m.id)}
                    onChange={e =>
                      setShared(c =>
                        e.target.checked ? [...(c ?? []), m.id] : (c ?? []).filter(x => x !== m.id)
                      )
                    }
                  />{" "}
                  {m.name}
                </label>
              ))}
            </div>
          </div>
        )}
        <Field label={transfer ? "البيان (يظهر في التقرير المالي)" : "الوصف"}>
          <textarea rows={2} value={description} maxLength={2000} onChange={e => setDescription(e.target.value)} />
        </Field>
        {problem && <p className="error-text">{problem}</p>}
        {!record && transfer && (
          <InfoNotice>يُخصم المبلغ من المحفظة عند الحفظ ويظهر في التقرير المالي. إرفاق إيصال التحويل اختياري بعد الحفظ.</InfoNotice>
        )}
        {!record && !transfer && (
          <InfoNotice>بعد الحفظ تُفتح الفاتورة لرفع صورتها أو ملف PDF، ثم «تدوين» لخصمها من المحفظة.</InfoNotice>
        )}
        <div className="form-actions">
          <button className="btn btn-primary" disabled={busy}>
            {record ? "حفظ التعديلات" : transfer ? "تسجيل التحويل" : "حفظ ومتابعة لرفع الفاتورة"}
          </button>
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            إلغاء
          </button>
        </div>
      </form>
    </Modal>
  );
}

function FundingForm({
  data,
  wallet,
  record,
  onClose,
  onSaved,
}: {
  data: FinanceOverview;
  wallet: string;
  record: OpsRecord | null;
  onClose: () => void;
  onSaved: (r: OpsRecord) => void;
}) {
  const { run, busy } = useOps();
  const [institutionId, setInstitutionId] = useState(record?.institutionId || (wallet !== "all" ? wallet : ""));
  const [type, setType] = useState<string>(record?.data.type || FUNDING_TYPES[0]);
  const [date, setDate] = useState(record?.date || todayRiyadh());
  const [amount, setAmount] = useState(record ? String(record.data.amount) : "");
  const [source, setSource] = useState(record?.data.source || "");
  const [notes, setNotes] = useState(record?.data.notes || "");
  const [problem, setProblem] = useState("");
  return (
    <Modal open title={record ? "تعديل قيد المحفظة" : "تغذية محفظة"} onClose={onClose}>
      <form
        onSubmit={e => {
          e.preventDefault();
          const p = checkAmount(amount, type === "تسوية");
          if (p) return setProblem(p);
          if (!institutionId) return setProblem("اختر المحفظة");
          setProblem("");
          void run(
            () =>
              api.saveFunding({ id: record?.id, institutionId, type, date, amount: Number(amount), source, notes }),
            "حُفظ قيد المحفظة"
          )
            .then(onSaved)
            .catch(() => {});
        }}
      >
        <div className="form-grid">
          <Field label="المحفظة (المؤسسة)" required>
            <select value={institutionId} onChange={e => setInstitutionId(e.target.value)}>
              <option value="">اختر المؤسسة</option>
              {data.institutions.map(i => (
                <option key={i.id} value={i.id}>
                  {i.name}
                </option>
              ))}
            </select>
          </Field>
          <Field
            label="نوع القيد"
            required
            hint={type === "تسوية" ? "التسوية تقبل مبلغًا سالبًا لتصحيح الرصيد." : "مبلغ وارد للمحفظة."}
          >
            <select value={type} onChange={e => setType(e.target.value)}>
              {FUNDING_TYPES.map(t => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </Field>
          <Field label="التاريخ" required>
            <input type="date" required value={date} max={todayRiyadh()} onChange={e => setDate(e.target.value)} />
          </Field>
          <Field label="المبلغ (ر.س)" required>
            <input required inputMode="decimal" dir="ltr" value={amount} onChange={e => setAmount(e.target.value)} />
          </Field>
          <Field label="المصدر / المرجع" hint="مثل: دفعة الربع الأول، رقم الحوالة.">
            <input value={source} maxLength={300} onChange={e => setSource(e.target.value)} />
          </Field>
        </div>
        <Field label="ملاحظات">
          <textarea rows={2} value={notes} maxLength={2000} onChange={e => setNotes(e.target.value)} />
        </Field>
        {problem && <p className="error-text">{problem}</p>}
        <div className="form-actions">
          <button className="btn btn-primary" disabled={busy}>
            حفظ
          </button>
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            إلغاء
          </button>
        </div>
      </form>
    </Modal>
  );
}

function EntryDetail({
  data,
  record,
  names,
  busy,
  onClose,
  onEdit,
  onRecord,
  onVoid,
  onFilesChanged,
}: {
  data: FinanceOverview;
  record: OpsRecord;
  names: Map<string, string>;
  busy: boolean;
  onClose: () => void;
  onEdit: () => void;
  onRecord: () => void;
  onVoid: (reason: string) => void;
  onFilesChanged: () => void;
}) {
  const { user } = useOps();
  const admin = seesAll(user);
  const [fileCount, setFileCount] = useState(data.files[record.id] ?? 0);
  const [voiding, setVoiding] = useState(false);
  const [reason, setReason] = useState("");
  const expense = record.kind === "expense";
  const pending = expense && record.status === EXPENSE_PENDING;
  const voided = !!record.archivedAt;
  const canEdit = !voided && (expense ? admin || pending : admin);
  const canVoid = !voided && (admin || (pending && record.createdBy === user?.id));
  const request = data.maintenance.find(m => m.id === record.data.maintenanceId);
  return (
    <Modal open title={record.name} onClose={onClose} wide>
      <div className="record-summary">
        <StatusBadge status={voided ? "ملغى" : record.status} />
        <b className={expense || Number(record.data.amount) < 0 ? "amount-out" : "amount-in"} dir="ltr">
          {expense ? "−" : ""}
          {sar(Number(record.data.amount))}
        </b>
      </div>
      <div className="detail-grid">
        <div>
          <small>المحفظة</small>
          <b>{names.get(record.institutionId || "") || "—"}</b>
        </div>
        <div>
          <small>المسجد</small>
          <b>
            {record.data.mosqueIds?.length
              ? expenseShares(record)
                  .map(s => `${names.get(s.mosqueId || "") || "—"} (${sar(s.halalas / 100)})`)
                  .join("، ")
              : names.get(record.mosqueId || "") || "—"}
          </b>
        </div>
        <div>
          <small>التاريخ</small>
          <b>{formatDate(record.date)}</b>
        </div>
        <div>
          <small>{expense ? "المسار" : "النوع"}</small>
          <b>{expense ? record.data.category : record.data.type}</b>
        </div>
        {expense && (
          <div>
            <small>رقم الفاتورة</small>
            <b dir="ltr">{record.data.invoiceNo || "—"}</b>
          </div>
        )}
        {expense && (
          <div>
            <small>طلب الصيانة</small>
            <b>{request ? (request.code ? request.code + " · " : "") + request.name : "—"}</b>
          </div>
        )}
        {record.data.recordedBy && (
          <div>
            <small>دوّنها</small>
            <b>
              {record.data.recordedBy} · {formatDate(record.data.recordedAt)}
            </b>
          </div>
        )}
        {voided && (
          <div>
            <small>سبب الإلغاء</small>
            <b>{record.data.voidReason || "—"}</b>
          </div>
        )}
      </div>
      {(record.data.description || record.data.notes || record.data.source) && (
        <p className="detail-description">
          {[record.data.source, record.data.description, record.data.notes].filter(Boolean).join(" — ")}
        </p>
      )}
      {pending && !voided && (
        <InfoNotice tone={fileCount ? "neutral" : "amber"}>
          {fileCount
            ? "الفاتورة مرفقة. اضغط «تدوين الفاتورة» لخصمها من المحفظة."
            : "ارفع صورة الفاتورة أو ملف PDF أولًا؛ لا تُخصم من المحفظة قبل ذلك."}
        </InfoNotice>
      )}
      {expense || admin ? (
        <AttachmentBox
          recordId={record.id}
          readOnly={voided || (!expense && !admin)}
          label={
            record.data.transfer
              ? "إرفاق إيصال التحويل"
              : expense
                ? "ارفع صورة الفاتورة أو PDF"
                : "إرفاق إيصال الإيداع"
          }
          onFiles={files => {
            if (files.length !== fileCount) {
              setFileCount(files.length);
              onFilesChanged();
            }
          }}
        />
      ) : null}
      <div className="form-actions">
        {pending && !voided && (
          <button className="btn btn-primary" disabled={busy || !fileCount} onClick={onRecord}>
            <CheckCircle2 size={16} /> تدوين الفاتورة وخصمها
          </button>
        )}
        {canEdit && (
          <button className="btn btn-secondary" onClick={onEdit}>
            <Pencil size={15} /> تعديل
          </button>
        )}
        {canVoid && !voiding && (
          <button className="btn btn-danger" onClick={() => setVoiding(true)}>
            <Ban size={15} /> إلغاء القيد
          </button>
        )}
      </div>
      {voiding && (
        <div className="void-box">
          <Field label="سبب الإلغاء" required>
            <input value={reason} maxLength={1000} onChange={e => setReason(e.target.value)} />
          </Field>
          <div className="form-actions">
            <button className="btn btn-danger" disabled={busy || !reason.trim()} onClick={() => onVoid(reason.trim())}>
              تأكيد الإلغاء
            </button>
            <button className="btn btn-secondary" onClick={() => setVoiding(false)}>
              تراجع
            </button>
          </div>
        </div>
      )}
      <RecordHistory record={record} />
    </Modal>
  );
}
