import { useMemo, useRef, useState, type ReactNode } from "react";
import { Link } from "wouter";
import {
  CalendarClock,
  Download,
  FileSignature,
  Pencil,
  Plus,
  Upload,
  Wallet,
  Building2,
} from "lucide-react";
import { useOps } from "@/contexts/OpsContext";
import { seesAll } from "@/lib/access";
import { api, downloadFile, fileBase64 } from "@/lib/ops-api";
import {
  EmptyState,
  Field,
  InfoNotice,
  Modal,
  PageHead,
  Stat,
  formatDate,
  money,
  num,
} from "@/components/ops/ui";
import { todayRiyadh, type OpsRecord } from "@shared/ops";
import {
  CONTRACT_STATE_LABEL,
  checkContract,
  contractStatus,
  type InstitutionContract,
} from "@shared/contract";

export const STATE_TONE: Record<string, string> = {
  active: "green",
  ending: "amber",
  expired: "red",
  undated: "green",
  none: "",
};

export function ContractsPage() {
  const { records, user } = useOps();
  const today = todayRiyadh();
  const [editing, setEditing] = useState<OpsRecord | null>(null);
  const institutions = useMemo(
    () =>
      records
        .filter(r => r.kind === "institution" && !r.archivedAt)
        .sort((a, b) => a.name.localeCompare(b.name, "ar")),
    [records]
  );
  if (!seesAll(user))
    return (
      <EmptyState
        title="هذه الصفحة للإدارة فقط"
        description="عقود المؤسسات يطّلع عليها مسؤول التشغيل والمدير التنفيذي."
      />
    );
  const withContract = institutions.filter(r => r.data.contract?.title);
  const total = withContract.reduce((s, r) => s + (Number(r.data.contract.totalValue) || 0), 0);
  const ending = withContract.filter(r =>
    ["ending", "expired"].includes(contractStatus(r.data.contract, today).state)
  ).length;
  const canEdit = user?.role === "admin";
  return (
    <div>
      <PageHead
        eyebrow="المؤسسات الشريكة"
        title="عقود المؤسسات"
        subtitle="عقود التشغيل والصيانة الموقعة مع كل مؤسسة: القيمة والمدة والمساجد والمهل ومصفوفة الصلاحيات، مع ملف العقد الأصلي"
      />
      <div className="stats-grid">
        <Stat
          label="عقود مسجلة"
          value={`${num(withContract.length)} / ${num(institutions.length)}`}
          icon={<FileSignature />}
        />
        <Stat label="إجمالي قيمة العقود" value={money(total)} icon={<Wallet />} tone="teal" />
        <Stat
          label="تنتهي خلال 60 يومًا أو منتهية"
          value={num(ending)}
          icon={<CalendarClock />}
          tone={ending ? "amber" : "green"}
        />
      </div>
      {institutions.length ? (
        institutions.map(inst => (
          <ContractCard
            key={inst.id}
            institution={inst}
            mosques={records.filter(
              r => r.kind === "mosque" && !r.archivedAt && r.institutionId === inst.id
            )}
            today={today}
            canEdit={canEdit}
            onEdit={() => setEditing(inst)}
          />
        ))
      ) : (
        <EmptyState title="لا توجد مؤسسات" description="أضف المؤسسات من دليل المساجد أولًا." />
      )}
      {editing && <ContractForm institution={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function ContractCard({
  institution,
  mosques,
  today,
  canEdit,
  onEdit,
}: {
  institution: OpsRecord;
  mosques: OpsRecord[];
  today: string;
  canEdit: boolean;
  onEdit: () => void;
}) {
  const c = institution.data.contract as InstitutionContract | undefined;
  const st = contractStatus(c, today);
  const [error, setError] = useState("");
  if (!c?.title)
    return (
      <section className="panel contract-card" style={{ marginTop: 16 }}>
        <div className="contract-head">
          <div>
            <h3>{institution.name}</h3>
            <span className="status-badge">{CONTRACT_STATE_LABEL.none}</span>
          </div>
          {canEdit && (
            <button className="btn btn-primary" onClick={onEdit}>
              <Plus size={16} /> إضافة العقد
            </button>
          )}
        </div>
      </section>
    );
  return (
    <section className="panel contract-card" style={{ marginTop: 16 }}>
      <div className="contract-head">
        <div>
          <h3>{institution.name}</h3>
          <p className="muted">{c.title}</p>
          <span className={"status-badge " + STATE_TONE[st.state]}>
            <i />
            {CONTRACT_STATE_LABEL[st.state]}
            {st.daysLeft !== null &&
              (st.daysLeft >= 0 ? ` · متبقٍ ${num(st.daysLeft)} يوم` : ` · منذ ${num(-st.daysLeft)} يوم`)}
          </span>
        </div>
        <div className="row-actions">
          {c.fileId && (
            <button
              className="btn btn-secondary"
              onClick={() => {
                setError("");
                downloadFile(c.fileId!, c.fileName || `عقد ${institution.name}.pdf`).catch(e =>
                  setError(e.message)
                );
              }}
            >
              <Download size={15} /> ملف العقد
            </button>
          )}
          {canEdit && (
            <button className="btn btn-secondary" onClick={onEdit}>
              <Pencil size={15} /> تعديل
            </button>
          )}
        </div>
      </div>
      {error && <InfoNotice tone="amber">{error}</InfoNotice>}
      <ContractView
        contract={c}
        today={today}
        platformMosques={<Link href="/mosques">{num(mosques.length)}</Link>}
      />
    </section>
  );
}

/** The contract's facts and sections; shared by the admin page and the institution's own page. */
export function ContractView({
  contract: c,
  today,
  platformMosques,
  hideNotes,
}: {
  contract: InstitutionContract;
  today: string;
  platformMosques?: ReactNode;
  hideNotes?: boolean;
}) {
  const st = contractStatus(c, today);
  return (
    <>
      <div className="contract-facts">
        <Fact label="القيمة الإجمالية">{c.totalValue !== undefined ? money(c.totalValue) : "—"}</Fact>
        <Fact label="تاريخ التوقيع">{formatDate(c.signedAt)}</Fact>
        <Fact label="بداية العقد">{formatDate(c.startDate)}</Fact>
        <Fact label="نهاية العقد">{formatDate(c.endDate)}</Fact>
        <Fact label="المساجد في العقد">{num(c.mosques.length)}</Fact>
        {platformMosques !== undefined && <Fact label="مساجدها في المنصة">{platformMosques}</Fact>}
      </div>
      {st.elapsed !== null && (
        <div className="contract-progress" title={`انقضى ${st.elapsed}% من مدة العقد`}>
          <span style={{ width: `${st.elapsed}%` }} />
          <small>انقضى {num(st.elapsed)}% من مدة العقد</small>
        </div>
      )}
      {(c.termNote || c.renewal) && (
        <p className="contract-note">
          {c.termNote}
          {c.termNote && c.renewal ? " — " : ""}
          {c.renewal}
        </p>
      )}
      <div className="contract-sections">
        {(c.firstParty || c.firstPartyRep || c.secondPartyRep) && (
          <Section title="الأطراف" open>
            <ul>
              {c.firstParty && (
                <li>
                  <b>الطرف الأول:</b> {c.firstParty}
                  {c.firstPartyRep ? ` — يمثلها ${c.firstPartyRep}` : ""}
                </li>
              )}
              <li>
                <b>الطرف الثاني:</b> جمعية يعمر للعناية بالمساجد
                {c.secondPartyRep ? ` — يمثلها ${c.secondPartyRep}` : ""}
              </li>
            </ul>
          </Section>
        )}
        {c.items.length > 0 && (
          <Section title="تفصيل قيمة العقد" open>
            <table className="contract-table">
              <tbody>
                {c.items.map((i, n) => (
                  <tr key={n}>
                    <td>{i.label}</td>
                    <td>{money(i.amount)}</td>
                  </tr>
                ))}
                {c.totalValue !== undefined && (
                  <tr className="total">
                    <td>الإجمالي</td>
                    <td>{money(c.totalValue)}</td>
                  </tr>
                )}
              </tbody>
            </table>
          </Section>
        )}
        <List title="الدفعات والسداد" items={c.payment} open />
        <List title="المساجد المشمولة" items={c.mosques} open />
        {c.deadlines.length > 0 && (
          <Section title="المهل الزمنية في العقد" open>
            <table className="contract-table">
              <tbody>
                {c.deadlines.map((d, n) => (
                  <tr key={n}>
                    <td>{d.label}</td>
                    <td>
                      <b>{d.limit}</b>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Section>
        )}
        {c.authority.length > 0 && (
          <Section title="مصفوفة الصلاحيات المالية">
            <table className="contract-table">
              <tbody>
                {c.authority.map((a, n) => (
                  <tr key={n}>
                    <td>{a.action}</td>
                    <td>{a.rule}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Section>
        )}
        <List title="نطاق العمل" items={c.scope} />
        <List title="التزامات المؤسسة (الطرف الأول)" items={c.firstObligations} />
        <List title="التزامات الجمعية (الطرف الثاني)" items={c.secondObligations} />
        <List title="أحكام عامة وإيقاف وخلافات" items={c.general} />
        <List title="الملاحق" items={c.annexes} />
        {c.notes && !hideNotes && (
          <Section title="ملاحظات" open>
            <p className="contract-pre">{c.notes}</p>
          </Section>
        )}
      </div>
    </>
  );
}
function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <small>{label}</small>
      <b>{children}</b>
    </div>
  );
}
function Section({ title, children, open }: { title: string; children: ReactNode; open?: boolean }) {
  return (
    <details className="contract-section" open={open}>
      <summary>{title}</summary>
      {children}
    </details>
  );
}
function List({ title, items, open }: { title: string; items: string[]; open?: boolean }) {
  if (!items?.length) return null;
  return (
    <Section title={title} open={open}>
      <ul>
        {items.map((x, i) => (
          <li key={i}>{x}</li>
        ))}
      </ul>
    </Section>
  );
}

/* ---------- Editing (admin) ---------- */
const lines = (s: string) =>
  s
    .split("\n")
    .map(x => x.trim())
    .filter(Boolean);
const pairs = (s: string) =>
  lines(s).map(l => {
    const i = l.indexOf("|");
    return i < 0 ? [l, ""] : [l.slice(0, i).trim(), l.slice(i + 1).trim()];
  });
const amount = (s: string) => Number(s.replace(/[^\d.]/g, ""));

function ContractForm({ institution, onClose }: { institution: OpsRecord; onClose: () => void }) {
  const ops = useOps();
  const c = (institution.data.contract || {}) as Partial<InstitutionContract>;
  const [f, setF] = useState({
    title: c.title || `عقد تشغيل وصيانة مساجد (${institution.name})`,
    signedAt: c.signedAt || "",
    startDate: c.startDate || "",
    endDate: c.endDate || "",
    termNote: c.termNote || "",
    renewal: c.renewal || "",
    firstParty: c.firstParty || institution.name,
    firstPartyRep: c.firstPartyRep || "",
    secondPartyRep: c.secondPartyRep || "",
    totalValue: c.totalValue !== undefined ? String(c.totalValue) : "",
    items: (c.items || []).map(i => `${i.label} | ${i.amount}`).join("\n"),
    payment: (c.payment || []).join("\n"),
    mosques: (c.mosques || []).join("\n"),
    deadlines: (c.deadlines || []).map(d => `${d.label} | ${d.limit}`).join("\n"),
    authority: (c.authority || []).map(a => `${a.action} | ${a.rule}`).join("\n"),
    scope: (c.scope || []).join("\n"),
    firstObligations: (c.firstObligations || []).join("\n"),
    secondObligations: (c.secondObligations || []).join("\n"),
    general: (c.general || []).join("\n"),
    annexes: (c.annexes || []).join("\n"),
    notes: c.notes || "",
  });
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) =>
    setF(v => ({ ...v, [k]: e.target.value }));
  async function submit() {
    setError("");
    const contract: InstitutionContract = {
      title: f.title.trim(),
      ...(f.signedAt ? { signedAt: f.signedAt } : {}),
      ...(f.startDate ? { startDate: f.startDate } : {}),
      ...(f.endDate ? { endDate: f.endDate } : {}),
      ...(f.termNote.trim() ? { termNote: f.termNote.trim() } : {}),
      ...(f.renewal.trim() ? { renewal: f.renewal.trim() } : {}),
      ...(f.firstParty.trim() ? { firstParty: f.firstParty.trim() } : {}),
      ...(f.firstPartyRep.trim() ? { firstPartyRep: f.firstPartyRep.trim() } : {}),
      ...(f.secondPartyRep.trim() ? { secondPartyRep: f.secondPartyRep.trim() } : {}),
      ...(f.totalValue.trim() ? { totalValue: amount(f.totalValue) } : {}),
      items: pairs(f.items).map(([label, v]) => ({ label, amount: amount(v) })),
      payment: lines(f.payment),
      mosques: lines(f.mosques),
      deadlines: pairs(f.deadlines).map(([label, limit]) => ({ label, limit })),
      authority: pairs(f.authority).map(([action, rule]) => ({ action, rule })),
      scope: lines(f.scope),
      firstObligations: lines(f.firstObligations),
      secondObligations: lines(f.secondObligations),
      general: lines(f.general),
      annexes: lines(f.annexes),
      ...(f.notes.trim() ? { notes: f.notes.trim() } : {}),
      ...(c.fileId ? { fileId: c.fileId, fileName: c.fileName } : {}),
    };
    const problem = checkContract(contract);
    if (problem) return setError(problem);
    if (file && file.type !== "application/pdf") return setError("ملف العقد يجب أن يكون PDF.");
    if (file && file.size > 15 * 1024 * 1024) return setError("الحد الأعلى للملف 15 ميجابايت.");
    try {
      await ops.run(async () => {
        if (file) {
          const saved = await api.upload({
            recordId: institution.id,
            fileName: file.name,
            mimeType: "application/pdf",
            base64: await fileBase64(file),
          });
          contract.fileId = saved.id;
          contract.fileName = file.name;
        }
        return api.save({
          kind: "institution",
          id: institution.id,
          name: institution.name,
          status: institution.status,
          data: { ...institution.data, contract },
        });
      }, "تم حفظ العقد");
      onClose();
    } catch (e: any) {
      setError(e?.message || "تعذر الحفظ");
    }
  }
  const area = (k: keyof typeof f, label: string, hint?: string, rows = 4) => (
    <Field label={label} hint={hint}>
      <textarea rows={rows} value={f[k]} onChange={set(k)} />
    </Field>
  );
  return (
    <Modal open wide title={`عقد ${institution.name}`} onClose={onClose}>
      <div className="form-grid">
        <Field label="عنوان العقد" required>
          <input value={f.title} onChange={set("title")} />
        </Field>
        <Field label="القيمة الإجمالية (ريال)">
          <input inputMode="decimal" value={f.totalValue} onChange={set("totalValue")} />
        </Field>
        <Field label="تاريخ التوقيع">
          <input type="date" value={f.signedAt} onChange={set("signedAt")} />
        </Field>
        <Field label="بداية العقد">
          <input type="date" value={f.startDate} onChange={set("startDate")} />
        </Field>
        <Field label="نهاية العقد" hint="يظهر تنبيه في «يحتاج قرارك» قبل 60 يومًا من النهاية">
          <input type="date" value={f.endDate} onChange={set("endDate")} />
        </Field>
        <Field label="التجديد">
          <input value={f.renewal} onChange={set("renewal")} />
        </Field>
        <Field label="الطرف الأول">
          <input value={f.firstParty} onChange={set("firstParty")} />
        </Field>
        <Field label="ممثل الطرف الأول">
          <input value={f.firstPartyRep} onChange={set("firstPartyRep")} />
        </Field>
        <Field label="ممثل الجمعية">
          <input value={f.secondPartyRep} onChange={set("secondPartyRep")} />
        </Field>
      </div>
      {area("termNote", "مدة العقد كما وردت", undefined, 2)}
      {area("items", "تفصيل القيمة", "سطر لكل بند: اسم البند | المبلغ")}
      {area("payment", "الدفعات والسداد", "سطر لكل بند")}
      {area("mosques", "المساجد المشمولة", "سطر لكل مسجد")}
      {area("deadlines", "المهل الزمنية", "سطر لكل مهلة: الإجراء | المهلة")}
      {area("authority", "مصفوفة الصلاحيات المالية", "سطر لكل إجراء: الإجراء | من يعتمد")}
      {area("scope", "نطاق العمل")}
      {area("firstObligations", "التزامات المؤسسة")}
      {area("secondObligations", "التزامات الجمعية")}
      {area("general", "أحكام عامة")}
      {area("annexes", "الملاحق")}
      {area("notes", "ملاحظات", undefined, 3)}
      <div className="contract-file">
        <input
          ref={input}
          type="file"
          accept="application/pdf"
          hidden
          onChange={e => setFile(e.target.files?.[0] || null)}
        />
        <button className="btn btn-secondary" type="button" onClick={() => input.current?.click()}>
          <Upload size={15} /> {c.fileId ? "استبدال ملف العقد" : "إرفاق ملف العقد (PDF)"}
        </button>
        <span className="muted">{file ? file.name : c.fileName || "لا يوجد ملف"}</span>
      </div>
      {error && <InfoNotice tone="amber">{error}</InfoNotice>}
      <div className="row-actions" style={{ marginTop: 16 }}>
        <button className="btn btn-secondary" onClick={onClose}>
          إلغاء
        </button>
        <button className="btn btn-primary" disabled={ops.busy} onClick={submit}>
          <Building2 size={15} /> حفظ العقد
        </button>
      </div>
    </Modal>
  );
}
