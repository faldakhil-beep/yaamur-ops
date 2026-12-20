import { seesAll } from "@/lib/access";
import {
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import {
  AlertTriangle,
  ArrowUpFromLine,
  CheckCircle2,
  ClipboardList,
  History,
  LockKeyhole,
  Package,
  Plus,
  Settings2,
  ShieldCheck,
  Trash2,
  Truck,
} from "lucide-react";
import { PRODUCT_DEFAULTS, todayRiyadh, type OpsRecord } from "@shared/ops";
import { useOps } from "@/contexts/OpsContext";
import { api } from "@/lib/ops-api";
import {
  AttachmentBox,
  DataTable,
  EmptyState,
  ExportButton,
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
  num,
} from "@/components/ops/ui";

type Tab = "balances" | "products" | "supplies" | "movements";
type MoveType = "supply" | "issue" | "adjust";
type Dialog =
  | { type: "product"; id?: string; template?: number }
  | { type: "limits"; id: string }
  | {
      type: "movement";
      mosqueId?: string;
      productId?: string;
      moveType?: MoveType;
    }
  | { type: "supply"; id?: string }
  | { type: "approve"; id: string }
  | { type: "archive"; id: string }
  | { type: "details"; id: string }
  | null;
type ProductForm = {
  name: string;
  unit: string;
  maxStock: string;
  alertAt: string;
  cartonFactor: string;
  notes: string;
  unitChangeNote: string;
  unitConversionFactor: string;
};
type MoveForm = {
  mosqueId: string;
  productId: string;
  type: MoveType;
  quantity: string;
  unit: string;
  date: string;
  supplier: string;
  notes: string;
};
type SupplyLine = {
  key: number;
  productId: string;
  quantity: string;
  unit: string;
  rate?: string;
  rateEdited?: boolean;
  original?: Record<string, any>;
};
type SupplyForm = {
  institutionId: string;
  mosqueId: string;
  date: string;
  supplier: string;
  notes: string;
  lines: SupplyLine[];
};
const moveLabels: Record<MoveType, string> = {
  supply: "توريد",
  issue: "صرف",
  adjust: "تعديل الرصيد",
};
const tabLabels: Record<Tab, string> = {
  balances: "أرصدة المساجد",
  products: "المنتجات",
  supplies: "التوريدات",
  movements: "سجل الحركات",
};
const finite = (value: unknown) =>
  Number.isFinite(Number(value)) ? Number(value) : 0;
const unitOf = (r?: OpsRecord) => String(r?.data.unit || "وحدة");
const errorMessage = (e: unknown) =>
  e instanceof Error
    ? e.message
    : "تعذر تنفيذ العملية. راجع البيانات وأعد المحاولة.";
function periodStart() {
  const d = new Date(todayRiyadh() + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() - 29);
  return d.toISOString().slice(0, 10);
}
function datePart(r: OpsRecord) {
  return (r.date || r.createdAt).slice(0, 10);
}
function moveType(r: OpsRecord): MoveType | undefined {
  const t = r.data.type;
  return ["supply", "issue", "adjust"].includes(t) ? t : undefined;
}
function movementNumber(r: OpsRecord, key: "before" | "after") {
  const value =
    r.data[key] ??
    r.data[`${key}Quantity`] ??
    r.data[`quantity${key === "before" ? "Before" : "After"}`];
  return value === undefined || value === null ? "—" : num(value);
}
function movementActor(r: OpsRecord) {
  return String(r.data.actorName || r.data.actor || `المستخدم #${r.createdBy}`);
}
function movementAmount(r: OpsRecord) {
  return finite(r.data.quantity);
}
function isSupplyApproved(r: OpsRecord) {
  return (
    r.status === "معتمد" || !!r.data.approvedAt || r.data.stockApplied === true
  );
}
function Quantity({ value, unit }: { value: unknown; unit: string }) {
  return (
    <span>
      <b dir="ltr">{num(value)}</b> <span className="muted small">{unit}</span>
    </span>
  );
}
function DetailField({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <div>
      <small>{label}</small>
      <b>{children}</b>
    </div>
  );
}

export function InventoryPage() {
  const ops = useOps();
  const [tab, setTab] = useState<Tab>("balances");
  const [search, setSearch] = useState("");
  const [institutionId, setInstitutionId] = useState("");
  const [mosqueId, setMosqueId] = useState("");
  const [productId, setProductId] = useState("");
  const [lowOnly, setLowOnly] = useState(false);
  const [from, setFrom] = useState(periodStart);
  const [to, setTo] = useState(todayRiyadh);
  const [movementFilter, setMovementFilter] = useState("");
  const [supplyStatus, setSupplyStatus] = useState("");
  const [dialog, setDialog] = useState<Dialog>(null);
  const [pending, setPending] = useState(false);
  const [formError, setFormError] = useState("");
  const [productForm, setProductForm] = useState<ProductForm>({
    name: "",
    unit: "علبة",
    maxStock: "",
    alertAt: "",
    cartonFactor: "",
    notes: "",
    unitChangeNote: "",
    unitConversionFactor: "",
  });
  const [limits, setLimits] = useState({ maxStock: "", alertAt: "" });
  const [move, setMove] = useState<MoveForm>({
    mosqueId: "",
    productId: "",
    type: "supply",
    quantity: "",
    unit: "",
    date: todayRiyadh(),
    supplier: "",
    notes: "",
  });
  const [supply, setSupply] = useState<SupplyForm>({
    institutionId: "",
    mosqueId: "",
    date: todayRiyadh(),
    supplier: "",
    notes: "",
    lines: [{ key: 1, productId: "", quantity: "", unit: "" }],
  });
  const [approvalNote, setApprovalNote] = useState("");
  const inFlight = useRef(false);
  const nextLine = useRef(2);

  const live = useMemo(
    () => ops.records.filter(r => !r.archivedAt),
    [ops.records]
  );
  const products = live.filter(r => r.kind === "product");
  const mosques = live.filter(r => r.kind === "mosque");
  const institutions = live.filter(r => r.kind === "institution");
  const balances = live.filter(r => r.kind === "balance");
  const supplies = live.filter(r => r.kind === "supply");
  const movements = live.filter(r => r.kind === "movement");
  const byId = new Map(ops.records.map(r => [r.id, r]));
  const nameOf = (id: string | null | undefined) =>
    id ? byId.get(id)?.name || "سجل مرتبط غير متاح" : "—";
  const institutionOf = (r: OpsRecord) =>
    r.institutionId || byId.get(r.mosqueId || "")?.institutionId || "";
  const productOf = (r: OpsRecord) => byId.get(r.data.productId);
  const maxOf = (r: OpsRecord) =>
    finite(r.data.maxStock ?? productOf(r)?.data.maxStock);
  const alertOf = (r: OpsRecord) =>
    finite(r.data.alertAt ?? productOf(r)?.data.alertAt);
  const isLow = (r: OpsRecord) => finite(r.data.quantity) <= alertOf(r);
  const matches = (r: OpsRecord) => {
    if (r.kind === "product")
      return (
        (!productId || r.id === productId) &&
        `${r.name} ${r.data.unit || ""} ${r.data.notes || ""}`
          .toLocaleLowerCase()
          .includes(search.trim().toLocaleLowerCase())
      );
    if (institutionId && institutionOf(r) !== institutionId) return false;
    if (mosqueId && r.mosqueId !== mosqueId) return false;
    const lines = Array.isArray(r.data.lines) ? r.data.lines : [];
    if (
      productId &&
      r.data.productId !== productId &&
      !lines.some((l: any) => l.productId === productId)
    )
      return false;
    const text = [
      r.name,
      r.id,
      r.data.code,
      nameOf(r.mosqueId),
      nameOf(institutionOf(r)),
      nameOf(r.data.productId),
      ...lines.map((l: any) => nameOf(l.productId)),
      r.data.supplier,
      r.data.notes,
      movementActor(r),
    ]
      .join(" ")
      .toLocaleLowerCase();
    return text.includes(search.trim().toLocaleLowerCase());
  };
  const validPeriod = !from || !to || from <= to;
  const inPeriod = (r: OpsRecord) =>
    validPeriod && (!from || datePart(r) >= from) && (!to || datePart(r) <= to);
  const filteredBalances = balances.filter(
    r => matches(r) && (!lowOnly || isLow(r))
  );
  const filteredProducts = products.filter(matches);
  const filteredSupplies = supplies
    .filter(
      r =>
        matches(r) &&
        inPeriod(r) &&
        (!supplyStatus || r.status === supplyStatus)
    )
    .sort((a, b) =>
      (b.date || b.createdAt).localeCompare(a.date || a.createdAt)
    );
  const filteredMovements = movements
    .filter(
      r =>
        matches(r) &&
        inPeriod(r) &&
        (!movementFilter || moveType(r) === movementFilter)
    )
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const currentRows =
    tab === "balances"
      ? filteredBalances
      : tab === "products"
        ? filteredProducts
        : tab === "supplies"
          ? filteredSupplies
          : filteredMovements;
  const lowBalances = balances.filter(isLow);
  const selected =
    dialog && "id" in dialog && dialog.id ? byId.get(dialog.id) : undefined;
  const selectedProduct = products.find(p => p.id === move.productId);
  const selectedBalance = balances.find(
    r => r.mosqueId === move.mosqueId && r.data.productId === move.productId
  );
  const conversion =
    move.unit === "كرتون" ? finite(selectedProduct?.data.cartonFactor) : 1;
  const convertedQuantity = finite(move.quantity) * conversion;
  const beforeQuantity = finite(selectedBalance?.data.quantity);
  const afterQuantity =
    move.type === "adjust"
      ? convertedQuantity
      : beforeQuantity +
        (move.type === "issue" ? -convertedQuantity : convertedQuantity);
  const locked = pending || ops.busy;

  function closeDialog() {
    if (!inFlight.current) {
      setDialog(null);
      setFormError("");
    }
  }
  function openDetails(r: OpsRecord) {
    setFormError("");
    setDialog({ type: "details", id: r.id });
  }
  function openProduct(r?: OpsRecord, template?: number) {
    const def = template === undefined ? undefined : PRODUCT_DEFAULTS[template];
    setProductForm({
      name: r?.name || def?.name || "",
      unit: r?.data.unit || def?.unit || "علبة",
      maxStock: r?.data.maxStock == null ? "" : String(r.data.maxStock),
      alertAt: r?.data.alertAt == null ? "" : String(r.data.alertAt),
      cartonFactor:
        r?.data.cartonFactor == null
          ? def
            ? String(def.cartonFactor)
            : ""
          : String(r.data.cartonFactor),
      notes: r?.data.notes || "",
      unitChangeNote: "",
      unitConversionFactor: "",
    });
    setFormError("");
    setDialog({ type: "product", id: r?.id, template });
  }
  function openLimits(r: OpsRecord) {
    setLimits({ maxStock: String(maxOf(r)), alertAt: String(alertOf(r)) });
    setFormError("");
    setDialog({ type: "limits", id: r.id });
  }
  function openMove(type: MoveType = "supply", r?: OpsRecord) {
    const pId = r?.data.productId || productId || "";
    setMove({
      mosqueId: r?.mosqueId || mosqueId,
      productId: pId,
      type,
      quantity: "",
      unit: products.find(p => p.id === pId)?.data.unit || "",
      date: todayRiyadh(),
      supplier: "",
      notes: "",
    });
    setFormError("");
    setDialog({ type: "movement", moveType: type });
  }
  function openSupply(r?: OpsRecord) {
    const rawLines: any[] = Array.isArray(r?.data.lines)
      ? r.data.lines
      : Array.isArray(r?.data.items)
        ? r.data.items
        : [];
    setSupply({
      institutionId:
        r?.institutionId ||
        institutionId ||
        byId.get(mosqueId)?.institutionId ||
        "",
      mosqueId: r?.mosqueId || mosqueId,
      date: r?.date?.slice(0, 10) || todayRiyadh(),
      supplier: r?.data.supplier || "",
      notes: r?.data.notes || "",
      lines: rawLines.length
        ? rawLines.map(l => ({
            key: nextLine.current++,
            productId: l.productId || "",
            quantity: String(l.quantity ?? ""),
            unit:
              l.unit ||
              products.find(p => p.id === l.productId)?.data.unit ||
              "",
            rate:
              l.rate == null && l.unitCost == null && l.unitPrice == null
                ? ""
                : String(l.rate ?? l.unitCost ?? l.unitPrice),
            rateEdited: false,
            original: { ...l },
          }))
        : [{ key: nextLine.current++, productId: "", quantity: "", unit: "" }],
    });
    setFormError("");
    setDialog({ type: "supply", id: r?.id });
  }
  async function perform(
    fn: () => Promise<unknown>,
    onSuccess: () => void = closeDialog
  ) {
    if (inFlight.current || ops.busy || !seesAll(ops.user)) return;
    inFlight.current = true;
    setPending(true);
    setFormError("");
    try {
      await fn();
      inFlight.current = false;
      onSuccess();
    } catch (e) {
      setFormError(errorMessage(e));
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }
  function validateLimits(max: string, alert: string) {
    if (
      !max.trim() ||
      !alert.trim() ||
      !Number.isFinite(Number(max)) ||
      !Number.isFinite(Number(alert)) ||
      Number(max) <= 0 ||
      Number(alert) < 0 ||
      Number(alert) > Number(max)
    )
      throw new Error(
        "أدخل حدًا أعلى أكبر من صفر، وحد تنبيه بين صفر والحد الأعلى."
      );
  }
  async function saveProduct(e: FormEvent) {
    e.preventDefault();
    await perform(async () => {
      validateLimits(productForm.maxStock, productForm.alertAt);
      if (!productForm.name.trim() || !productForm.unit.trim())
        throw new Error("اسم المنتج ووحدته مطلوبان.");
      if (
        productForm.cartonFactor &&
        (!Number.isFinite(Number(productForm.cartonFactor)) ||
          Number(productForm.cartonFactor) <= 0)
      )
        throw new Error("معامل الكرتون يجب أن يكون رقمًا موجبًا.");
      if (
        selected &&
        unitOf(selected) !== productForm.unit.trim() &&
        productForm.unitChangeNote.trim().length < 10
      )
        throw new Error(
          "وثّق سبب تعديل الوحدة بملاحظة واضحة من 10 أحرف على الأقل."
        );
      if (
        selected &&
        unitOf(selected) !== productForm.unit.trim() &&
        (!Number.isFinite(Number(productForm.unitConversionFactor)) ||
          Number(productForm.unitConversionFactor) <= 0)
      )
        throw new Error(
          "أدخل عدد الوحدات الجديدة مقابل كل وحدة قديمة؛ يجب أن يكون رقمًا موجبًا."
        );
      if (
        selected &&
        finite(selected.data.cartonFactor) > 0 &&
        !productForm.cartonFactor.trim()
      )
        throw new Error(
          "أدخل معامل الكرتون المعتمد؛ لا يمكن إلغاء تحويل قائم بترك الحقل فارغًا."
        );
      await ops.save({
        kind: "product",
        id: selected?.id,
        name: productForm.name.trim(),
        status: selected?.status || "نشط",
        data: {
          unit: productForm.unit.trim(),
          maxStock: Number(productForm.maxStock),
          alertAt: Number(productForm.alertAt),
          ...(productForm.cartonFactor
            ? { cartonFactor: Number(productForm.cartonFactor) }
            : {}),
          notes: productForm.notes.trim(),
          ...(productForm.unitChangeNote.trim()
            ? { unitChangeNote: productForm.unitChangeNote.trim() }
            : {}),
          ...(selected && unitOf(selected) !== productForm.unit.trim()
            ? { unitConversionFactor: Number(productForm.unitConversionFactor) }
            : {}),
        },
      });
    });
  }
  async function saveLimits(e: FormEvent) {
    e.preventDefault();
    await perform(async () => {
      if (!selected || selected.kind !== "balance")
        throw new Error("الرصيد غير متاح.");
      validateLimits(limits.maxStock, limits.alertAt);
      await ops.save({
        kind: "balance",
        id: selected.id,
        name: selected.name,
        data: {
          maxStock: Number(limits.maxStock),
          alertAt: Number(limits.alertAt),
        },
      });
    });
  }
  async function saveMovement(e: FormEvent) {
    e.preventDefault();
    await perform(async () => {
      if (
        !move.mosqueId ||
        !selectedProduct ||
        !mosques.some(m => m.id === move.mosqueId)
      )
        throw new Error("اختر مسجدًا ومنتجًا متاحين.");
      if (
        !move.quantity.trim() ||
        !Number.isFinite(Number(move.quantity)) ||
        Number(move.quantity) < 0 ||
        (move.type !== "adjust" && Number(move.quantity) === 0)
      )
        throw new Error(
          move.type === "adjust"
            ? "أدخل الرصيد المستهدف، صفر أو أكثر."
            : "أدخل كمية أكبر من صفر."
        );
      if (!move.date) throw new Error("تاريخ الحركة مطلوب.");
      if (move.unit === "كرتون" && conversion <= 0)
        throw new Error("لم يُضبط معامل الكرتون لهذا المنتج.");
      if (move.type === "issue" && afterQuantity < 0)
        throw new Error(
          "الكمية المطلوبة تتجاوز رصيد المسجد. لا يسمح بالصرف السالب."
        );
      if (move.type === "adjust" && move.notes.trim().length < 10)
        throw new Error(
          "وثّق سبب تعديل الرصيد بملاحظة واضحة من 10 أحرف على الأقل."
        );
      await ops.run(
        () =>
          api.stockMove({
            mosqueId: move.mosqueId,
            productId: move.productId,
            type: move.type,
            quantity: Number(move.quantity),
            unit: move.unit || unitOf(selectedProduct),
            date: move.date,
            supplier: move.supplier.trim(),
            notes: move.notes.trim(),
          }),
        "تم تسجيل الحركة وتحديث الرصيد"
      );
    });
  }
  async function saveSupply(e: FormEvent) {
    e.preventDefault();
    let saved: OpsRecord | undefined;
    await perform(
      async () => {
        if (
          selected &&
          (isSupplyApproved(selected) || selected.status !== "مسودة")
        )
          throw new Error(
            "لا يمكن تعديل توريد بعد اعتماده أو خارج حالة المسودة."
          );
        const mosque = mosques.find(r => r.id === supply.mosqueId);
        if (
          !supply.institutionId ||
          !mosque ||
          mosque.institutionId !== supply.institutionId
        )
          throw new Error("اختر المؤسسة ومسجدًا تابعًا لها.");
        if (!supply.date || !supply.supplier.trim())
          throw new Error("تاريخ التوريد واسم المورد مطلوبان.");
        if (!supply.lines.length)
          throw new Error("أضف منتجًا واحدًا على الأقل.");
        const ids = new Set<string>();
        const lines = supply.lines.map(l => {
          const p = products.find(p => p.id === l.productId);
          if (
            !p ||
            !l.quantity.trim() ||
            !Number.isFinite(Number(l.quantity)) ||
            Number(l.quantity) <= 0
          )
            throw new Error("اختر منتجًا وأدخل كمية موجبة لكل بند.");
          if (ids.has(p.id))
            throw new Error("المنتج مكرر؛ اجمع كمياته في بند واحد.");
          ids.add(p.id);
          if (l.unit === "كرتون" && finite(p.data.cartonFactor) <= 0)
            throw new Error(`لم يُضبط معامل الكرتون لمنتج ${p.name}.`);
          if (
            l.rate?.trim() &&
            (!Number.isFinite(Number(l.rate)) || Number(l.rate) < 0)
          )
            throw new Error("سعر الوحدة الاختياري يجب أن يكون رقمًا غير سالب.");
          const original = { ...l.original };
          if (l.rateEdited) {
            delete original.rate;
            delete original.unitCost;
            delete original.unitPrice;
          }
          return {
            ...original,
            productId: p.id,
            quantity: Number(l.quantity),
            unit: l.unit || unitOf(p),
            ...(l.rate?.trim()
              ? { rate: Number(l.rate) }
              : l.rateEdited
                ? { rate: null }
                : {}),
          };
        });
        saved = await ops.save({
          kind: "supply",
          id: selected?.id,
          name: selected?.name || `توريد إلى ${mosque.name}`,
          status: "مسودة",
          institutionId: supply.institutionId,
          mosqueId: supply.mosqueId,
          date: supply.date,
          data: {
            supplier: supply.supplier.trim(),
            notes: supply.notes.trim(),
            lines,
          },
        });
        return saved;
      },
      () => {
        setTab("supplies");
        if (saved?.id) setDialog({ type: "details", id: saved.id });
        else closeDialog();
      }
    );
  }
  function relatedMovements(balance: OpsRecord) {
    return movements.filter(
      m =>
        m.mosqueId === balance.mosqueId &&
        m.data.productId === balance.data.productId
    );
  }
  function lastMovement(balance: OpsRecord, type: MoveType) {
    return relatedMovements(balance)
      .filter(m => moveType(m) === type)
      .sort((a, b) =>
        (b.date || b.createdAt).localeCompare(a.date || a.createdAt)
      )[0];
  }
  function consumption(balance: OpsRecord) {
    const actualIssues = relatedMovements(balance).filter(
      m => moveType(m) === "issue" && inPeriod(m)
    );
    const total = actualIssues.reduce(
      (sum, m) => sum + Math.abs(movementAmount(m)),
      0
    );
    let days = 0;
    if (validPeriod && from && to)
      days =
        Math.floor(
          (Date.parse(to + "T12:00:00Z") - Date.parse(from + "T12:00:00Z")) /
            86400000
        ) + 1;
    return {
      total,
      days,
      daily: days > 0 ? total / days : null,
      count: actualIssues.length,
    };
  }
  function updateSupplyLine(key: number, patch: Partial<SupplyLine>) {
    setSupply(s => ({
      ...s,
      lines: s.lines.map(l => (l.key === key ? { ...l, ...patch } : l)),
    }));
  }
  function productSelect(
    value: string,
    onChange: (id: string) => void,
    required = false
  ) {
    return (
      <select
        value={value}
        onChange={e => onChange(e.target.value)}
        required={required}
      >
        <option value="">{required ? "اختر المنتج" : "كل المنتجات"}</option>
        {products.map(p => (
          <option value={p.id} key={p.id}>
            {p.name}
          </option>
        ))}
      </select>
    );
  }
  function unitSelect(
    p: OpsRecord | undefined,
    value: string,
    onChange: (unit: string) => void
  ) {
    return (
      <select
        value={value || unitOf(p)}
        onChange={e => onChange(e.target.value)}
        disabled={!p}
      >
        <option value={unitOf(p)}>{unitOf(p)} — الوحدة المعتمدة</option>
        {p && finite(p.data.cartonFactor) > 0 && unitOf(p) !== "كرتون" && (
          <option value="كرتون">
            كرتون ({num(p.data.cartonFactor)} {unitOf(p)})
          </option>
        )}
      </select>
    );
  }

  if (ops.loading) return <Spinner label="جاري تحميل المخزون..." />;
  if (!ops.user && ops.error)
    return (
      <div className="page-grid">
        <PageHead title="المخزون والتوريد" />
        <Panel>
          <InfoNotice tone="red">{ops.error}</InfoNotice>
          <button
            className="btn btn-secondary"
            onClick={() => void ops.refresh()}
          >
            إعادة تحميل البيانات
          </button>
        </Panel>
      </div>
    );
  if (!seesAll(ops.user))
    return (
      <div className="page-grid">
        <PageHead
          title="المخزون والتوريد"
          subtitle="مساحة إدارة مخزون المساجد"
        />
        <Panel>
          <EmptyState
            icon={<LockKeyhole size={28} />}
            title="هذه المساحة مخصصة لمسؤول التشغيل"
            description="لا تملك صلاحية الاطلاع على بيانات المخزون الإدارية أو إجراء حركات عليه. يمكنك متابعة مهام التوريد المسندة إليك من صفحة مهامك."
          />
        </Panel>
      </div>
    );

  return (
    <div className="page-grid">
      <PageHead
        eyebrow="التشغيل / المخزون"
        title="المخزون والتوريد"
        subtitle="رصيد مستقل لكل مسجد، وحركة موثقة لكل كمية."
        action={
          <>
            <button
              className="btn btn-secondary"
              disabled={locked || !products.length || !mosques.length}
              onClick={() => openMove("issue")}
            >
              <ArrowUpFromLine size={17} /> صرف مخزون
            </button>
            <button
              className="btn btn-primary"
              disabled={locked || !products.length || !mosques.length}
              onClick={() => openSupply()}
            >
              <Plus size={18} /> توريد جديد
            </button>
          </>
        }
      />
      {ops.error && (
        <InfoNotice tone="red">
          {ops.error}{" "}
          <button
            className="btn btn-ghost"
            disabled={locked}
            onClick={() =>
              void perform(
                () => ops.refresh(),
                () => {}
              )
            }
          >
            إعادة المحاولة
          </button>
        </InfoNotice>
      )}
      <div className="stats-grid">
        <Stat
          label="المنتجات المعتمدة"
          value={num(products.length)}
          note="تعريفات الوحدات والتحويلات"
          icon={<Package size={21} />}
        />
        <Stat
          label="أرصدة المساجد"
          value={num(balances.length)}
          note={`${num(new Set(balances.map(r => r.mosqueId)).size)} مسجد له رصيد مسجل`}
          icon={<ClipboardList size={21} />}
        />
        <Stat
          label="عند حد التنبيه أو دونه"
          value={num(lowBalances.length)}
          note="أرصدة تستدعي مراجعة التوريد"
          icon={<AlertTriangle size={21} />}
          tone={lowBalances.length ? "red" : "green"}
        />
        <Stat
          label="توريدات بانتظار الاعتماد"
          value={num(
            supplies.filter(r => r.status === "مسودة" && !isSupplyApproved(r))
              .length
          )}
          note="لا تؤثر المسودة في المخزون"
          icon={<Truck size={21} />}
        />
      </div>
      <div className="tabs" role="tablist" aria-label="أقسام المخزون">
        {(Object.keys(tabLabels) as Tab[]).map(t => (
          <button
            key={t}
            role="tab"
            aria-selected={tab === t}
            className={tab === t ? "active" : ""}
            onClick={() => setTab(t)}
          >
            {tabLabels[t]}
          </button>
        ))}
      </div>
      <Panel
        title={tabLabels[tab]}
        subtitle={
          tab === "balances"
            ? "حدود وتنبيهات خاصة بكل مسجد ومنتج؛ تغيير الكمية لا يتم إلا بحركة موثقة."
            : tab === "products"
              ? "الوحدة والتحويل إعدادات حقيقية؛ لا تتضمن أرصدة أو تاريخًا افتراضيًا."
              : tab === "supplies"
                ? "احفظ البنود أولًا، أرفق مستنداتها، ثم اعتمد التوريد."
                : "حركات دائمة للقراءة فقط؛ لا يمكن حذفها أو تعديلها."
        }
        action={
          <div className="row-actions">
            {currentRows.length > 0 && (
              <>
                <ExportButton
                  kind={
                    tab === "balances"
                      ? "balance"
                      : tab === "products"
                        ? "product"
                        : tab === "supplies"
                          ? "supply"
                          : "movement"
                  }
                  ids={currentRows.map(r => r.id)}
                  label="Excel · النتائج الحالية"
                />
                <ExportButton
                  format="pdf"
                  kind={
                    tab === "balances"
                      ? "balance"
                      : tab === "products"
                        ? "product"
                        : tab === "supplies"
                          ? "supply"
                          : "movement"
                  }
                  ids={currentRows.map(r => r.id)}
                  label="PDF · النتائج الحالية"
                />
              </>
            )}
            {tab === "products" && (
              <button
                className="btn btn-primary"
                disabled={locked}
                onClick={() => openProduct()}
              >
                <Plus size={16} /> إضافة منتج
              </button>
            )}
            {tab === "movements" && (
              <button
                className="btn btn-primary"
                disabled={locked || !products.length || !mosques.length}
                onClick={() => openMove()}
              >
                <Plus size={16} /> تسجيل حركة
              </button>
            )}
          </div>
        }
      >
        <div className="filter-bar">
          <SearchBox
            value={search}
            onChange={setSearch}
            placeholder={
              tab === "products"
                ? "ابحث باسم المنتج أو الوحدة..."
                : "ابحث بالمسجد، المؤسسة، المنتج أو المورد..."
            }
          />
          {tab !== "products" && (
            <>
              <select
                aria-label="تصفية حسب المؤسسة"
                value={institutionId}
                onChange={e => {
                  setInstitutionId(e.target.value);
                  setMosqueId("");
                }}
              >
                <option value="">كل المؤسسات</option>
                {institutions.map(i => (
                  <option key={i.id} value={i.id}>
                    {i.name}
                  </option>
                ))}
              </select>
              <select
                aria-label="تصفية حسب المسجد"
                value={mosqueId}
                onChange={e => setMosqueId(e.target.value)}
              >
                <option value="">كل المساجد</option>
                {mosques
                  .filter(
                    m => !institutionId || m.institutionId === institutionId
                  )
                  .map(m => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
              </select>
            </>
          )}
          <label className="field">
            <span className="small">المنتج</span>
            {productSelect(productId, setProductId)}
          </label>
          {tab === "balances" && (
            <label className="field">
              <span>التنبيهات</span>
              <select
                value={lowOnly ? "low" : "all"}
                onChange={e => setLowOnly(e.target.value === "low")}
              >
                <option value="all">كل الأرصدة</option>
                <option value="low">عند حد التنبيه أو دونه</option>
              </select>
            </label>
          )}
          {tab === "movements" && (
            <select
              aria-label="نوع الحركة"
              value={movementFilter}
              onChange={e => setMovementFilter(e.target.value)}
            >
              <option value="">كل الحركات</option>
              {(Object.keys(moveLabels) as MoveType[]).map(t => (
                <option key={t} value={t}>
                  {moveLabels[t]}
                </option>
              ))}
            </select>
          )}
          {tab === "supplies" && (
            <select
              aria-label="حالة التوريد"
              value={supplyStatus}
              onChange={e => setSupplyStatus(e.target.value)}
            >
              <option value="">كل الحالات</option>
              <option>مسودة</option>
              <option>معتمد</option>
            </select>
          )}
        </div>
        {tab !== "products" && (
          <div className="filter-bar">
            <Field
              label={
                tab === "balances" ? "فترة الاستهلاك — من" : "التاريخ — من"
              }
            >
              <input
                type="date"
                value={from}
                onChange={e => setFrom(e.target.value)}
              />
            </Field>
            <Field label="إلى">
              <input
                type="date"
                value={to}
                onChange={e => setTo(e.target.value)}
              />
            </Field>
            <span className="muted small">
              {tab === "balances"
                ? "معدل يومي = مجموع الصرف الفعلي ÷ عدد أيام الفترة؛ لا توجد توقعات."
                : `${num(currentRows.length)} نتيجة في الفترة المحددة`}
            </span>
          </div>
        )}
        {!validPeriod && tab !== "products" && (
          <p role="alert" className="error-text">
            تاريخ البداية يجب أن يسبق تاريخ النهاية.
          </p>
        )}
        {tab === "balances" && (
          <>
            {!filteredBalances.length ? (
              <EmptyState
                icon={<Package size={28} />}
                title={
                  balances.length
                    ? "لا توجد أرصدة تطابق التصفية"
                    : "لم يُسجّل رصيد لأي مسجد بعد"
                }
                description={
                  balances.length
                    ? "غيّر المؤسسة أو المسجد أو المنتج أو حد التنبيه لرؤية النتائج."
                    : "يتكوّن الرصيد عند اعتماد أول توريد أو تسجيل حركة. لا تنشأ كميات افتراضية."
                }
                action={
                  !balances.length && (
                    <button
                      className="btn btn-primary"
                      disabled={locked || !products.length || !mosques.length}
                      onClick={() => openSupply()}
                    >
                      <Plus size={16} /> إنشاء أول توريد
                    </button>
                  )
                }
              />
            ) : (
              <div className="page-grid">
                {filteredBalances.map(r => {
                  const p = productOf(r);
                  const maximum = maxOf(r);
                  const quantity = finite(r.data.quantity);
                  const ratio = maximum > 0 ? (quantity / maximum) * 100 : null;
                  const usage = consumption(r);
                  const lastSupply = lastMovement(r, "supply");
                  const lastIssue = lastMovement(r, "issue");
                  const u = r.data.unit || unitOf(p);
                  return (
                    <Panel
                      key={r.id}
                      title={p?.name || r.name}
                      subtitle={`${nameOf(r.mosqueId)} · ${nameOf(institutionOf(r))}`}
                      action={
                        <StatusBadge
                          status={
                            isLow(r)
                              ? "منخفض"
                              : maximum > 0 && quantity > maximum
                                ? "فوق الحد الأعلى"
                                : "متوفر"
                          }
                        />
                      }
                    >
                      <div className="detail-grid">
                        <DetailField label="الرصيد الحالي">
                          <Quantity value={quantity} unit={u} />
                        </DetailField>
                        <DetailField label="الحد الأعلى">
                          <Quantity value={maximum} unit={u} />
                        </DetailField>
                        <DetailField label="حد التنبيه">
                          <Quantity value={alertOf(r)} unit={u} />
                        </DetailField>
                        <DetailField label="نسبة الرصيد">
                          {ratio === null
                            ? "الحد الأعلى غير مضبوط"
                            : `${num(Number(ratio.toFixed(1)))}%`}
                        </DetailField>
                      </div>
                      <div
                        className="progress-track"
                        role="progressbar"
                        aria-label={`نسبة مخزون ${p?.name || r.name} في ${nameOf(r.mosqueId)}`}
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={Math.min(100, Math.max(0, ratio || 0))}
                        aria-valuetext={
                          ratio === null
                            ? "لم يُضبط الحد الأعلى"
                            : `${num(Number(ratio.toFixed(1)))}% من الحد الأعلى`
                        }
                      >
                        <div
                          className="progress-fill"
                          style={{
                            width: `${Math.min(100, Math.max(0, ratio || 0))}%`,
                          }}
                        />
                      </div>
                      <div className="detail-grid">
                        <DetailField label="الصرف في الفترة">
                          <Quantity value={usage.total} unit={u} />
                        </DetailField>
                        <DetailField label="معدل الاستهلاك اليومي">
                          {usage.daily === null
                            ? "حدد بداية ونهاية الفترة"
                            : `${num(Number(usage.daily.toFixed(2)))} ${u} / يوم`}
                        </DetailField>
                        <DetailField label="آخر توريد">
                          {lastSupply
                            ? formatDate(
                                lastSupply.date || lastSupply.createdAt
                              )
                            : "لا يوجد توريد مسجل"}
                        </DetailField>
                        <DetailField label="آخر صرف">
                          {lastIssue
                            ? formatDate(lastIssue.date || lastIssue.createdAt)
                            : "لا يوجد صرف مسجل"}
                        </DetailField>
                      </div>
                      {isLow(r) && (
                        <InfoNotice tone="red">
                          الرصيد عند حد التنبيه أو دونه. راجع الاحتياج الفعلي
                          قبل تسجيل توريد جديد.
                        </InfoNotice>
                      )}
                      {maximum > 0 && quantity > maximum && (
                        <InfoNotice>
                          الرصيد يتجاوز الحد الأعلى المحدد؛ راجع الحدود أو
                          التوريدات الأخيرة.
                        </InfoNotice>
                      )}
                      <div className="form-actions">
                        <button
                          className="btn btn-ghost"
                          onClick={() => openDetails(r)}
                        >
                          <History size={16} /> التفاصيل والتدقيق
                        </button>
                        <button
                          className="btn btn-secondary"
                          disabled={locked}
                          onClick={() => openLimits(r)}
                        >
                          <Settings2 size={16} /> ضبط الحدود
                        </button>
                        <button
                          className="btn btn-secondary"
                          disabled={locked || !p || !!p.archivedAt}
                          onClick={() => openMove("adjust", r)}
                        >
                          تعديل الرصيد
                        </button>
                        <button
                          className="btn btn-primary"
                          disabled={
                            locked || quantity <= 0 || !p || !!p.archivedAt
                          }
                          onClick={() => openMove("issue", r)}
                        >
                          <ArrowUpFromLine size={16} /> صرف
                        </button>
                      </div>
                    </Panel>
                  );
                })}
              </div>
            )}
          </>
        )}
        {tab === "products" && (
          <>
            {filteredProducts.length ? (
              <div className="page-grid">
                {filteredProducts.map(p => (
                  <Panel
                    key={p.id}
                    title={p.name}
                    subtitle="تعريف المنتج ووحدة المخزون"
                    action={<StatusBadge status={p.status || "نشط"} />}
                  >
                    <div className="detail-grid">
                      <DetailField label="الوحدة المعتمدة">
                        {unitOf(p)}
                      </DetailField>
                      <DetailField label="تحويل الكرتون">
                        {finite(p.data.cartonFactor) > 0
                          ? `${num(p.data.cartonFactor)} ${unitOf(p)}`
                          : "غير مضبوط"}
                      </DetailField>
                      <DetailField label="الحد الأعلى الافتراضي">
                        <Quantity value={p.data.maxStock} unit={unitOf(p)} />
                      </DetailField>
                      <DetailField label="حد التنبيه الافتراضي">
                        <Quantity value={p.data.alertAt} unit={unitOf(p)} />
                      </DetailField>
                    </div>
                    {p.data.notes && <p className="muted">{p.data.notes}</p>}
                    <p className="muted small">
                      {num(
                        balances.filter(r => r.data.productId === p.id).length
                      )}{" "}
                      رصيد مسجد مرتبط · تعديل الإعداد لا يمحو الحركات السابقة.
                    </p>
                    <div className="form-actions">
                      <button
                        className="btn btn-ghost"
                        onClick={() => openDetails(p)}
                      >
                        التفاصيل والتدقيق
                      </button>
                      <button
                        className="btn btn-secondary"
                        disabled={locked}
                        onClick={() => openProduct(p)}
                      >
                        <Settings2 size={16} /> تعديل المنتج
                      </button>
                      <button
                        className="btn btn-danger"
                        disabled={locked}
                        onClick={() => {
                          setFormError("");
                          setDialog({ type: "archive", id: p.id });
                        }}
                      >
                        <Trash2 size={16} /> أرشفة
                      </button>
                    </div>
                  </Panel>
                ))}
              </div>
            ) : (
              <EmptyState
                title={
                  products.length
                    ? "لا توجد منتجات مطابقة"
                    : "ابدأ بتعريف المنتجات"
                }
                description="أضف المنتج ووحدته وحدوده المعتمدة. التحويلات أدناه إعدادات واردة في المتطلبات وليست بيانات تشغيلية."
                action={
                  <button
                    className="btn btn-primary"
                    disabled={locked}
                    onClick={() => openProduct()}
                  >
                    <Plus size={16} /> إضافة منتج
                  </button>
                }
              />
            )}
            {PRODUCT_DEFAULTS.some(
              d =>
                !ops.records.some(
                  p => p.kind === "product" && p.name === d.name
                )
            ) && (
              <Panel
                title="التحويلات المعتمدة"
                subtitle="اختر تعريفًا لإضافته؛ أدخل حدود المخزون بنفسك قبل الحفظ."
              >
                <div className="row-actions">
                  {PRODUCT_DEFAULTS.map(
                    (d, i) =>
                      !ops.records.some(
                        p => p.kind === "product" && p.name === d.name
                      ) && (
                        <button
                          key={d.name}
                          className="btn btn-secondary"
                          disabled={locked}
                          onClick={() => openProduct(undefined, i)}
                        >
                          <Plus size={16} /> {d.name} · {d.cartonFactor}{" "}
                          {d.unit} / كرتون
                        </button>
                      )
                  )}
                </div>
              </Panel>
            )}
          </>
        )}
        {tab === "supplies" && (
          <DataTable
            rows={filteredSupplies}
            onRow={openDetails}
            emptyTitle={
              supplies.length
                ? "لا توجد توريدات تطابق البحث والفترة"
                : "لا توجد توريدات بعد"
            }
            emptyDescription="احفظ التوريد كمسودة وأرفق المستندات، ثم اعتمده لتحديث مخزون المسجد."
            columns={[
              {
                key: "name",
                label: "التوريد",
                render: r => (
                  <button
                    className="btn btn-ghost"
                    onClick={e => {
                      e.stopPropagation();
                      openDetails(r);
                    }}
                  >
                    {r.name}
                    <span className="small muted">
                      {r.data.code || r.id.slice(0, 8)}
                    </span>
                  </button>
                ),
              },
              {
                key: "mosque",
                label: "المسجد / المؤسسة",
                render: r => (
                  <div>
                    {nameOf(r.mosqueId)}
                    <div className="small muted">
                      {nameOf(institutionOf(r))}
                    </div>
                  </div>
                ),
              },
              {
                key: "date",
                label: "تاريخ التوريد",
                render: r => formatDate(r.date),
              },
              {
                key: "supplier",
                label: "المورد",
                render: r => r.data.supplier || "—",
              },
              {
                key: "lines",
                label: "المنتجات",
                render: r => (
                  <div>
                    {(Array.isArray(r.data.lines) ? r.data.lines : []).map(
                      (l: any, i: number) => (
                        <div key={i}>
                          {nameOf(l.productId)} · {num(l.quantity)}{" "}
                          {l.unit || unitOf(byId.get(l.productId))}
                        </div>
                      )
                    )}
                  </div>
                ),
              },
              {
                key: "status",
                label: "الحالة",
                render: r => <StatusBadge status={r.status} />,
              },
              {
                key: "actions",
                label: "الإجراء",
                render: r =>
                  r.status === "مسودة" && !isSupplyApproved(r) ? (
                    <button
                      className="btn btn-primary"
                      disabled={locked}
                      onClick={e => {
                        e.stopPropagation();
                        setApprovalNote("");
                        setFormError("");
                        setDialog({ type: "approve", id: r.id });
                      }}
                    >
                      <ShieldCheck size={16} /> اعتماد
                    </button>
                  ) : (
                    <span className="muted small">
                      {isSupplyApproved(r) ? "مضاف للمخزون" : "افتح السجل"}
                    </span>
                  ),
              },
            ]}
          />
        )}
        {tab === "movements" && (
          <DataTable
            rows={filteredMovements}
            onRow={openDetails}
            emptyTitle="لا توجد حركات تطابق التصفية"
            emptyDescription="تُسجل الحركات عند اعتماد التوريدات أو الصرف أو تعديل الرصيد؛ لا يوجد تاريخ افتراضي."
            columns={[
              {
                key: "type",
                label: "الحركة",
                render: r => (
                  <div>
                    <StatusBadge
                      status={
                        moveLabels[moveType(r) as MoveType] ||
                        r.status ||
                        r.name
                      }
                    />
                    <div className="small muted">
                      {r.data.code || r.id.slice(0, 8)}
                    </div>
                  </div>
                ),
              },
              {
                key: "mosque",
                label: "المسجد / المؤسسة",
                render: r => (
                  <div>
                    {nameOf(r.mosqueId)}
                    <div className="small muted">
                      {nameOf(institutionOf(r))}
                    </div>
                  </div>
                ),
              },
              {
                key: "product",
                label: "المنتج",
                render: r => nameOf(r.data.productId),
              },
              {
                key: "quantity",
                label: "الكمية / الهدف",
                render: r => (
                  <Quantity
                    value={r.data.quantity}
                    unit={r.data.unit || unitOf(productOf(r))}
                  />
                ),
              },
              {
                key: "before",
                label: "قبل",
                render: r => movementNumber(r, "before"),
              },
              {
                key: "after",
                label: "بعد",
                render: r => movementNumber(r, "after"),
              },
              {
                key: "date",
                label: "تاريخ الحركة",
                render: r => formatDate(r.date),
              },
              {
                key: "actor",
                label: "المنفذ / وقت التسجيل",
                render: r => (
                  <div>
                    {movementActor(r)}
                    <div className="small muted">
                      {formatDate(r.createdAt)} ·{" "}
                      {new Date(r.createdAt).toLocaleTimeString("ar-SA", {
                        timeZone: "Asia/Riyadh",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </div>
                  </div>
                ),
              },
            ]}
          />
        )}
      </Panel>
      <Modal
        open={dialog?.type === "product"}
        onClose={closeDialog}
        title={selected ? "تعديل تعريف المنتج" : "إضافة منتج"}
        wide
      >
        <form onSubmit={saveProduct}>
          <fieldset
            disabled={locked}
            style={{ border: 0, padding: 0, margin: 0 }}
          >
            <div className="form-grid">
              <Field label="اسم المنتج" required>
                <input
                  value={productForm.name}
                  onChange={e =>
                    setProductForm(p => ({ ...p, name: e.target.value }))
                  }
                  required
                  maxLength={200}
                />
              </Field>
              <Field label="الوحدة المعتمدة" required>
                <input
                  value={productForm.unit}
                  onChange={e =>
                    setProductForm(p => ({ ...p, unit: e.target.value }))
                  }
                  required
                  maxLength={40}
                />
              </Field>
              <Field
                label="الحد الأعلى الافتراضي"
                required
                hint="يُستخدم للرصيد الجديد؛ لكل مسجد إمكانية ضبط حدوده."
              >
                <input
                  type="number"
                  min="0.000001"
                  step="any"
                  value={productForm.maxStock}
                  onChange={e =>
                    setProductForm(p => ({ ...p, maxStock: e.target.value }))
                  }
                  required
                />
              </Field>
              <Field label="حد التنبيه الافتراضي" required>
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={productForm.alertAt}
                  onChange={e =>
                    setProductForm(p => ({ ...p, alertAt: e.target.value }))
                  }
                  required
                />
              </Field>
              <Field
                label="عدد الوحدات في الكرتون"
                hint="اتركه فارغًا إذا لم يُعتمد تحويل للكرتون."
              >
                <input
                  type="number"
                  min="0.000001"
                  step="any"
                  value={productForm.cartonFactor}
                  onChange={e =>
                    setProductForm(p => ({
                      ...p,
                      cartonFactor: e.target.value,
                    }))
                  }
                />
              </Field>
              <Field label="ملاحظات التعريف">
                <textarea
                  value={productForm.notes}
                  onChange={e =>
                    setProductForm(p => ({ ...p, notes: e.target.value }))
                  }
                  rows={3}
                />
              </Field>
            </div>
            {selected && (
              <>
                <InfoNotice>
                  عند تغيير الوحدة يُحوَّل الرصيد الحالي وحدوده بالمعامل الذي
                  تدخله، وتُسجَّل حركات تحويل جديدة. تبقى الحركات التاريخية
                  بوحداتها الأصلية دون إعادة كتابتها.
                </InfoNotice>
                {unitOf(selected) !== productForm.unit.trim() && (
                  <div className="form-grid">
                    <Field
                      label="معامل تحويل الرصيد"
                      required
                      hint={`عدد وحدات «${productForm.unit.trim() || "الوحدة الجديدة"}» لكل وحدة واحدة من «${unitOf(selected)}». مثال: من كرتون إلى علبة = عدد العلب في الكرتون.`}
                    >
                      <input
                        type="number"
                        min="0.000001"
                        step="any"
                        required
                        value={productForm.unitConversionFactor}
                        onChange={e =>
                          setProductForm(p => ({
                            ...p,
                            unitConversionFactor: e.target.value,
                          }))
                        }
                      />
                    </Field>
                    <Field
                      label="سبب تعديل الوحدة"
                      required
                      hint="ملاحظة واضحة تحفظ مع التعديل (10 أحرف على الأقل)."
                    >
                      <textarea
                        minLength={10}
                        required
                        value={productForm.unitChangeNote}
                        onChange={e =>
                          setProductForm(p => ({
                            ...p,
                            unitChangeNote: e.target.value,
                          }))
                        }
                        rows={3}
                      />
                    </Field>
                  </div>
                )}
              </>
            )}
            {formError && (
              <p role="alert" className="error-text">
                {formError}
              </p>
            )}
            <div className="form-actions">
              <button
                type="button"
                className="btn btn-secondary"
                onClick={closeDialog}
              >
                إلغاء
              </button>
              <button type="submit" className="btn btn-primary">
                {pending ? "جاري الحفظ..." : "حفظ المنتج"}
              </button>
            </div>
          </fieldset>
        </form>
      </Modal>
      <Modal
        open={dialog?.type === "limits"}
        onClose={closeDialog}
        title="ضبط حدود مخزون المسجد"
      >
        <form onSubmit={saveLimits}>
          <fieldset
            disabled={locked}
            style={{ border: 0, padding: 0, margin: 0 }}
          >
            <p>
              {selected &&
                `${nameOf(selected.mosqueId)} · ${nameOf(selected.data.productId)}`}
            </p>
            <InfoNotice>
              هذا الإجراء يغير الحدود فقط. لا يغير الكمية الحالية أو سجل
              الحركات.
            </InfoNotice>
            <div className="form-grid">
              <Field label="الحد الأعلى" required>
                <input
                  type="number"
                  min="0.000001"
                  step="any"
                  required
                  value={limits.maxStock}
                  onChange={e =>
                    setLimits(l => ({ ...l, maxStock: e.target.value }))
                  }
                />
              </Field>
              <Field label="حد التنبيه" required>
                <input
                  type="number"
                  min="0"
                  step="any"
                  required
                  value={limits.alertAt}
                  onChange={e =>
                    setLimits(l => ({ ...l, alertAt: e.target.value }))
                  }
                />
              </Field>
            </div>
            {formError && (
              <p role="alert" className="error-text">
                {formError}
              </p>
            )}
            <div className="form-actions">
              <button
                type="button"
                className="btn btn-secondary"
                onClick={closeDialog}
              >
                إلغاء
              </button>
              <button type="submit" className="btn btn-primary">
                {pending ? "جاري الحفظ..." : "حفظ الحدود"}
              </button>
            </div>
          </fieldset>
        </form>
      </Modal>
      <Modal
        open={dialog?.type === "movement"}
        onClose={closeDialog}
        title="تسجيل حركة مخزون"
        wide
      >
        <form onSubmit={saveMovement}>
          <fieldset
            disabled={locked}
            style={{ border: 0, padding: 0, margin: 0 }}
          >
            <div className="form-grid">
              <Field label="نوع الحركة" required>
                <select
                  value={move.type}
                  onChange={e =>
                    setMove(m => ({
                      ...m,
                      type: e.target.value as MoveType,
                      quantity: "",
                    }))
                  }
                >
                  {(Object.keys(moveLabels) as MoveType[]).map(t => (
                    <option key={t} value={t}>
                      {moveLabels[t]}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="المسجد" required>
                <select
                  required
                  value={move.mosqueId}
                  onChange={e =>
                    setMove(m => ({ ...m, mosqueId: e.target.value }))
                  }
                >
                  <option value="">اختر المسجد</option>
                  {mosques.map(m => (
                    <option key={m.id} value={m.id}>
                      {m.name} · {nameOf(m.institutionId)}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="المنتج" required>
                {productSelect(
                  move.productId,
                  id =>
                    setMove(m => ({
                      ...m,
                      productId: id,
                      unit: unitOf(byId.get(id)),
                      quantity: "",
                    })),
                  true
                )}
              </Field>
              <Field label="وحدة الإدخال" required>
                {unitSelect(selectedProduct, move.unit, unit =>
                  setMove(m => ({ ...m, unit }))
                )}
              </Field>
              <Field
                label={
                  move.type === "adjust"
                    ? "الرصيد المستهدف بعد التعديل"
                    : "الكمية"
                }
                required
                hint={
                  move.type === "adjust"
                    ? "هذا هو الرصيد النهائي، وليس كمية تضاف أو تخصم."
                    : undefined
                }
              >
                <input
                  required
                  type="number"
                  min={move.type === "adjust" ? "0" : "0.000001"}
                  step="any"
                  value={move.quantity}
                  onChange={e =>
                    setMove(m => ({ ...m, quantity: e.target.value }))
                  }
                />
              </Field>
              <Field label="تاريخ الحركة" required>
                <input
                  type="date"
                  required
                  value={move.date}
                  onChange={e => setMove(m => ({ ...m, date: e.target.value }))}
                />
              </Field>
              {move.type === "supply" && (
                <Field label="المورد">
                  <input
                    value={move.supplier}
                    onChange={e =>
                      setMove(m => ({ ...m, supplier: e.target.value }))
                    }
                  />
                </Field>
              )}
              <Field
                label={
                  move.type === "adjust" ? "سبب تعديل الرصيد" : "ملاحظات الحركة"
                }
                required={move.type === "adjust"}
              >
                <textarea
                  value={move.notes}
                  required={move.type === "adjust"}
                  minLength={move.type === "adjust" ? 10 : undefined}
                  onChange={e =>
                    setMove(m => ({ ...m, notes: e.target.value }))
                  }
                  rows={3}
                />
              </Field>
            </div>
            {selectedProduct && move.mosqueId && (
              <Panel
                title="معاينة الحركة"
                subtitle="يتحقق الخادم من الرصيد مجددًا عند الحفظ."
              >
                <div className="detail-grid">
                  <DetailField label="الرصيد قبل">
                    <Quantity
                      value={beforeQuantity}
                      unit={unitOf(selectedProduct)}
                    />
                  </DetailField>
                  <DetailField
                    label={
                      move.type === "adjust"
                        ? "الهدف بالوحدة المعتمدة"
                        : "الكمية بالوحدة المعتمدة"
                    }
                  >
                    <Quantity
                      value={convertedQuantity}
                      unit={unitOf(selectedProduct)}
                    />
                  </DetailField>
                  <DetailField label="الرصيد بعد">
                    <Quantity
                      value={afterQuantity}
                      unit={unitOf(selectedProduct)}
                    />
                  </DetailField>
                </div>
                {move.unit === "كرتون" && (
                  <p className="text-green">
                    {num(move.quantity)} كرتون × {num(conversion)} ={" "}
                    {num(convertedQuantity)} {unitOf(selectedProduct)}
                  </p>
                )}
                {move.type === "issue" && afterQuantity < 0 && (
                  <p className="error-text">
                    الرصيد غير كافٍ. لا يمكن تنفيذ هذه الحركة.
                  </p>
                )}
                {move.type === "adjust" && (
                  <InfoNotice>
                    سيسجل الفرق بين الرصيد الحالي والهدف كحركة تعديل دائمة مع
                    السبب. لا تُحذف الحركات السابقة.
                  </InfoNotice>
                )}
              </Panel>
            )}
            {formError && (
              <p role="alert" className="error-text">
                {formError}
              </p>
            )}
            <div className="form-actions">
              <button
                type="button"
                className="btn btn-secondary"
                onClick={closeDialog}
              >
                إلغاء
              </button>
              <button
                type="submit"
                className="btn btn-primary"
                disabled={move.type === "issue" && afterQuantity < 0}
              >
                {pending ? "جاري تسجيل الحركة..." : "حفظ الحركة وتحديث الرصيد"}
              </button>
            </div>
          </fieldset>
        </form>
      </Modal>
      <Modal
        open={dialog?.type === "supply"}
        onClose={closeDialog}
        title={selected ? "تعديل مسودة التوريد" : "توريد متعدد المنتجات"}
        wide
      >
        <form onSubmit={saveSupply}>
          <fieldset
            disabled={locked}
            style={{ border: 0, padding: 0, margin: 0 }}
          >
            <InfoNotice>
              حفظ المسودة لا يضيف كميات للمخزون. بعد الحفظ، افتح التفاصيل لرفع
              المرفقات ثم اعتمد التوريد.
            </InfoNotice>
            <div className="form-grid">
              <Field label="المؤسسة" required>
                <select
                  required
                  value={supply.institutionId}
                  onChange={e =>
                    setSupply(s => ({
                      ...s,
                      institutionId: e.target.value,
                      mosqueId: "",
                    }))
                  }
                >
                  <option value="">اختر المؤسسة</option>
                  {institutions.map(i => (
                    <option key={i.id} value={i.id}>
                      {i.name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="المسجد" required>
                <select
                  required
                  disabled={!supply.institutionId}
                  value={supply.mosqueId}
                  onChange={e =>
                    setSupply(s => ({ ...s, mosqueId: e.target.value }))
                  }
                >
                  <option value="">اختر المسجد</option>
                  {mosques
                    .filter(m => m.institutionId === supply.institutionId)
                    .map(m => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                </select>
              </Field>
              <Field label="تاريخ التوريد" required>
                <input
                  type="date"
                  required
                  value={supply.date}
                  onChange={e =>
                    setSupply(s => ({ ...s, date: e.target.value }))
                  }
                />
              </Field>
              <Field label="المورد" required>
                <input
                  required
                  value={supply.supplier}
                  onChange={e =>
                    setSupply(s => ({ ...s, supplier: e.target.value }))
                  }
                />
              </Field>
            </div>
            <h4 className="section-label">بنود التوريد</h4>
            {supply.lines.map((l, index) => {
              const p = products.find(p => p.id === l.productId);
              const factor =
                l.unit === "كرتون" ? finite(p?.data.cartonFactor) : 1;
              return (
                <Panel
                  key={l.key}
                  title={`البند ${index + 1}`}
                  action={
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label={`حذف البند ${index + 1}`}
                      disabled={supply.lines.length === 1}
                      onClick={() =>
                        setSupply(s => ({
                          ...s,
                          lines: s.lines.filter(x => x.key !== l.key),
                        }))
                      }
                    >
                      <Trash2 size={17} />
                    </button>
                  }
                >
                  <div className="form-grid">
                    <Field label="المنتج" required>
                      {productSelect(
                        l.productId,
                        id =>
                          updateSupplyLine(l.key, {
                            productId: id,
                            unit: unitOf(byId.get(id)),
                            original: {},
                            rate: "",
                            rateEdited: false,
                          }),
                        true
                      )}
                    </Field>
                    <Field label="الكمية" required>
                      <input
                        required
                        type="number"
                        min="0.000001"
                        step="any"
                        value={l.quantity}
                        onChange={e =>
                          updateSupplyLine(l.key, { quantity: e.target.value })
                        }
                      />
                    </Field>
                    <Field label="الوحدة" required>
                      {unitSelect(p, l.unit, unit =>
                        updateSupplyLine(l.key, {
                          unit,
                          ...(unit !== l.unit
                            ? { rate: "", rateEdited: true }
                            : {}),
                        })
                      )}
                    </Field>
                    <Field
                      label="سعر الوحدة (ر.س)"
                      hint="اختياري بحسب الوحدة المختارة؛ تركه فارغًا لا يعني تكلفة صفرية مؤكدة."
                    >
                      <input
                        type="number"
                        min="0"
                        step="any"
                        value={l.rate ?? ""}
                        onChange={e =>
                          updateSupplyLine(l.key, {
                            rate: e.target.value,
                            rateEdited: true,
                          })
                        }
                      />
                    </Field>
                  </div>
                  {p && (
                    <p className="text-green small">
                      سيضاف {num(finite(l.quantity) * factor)} {unitOf(p)} إلى
                      مخزون المسجد
                      {l.unit === "كرتون"
                        ? ` (${num(l.quantity)} كرتون × ${num(factor)})`
                        : ""}{" "}
                      عند الاعتماد.
                    </p>
                  )}
                </Panel>
              );
            })}
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() =>
                setSupply(s => ({
                  ...s,
                  lines: [
                    ...s.lines,
                    {
                      key: nextLine.current++,
                      productId: "",
                      quantity: "",
                      unit: "",
                    },
                  ],
                }))
              }
            >
              <Plus size={16} /> إضافة منتج آخر
            </button>
            <Field label="ملاحظات التوريد">
              <textarea
                rows={3}
                value={supply.notes}
                onChange={e =>
                  setSupply(s => ({ ...s, notes: e.target.value }))
                }
              />
            </Field>
            {formError && (
              <p role="alert" className="error-text">
                {formError}
              </p>
            )}
            <div className="form-actions">
              <button
                type="button"
                className="btn btn-secondary"
                onClick={closeDialog}
              >
                إلغاء
              </button>
              <button type="submit" className="btn btn-primary">
                {pending ? "جاري الحفظ..." : "حفظ مسودة التوريد"}
              </button>
            </div>
          </fieldset>
        </form>
      </Modal>
      <Modal
        open={dialog?.type === "approve"}
        onClose={closeDialog}
        title="اعتماد التوريد"
      >
        {selected && (
          <form
            onSubmit={e => {
              e.preventDefault();
              void perform(async () => {
                if (isSupplyApproved(selected) || selected.status !== "مسودة")
                  throw new Error("تم اعتماد هذا التوريد أو لم يعد مسودة.");
                if (approvalNote.trim().length < 3)
                  throw new Error("أدخل ملاحظة الاعتماد.");
                await ops.transition({
                  id: selected.id,
                  status: "معتمد",
                  note: approvalNote.trim(),
                });
              });
            }}
          >
            <fieldset
              disabled={locked || isSupplyApproved(selected)}
              style={{ border: 0, padding: 0, margin: 0 }}
            >
              <p>
                <b>{selected.name}</b> · {nameOf(selected.mosqueId)}
              </p>
              <InfoNotice tone="green">
                يحدث الاعتماد جميع أرصدة البنود ويسجل الحركات في عملية واحدة. لا
                يمكن إعادة اعتماد التوريد لإضافة الكميات مرة أخرى.
              </InfoNotice>
              <div className="table-wrap">
                <table className="ops-table">
                  <thead>
                    <tr>
                      <th>المنتج</th>
                      <th>الكمية المسجلة</th>
                      <th>بالوحدة المعتمدة</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(Array.isArray(selected.data.lines)
                      ? selected.data.lines
                      : []
                    ).map((l: any, i: number) => {
                      const p = byId.get(l.productId);
                      return (
                        <tr key={i}>
                          <td>{nameOf(l.productId)}</td>
                          <td>
                            {num(l.quantity)} {l.unit}
                          </td>
                          <td>
                            {num(
                              finite(l.quantity) *
                                (l.unit === "كرتون"
                                  ? finite(p?.data.cartonFactor)
                                  : 1)
                            )}{" "}
                            {unitOf(p)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <Field label="ملاحظة الاعتماد" required>
                <textarea
                  required
                  minLength={3}
                  rows={3}
                  value={approvalNote}
                  onChange={e => setApprovalNote(e.target.value)}
                  placeholder="وثّق مراجعة الكميات والمستندات..."
                />
              </Field>
              {formError && (
                <p role="alert" className="error-text">
                  {formError}
                </p>
              )}
              <div className="form-actions">
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={closeDialog}
                >
                  إلغاء
                </button>
                <button type="submit" className="btn btn-primary">
                  <CheckCircle2 size={17} />
                  {pending ? "جاري الاعتماد..." : "اعتماد وإضافة للمخزون"}
                </button>
              </div>
            </fieldset>
          </form>
        )}
      </Modal>
      <Modal
        open={dialog?.type === "archive"}
        onClose={closeDialog}
        title="أرشفة المنتج"
      >
        {selected && (
          <>
            <InfoNotice>
              سيُستبعد «{selected.name}» من الاختيارات التشغيلية، مع الاحتفاظ
              بالأرصدة والحركات والتاريخ. يرفض الخادم الأرشفة إن كانت هناك
              ارتباطات أو أرصدة تمنعها.
            </InfoNotice>
            {formError && (
              <p role="alert" className="error-text">
                {formError}
              </p>
            )}
            <div className="form-actions">
              <button
                className="btn btn-secondary"
                disabled={locked}
                onClick={closeDialog}
              >
                إلغاء
              </button>
              <button
                className="btn btn-danger"
                disabled={locked}
                onClick={() => void perform(() => ops.remove(selected.id))}
              >
                <Trash2 size={16} />
                {pending ? "جاري الأرشفة..." : "تأكيد الأرشفة"}
              </button>
            </div>
          </>
        )}
      </Modal>
      <Modal
        open={dialog?.type === "details"}
        onClose={closeDialog}
        title={selected?.name || "تفاصيل السجل"}
        wide
      >
        {selected && (
          <>
            <div className="row-actions">
              <StatusBadge status={selected.status || "مسجل"} />
              <span className="muted small" dir="ltr">
                {selected.data.code || selected.id}
              </span>
            </div>
            <div className="detail-grid">
              <DetailField label="المؤسسة">
                {nameOf(institutionOf(selected))}
              </DetailField>
              <DetailField label="المسجد">
                {nameOf(selected.mosqueId)}
              </DetailField>
              <DetailField label="تاريخ السجل">
                {formatDate(selected.date || selected.createdAt)}
              </DetailField>
              <DetailField label="آخر تحديث">
                {formatDate(selected.updatedAt)}
              </DetailField>
            </div>
            {selected.kind === "product" && (
              <>
                <div className="detail-grid">
                  <DetailField label="الوحدة">{unitOf(selected)}</DetailField>
                  <DetailField label="وحدات الكرتون">
                    {finite(selected.data.cartonFactor) > 0
                      ? num(selected.data.cartonFactor)
                      : "غير مضبوط"}
                  </DetailField>
                  <DetailField label="الحد الأعلى">
                    {num(selected.data.maxStock)}
                  </DetailField>
                  <DetailField label="حد التنبيه">
                    {num(selected.data.alertAt)}
                  </DetailField>
                </div>
                {selected.data.unitChangeNote && (
                  <InfoNotice>
                    سبب تعديل الوحدة: {selected.data.unitChangeNote}
                  </InfoNotice>
                )}
                <button
                  className="btn btn-secondary"
                  disabled={locked}
                  onClick={() => openProduct(selected)}
                >
                  <Settings2 size={16} /> تعديل التعريف
                </button>
              </>
            )}
            {selected.kind === "balance" && (
              <>
                <div className="detail-grid">
                  <DetailField label="المنتج">
                    {nameOf(selected.data.productId)}
                  </DetailField>
                  <DetailField label="الرصيد">
                    <Quantity
                      value={selected.data.quantity}
                      unit={selected.data.unit || unitOf(productOf(selected))}
                    />
                  </DetailField>
                  <DetailField label="الحد الأعلى">
                    {num(maxOf(selected))}
                  </DetailField>
                  <DetailField label="حد التنبيه">
                    {num(alertOf(selected))}
                  </DetailField>
                </div>
                <div className="row-actions">
                  <button
                    className="btn btn-secondary"
                    disabled={locked}
                    onClick={() => openLimits(selected)}
                  >
                    ضبط الحدود
                  </button>
                  <button
                    className="btn btn-ghost"
                    onClick={() => {
                      setMosqueId(selected.mosqueId || "");
                      setInstitutionId(institutionOf(selected));
                      setProductId(selected.data.productId || "");
                      setTab("movements");
                      setSearch("");
                      setMovementFilter("");
                      setFrom("");
                      setTo("");
                      closeDialog();
                    }}
                  >
                    <History size={16} /> جميع حركات هذا الرصيد
                  </button>
                </div>
              </>
            )}
            {selected.kind === "supply" && (
              <>
                <div className="detail-grid">
                  <DetailField label="المورد">
                    {selected.data.supplier || "—"}
                  </DetailField>
                  <DetailField label="الاعتماد">
                    {isSupplyApproved(selected)
                      ? "معتمد — تمت إضافة الكميات"
                      : "مسودة — لم تضف الكميات"}
                  </DetailField>
                </div>
                <DataTable
                  rows={
                    Array.isArray(selected.data.lines)
                      ? selected.data.lines
                      : []
                  }
                  columns={[
                    {
                      key: "product",
                      label: "المنتج",
                      render: (l: any) => nameOf(l.productId),
                    },
                    {
                      key: "quantity",
                      label: "الكمية",
                      render: (l: any) => num(l.quantity),
                    },
                    { key: "unit", label: "الوحدة" },
                  ]}
                  emptyTitle="لا توجد بنود محفوظة"
                />
                <div className="form-actions">
                  {selected.status === "مسودة" &&
                    !isSupplyApproved(selected) && (
                      <>
                        <button
                          className="btn btn-secondary"
                          disabled={locked}
                          onClick={() => openSupply(selected)}
                        >
                          تعديل المسودة
                        </button>
                        <button
                          className="btn btn-primary"
                          disabled={locked}
                          onClick={() => {
                            setApprovalNote("");
                            setFormError("");
                            setDialog({ type: "approve", id: selected.id });
                          }}
                        >
                          <ShieldCheck size={17} /> اعتماد التوريد
                        </button>
                      </>
                    )}
                </div>
              </>
            )}
            {selected.kind === "movement" && (
              <>
                <InfoNotice>
                  هذه حركة تاريخية للقراءة فقط. أي تصحيح يجب أن يُسجل كحركة
                  جديدة مع سبب واضح.
                </InfoNotice>
                <div className="detail-grid">
                  <DetailField label="نوع الحركة">
                    {moveLabels[moveType(selected) as MoveType] ||
                      selected.status}
                  </DetailField>
                  <DetailField label="المنتج">
                    {nameOf(selected.data.productId)}
                  </DetailField>
                  <DetailField label="الكمية المسجلة">
                    <Quantity
                      value={selected.data.quantity}
                      unit={selected.data.unit || unitOf(productOf(selected))}
                    />
                  </DetailField>
                  <DetailField label="الرصيد قبل">
                    {movementNumber(selected, "before")}
                  </DetailField>
                  <DetailField label="الرصيد بعد">
                    {movementNumber(selected, "after")}
                  </DetailField>
                  <DetailField label="المنفذ">
                    {movementActor(selected)}
                  </DetailField>
                  <DetailField label="وقت التسجيل">
                    {new Date(selected.createdAt).toLocaleString("ar-SA", {
                      timeZone: "Asia/Riyadh",
                    })}
                  </DetailField>
                  <DetailField label="المورد">
                    {selected.data.supplier || "—"}
                  </DetailField>
                  {selected.data.inputQuantity != null && (
                    <DetailField
                      label={
                        moveType(selected) === "adjust"
                          ? "الرصيد المستهدف المدخل"
                          : "الإدخال الأصلي"
                      }
                    >
                      <Quantity
                        value={selected.data.inputQuantity}
                        unit={
                          selected.data.inputUnit ||
                          selected.data.unit ||
                          "وحدة"
                        }
                      />
                    </DetailField>
                  )}
                  {selected.data.inputUnit === "كرتون" &&
                    selected.data.cartonFactor != null && (
                      <DetailField label="معامل الكرتون وقت الحركة">
                        {num(selected.data.cartonFactor)}{" "}
                        {selected.data.unit || "وحدة"} / كرتون
                      </DetailField>
                    )}
                </div>
                {(selected.data.supplyId || selected.data.sourceId) && (
                  <button
                    className="btn btn-ghost"
                    onClick={() => {
                      const source = byId.get(
                        selected.data.supplyId || selected.data.sourceId
                      );
                      if (source?.kind === "supply") openDetails(source);
                    }}
                  >
                    التوريد المرتبط:{" "}
                    {nameOf(selected.data.supplyId || selected.data.sourceId)}
                  </button>
                )}
              </>
            )}
            {selected.data.notes && (
              <Panel title="ملاحظات">
                <p style={{ whiteSpace: "pre-wrap" }}>{selected.data.notes}</p>
              </Panel>
            )}
            {selected.kind !== "movement" && (
              <>
                <h4 className="section-label">المرفقات المحفوظة</h4>
                <AttachmentBox recordId={selected.id} />
              </>
            )}
            <RecordHistory record={selected} />
          </>
        )}
      </Modal>
    </div>
  );
}
