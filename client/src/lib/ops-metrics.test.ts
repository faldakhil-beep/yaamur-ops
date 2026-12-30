import {describe,it,expect} from 'vitest';
import {isDone,type OpsRecord} from '../../../shared/ops';
import {deriveMetrics,deriveAlerts} from './ops-metrics';
const record=(kind:OpsRecord['kind'],status:string,data:Record<string,any>={}):OpsRecord=>({id:'memory-fixture',kind,name:'سجل اختبار في الذاكرة فقط',status,priority:'عادي',institutionId:null,mosqueId:null,assigneeId:null,date:null,dueDate:null,completedAt:null,data,createdBy:0,createdAt:'2026-01-01T00:00:00.000Z',updatedAt:'2026-01-01T00:00:00.000Z',archivedAt:null});
describe('Real-data indicator rules',()=>{
 it('does not count approved maintenance as completed',()=>{expect(isDone(record('maintenance','معتمد'))).toBe(false);expect(isDone(record('maintenance','مكتمل'))).toBe(true);expect(isDone(record('maintenance','تمت المراجعة'))).toBe(true);expect(isDone(record('supply','معتمد'))).toBe(true)});
 it('returns honest zeros when operational data is empty',()=>{const result=deriveMetrics([]);expect(result.rate).toBe(0);expect(result.done).toBe(0);expect(result.tasks).toEqual([]);expect(deriveAlerts([])).toEqual([])});
 it('preserves completion KPI and omits logically removed active records',()=>{const done=record('task','مكتمل');const pending={...record('task','مطلوب'),id:'pending'};const archived={...record('task','مكتمل'),id:'archived',archivedAt:'2026-01-02T00:00:00Z'};expect(deriveMetrics([done,pending,archived]).rate).toBe(50)});
 it('warns at the exact configured stock alert threshold',()=>{const balance=record('balance','نشط',{quantity:5,alertAt:5});expect(deriveAlerts([balance])).toHaveLength(1);expect(deriveAlerts([{...balance,data:{quantity:6,alertAt:5}}])).toHaveLength(0)});
});

const visitWithReport = (status: string): OpsRecord => ({
  ...record("visit", "منفذة", { report: { status, submittedBy: "المراقب", checks: {} } }),
  id: "v1",
  mosqueId: "m1",
  assigneeId: "mon",
});
const mosque: OpsRecord = { ...record("mosque", "نشط"), id: "m1", name: "جامع النور" };
describe("decisions box", () => {
  it("puts a submitted visit report first, for the admin only", () => {
    const records = [mosque, visitWithReport("بانتظار الاعتماد النهائي")];
    const [first] = deriveAlerts(records, true);
    expect(first).toMatchObject({
      id: "v1:report",
      href: "/visit-report/v1",
      action: "مراجعة واعتماد",
      first: true,
    });
    expect(first.description).toContain("جامع النور");
    expect(deriveAlerts(records, false).some(a => a.id === "v1:report")).toBe(false);
    expect(deriveAlerts([mosque, visitWithReport("معتمد")], true).some(a => a.id === "v1:report")).toBe(false);
  });
});
describe("requests past the time allowed for their status", () => {
  const old = { ...record("maintenance", "جديد"), id: "late" };
  it("gives the admin one alert for all of them, and nobody else", () => {
    const alerts = deriveAlerts([old, { ...old, id: "late2" }], true);
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({ id: "overdue-requests", first: true });
    expect(alerts[0].description).toContain("2");
    expect(deriveAlerts([old], false)).toEqual([]);
  });
  it("follows the saved limits", () => {
    const fresh = { ...old, createdAt: new Date(Date.now() - 20 * 86400000).toISOString() };
    expect(deriveAlerts([fresh], true)).toHaveLength(1);
    expect(deriveAlerts([fresh], true, { جديد: 60 })).toEqual([]);
  });
});
describe("contract alerts", () => {
  it("warns the admin before an institution contract ends", () => {
    const inst = (endDate: string): OpsRecord => ({
      ...record("institution", "نشط", { contract: { title: "عقد", endDate, startDate: "2026-01-01" } }),
      id: "inst",
      name: "مؤسسة",
    });
    const soon = new Date(Date.now() + 20 * 86400000).toISOString().slice(0, 10);
    const far = new Date(Date.now() + 200 * 86400000).toISOString().slice(0, 10);
    expect(deriveAlerts([inst(soon)], true).map(a => a.id)).toContain("inst:contract");
    expect(deriveAlerts([inst(soon)], false).map(a => a.id)).not.toContain("inst:contract");
    expect(deriveAlerts([inst(far)], true).map(a => a.id)).not.toContain("inst:contract");
  });
});
describe("wallet alerts", () => {
  const inst: OpsRecord = { ...record("institution", "نشط"), id: "w-inst", name: "مؤسسة" };
  const money = (kind: "funding" | "expense", amount: number, n: number): OpsRecord => ({
    ...record(kind, kind === "expense" ? "مدونة" : "نشط", { amount }),
    id: `${kind}-${n}`,
    institutionId: "w-inst",
  });
  const alertFor = (spent: number) =>
    deriveAlerts([inst, money("funding", 1000, 1), money("expense", spent, 2)], true).find(
      a => a.id === "w-inst:wallet"
    );
  it("warns at 70% of the wallet spent, urgently from 80%", () => {
    expect(alertFor(690)).toBeUndefined();
    expect(alertFor(700)).toMatchObject({ tone: "amber", href: "/finance" });
    expect(alertFor(700)!.description).toContain("70%");
    expect(alertFor(850)).toMatchObject({ tone: "red", first: true });
    expect(
      deriveAlerts([inst, money("funding", 1000, 1), money("expense", 900, 2)], false).some(a => a.id === "w-inst:wallet")
    ).toBe(false);
  });
});