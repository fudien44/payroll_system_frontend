<script setup lang="ts">
import BaseAlert from "@/components/base/BaseAlert.vue";
import BaseModal from "@/components/base/BaseModal.vue";
import BaseTable from "@/components/base/BaseTable.vue";
import GovIdImportDialog from "@/components/payroll/GovIdImportDialog.vue";
import { ensurePhotosLoaded, getPhoto } from "@/composable/useEmployeePhotos";
import axios from "@axios";
import * as XLSX from "xlsx";

/* ─────────────────────────────────────────
   TYPES
───────────────────────────────────────── */
interface Deductions {
  wage: number;
  premium_percent: number;
  premium: number;
  philhealth: number;
  pag_ibig: number;
  sss: number;
  ewt_rate: number;
  updated_at?: string;
}

interface Employee {
  emp_id: number;
  name: string;
  position: string;
  salary_grade: number;
  philhealth_mode: "fixed" | "percentage";
  philhealth_min: number;
  has_deductions: boolean;
  hrmis_wage: number | null;
  has_hrmis_wage: boolean;
  deductions: Deductions | null;
  wage_history_count?: number;
  next_rate?: { effective_date: string; wage: number } | null;
  gov_ids?: Record<GovIdKey, string | null>; // masked "•••• 1234"
}

type GovIdKey = "sss" | "pagibig" | "philhealth" | "tin";

interface PayrollRun {
  id: number;
  period_month: number; // PayrollRun uses period_month / period_year
  period_year: number;
  status: "draft" | "finalized";
  payroll_no?: string;
  division_name?: string;
  section_name?: string;
}

type AlertType = "success" | "error" | "warning" | "info";

/* ─────────────────────────────────────────
   CONSTANTS
───────────────────────────────────────── */
const PAGIBIG_MIN = 400;
const SSS_MIN = 750;
const SG_CUTOFF = 16;

const PREMIUM_OPTIONS = [
  { title: "5%", value: 0.05 },
  { title: "10%", value: 0.1 },
  { title: "15%", value: 0.15 },
  { title: "20%", value: 0.2 },
];

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

const TABLE_HEADERS = [
  { title: "Employee", key: "name", sortable: true },
  {
    title: "SG",
    key: "salary_grade",
    sortable: true,
    align: "center" as const,
  },
  { title: "Wage", key: "wageDisp", sortable: false, align: "end" as const },
  {
    title: "Premium",
    key: "premiumDisp",
    sortable: false,
    align: "end" as const,
  },
  {
    title: "PhilHealth",
    key: "philhealthDisp",
    sortable: false,
    align: "end" as const,
  },
  {
    title: "Pag-IBIG",
    key: "pagibigDisp",
    sortable: false,
    align: "end" as const,
  },
  { title: "SSS", key: "sssDisp", sortable: false, align: "end" as const },
  {
    title: "Actions",
    key: "actions",
    sortable: false,
    align: "center" as const,
  },
];

/* Local-date helpers (avoid toISOString — it shifts to UTC in UTC+8) */
const pad2 = (n: number) => String(n).padStart(2, "0");
function todayStr(): string {
  const d = new Date();
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}
function currentMonthStart(): string {
  const d = new Date();
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-01`;
}

const MONTH_OPTIONS = MONTH_NAMES.map((title, i) => ({ title, value: i + 1 }));

interface HistoryRow {
  id: number;
  wage: number | string;
  premium_percent: number | string;
  premium: number | string;
  philhealth: number | string;
  pag_ibig: number | string;
  sss: number | string;
  ewt_rate: number | string;
  effective_date: string;
}

interface AffectedRun {
  id: number;
  payroll_no: string;
  period_month: number;
  period_year: number;
  status: "draft" | "finalized";
}

const BLANK_FORM = (): Omit<Deductions, "premium" | "updated_at"> & {
  effective_date: string;
} => ({
  wage: 0,
  premium_percent: 0.05,
  philhealth: 500,
  pag_ibig: PAGIBIG_MIN,
  sss: SSS_MIN,
  ewt_rate: 5,
  effective_date: currentMonthStart(),
});

/* ─────────────────────────────────────────
   STATE
───────────────────────────────────────── */
const employees = ref<Employee[]>([]);
const loading = ref(false);
const modalOpen = ref(false);
const modalLoading = ref(false);
const selectedEmp = ref<Employee | null>(null);
const form = ref(BLANK_FORM());
const formErrors = ref<
  Partial<Record<keyof Deductions | "effective_date", string>>
>({});
const filterStatus = ref<"All" | "Set" | "Not Set" | "No SG" | "Missing IDs">("All");
const DEFAULT_EWT = 5;
const FILTER_OPTIONS = [
  { label: "All", value: "All", color: "primary", icon: "" },
  { label: "Set", value: "Set", color: "success", icon: "mdi-check-circle-outline" },
  { label: "Not Set", value: "Not Set", color: "warning", icon: "mdi-alert-circle-outline" },
  { label: "Missing SG", value: "No SG", color: "error", icon: "mdi-alert-octagon-outline" },
  { label: "Missing IDs", value: "Missing IDs", color: "error", icon: "mdi-card-account-details-outline" },
] as const;

/* ── Government IDs ── */
const GOV_ID_FIELDS: { key: GovIdKey; label: string; placeholder: string; digits: number[] }[] = [
  { key: "sss", label: "SSS No.", placeholder: "00-0000000-0", digits: [10] },
  { key: "pagibig", label: "Pag-IBIG MID No.", placeholder: "0000-0000-0000", digits: [12] },
  { key: "philhealth", label: "PhilHealth No.", placeholder: "00-000000000-0", digits: [12] },
  { key: "tin", label: "TIN", placeholder: "000-000-000", digits: [9, 12] },
];

/** IDs needed for the contributions this employee actually pays (TIN not flagged). */
function missingGovIds(e: Employee): string[] {
  if (!e.deductions) return [];
  const ids = e.gov_ids ?? ({} as Record<GovIdKey, string | null>);
  const out: string[] = [];
  if (Number(e.deductions.sss) > 0 && !ids.sss) out.push("SSS");
  if (Number(e.deductions.pag_ibig) > 0 && !ids.pagibig) out.push("Pag-IBIG");
  if (Number(e.deductions.philhealth) > 0 && !ids.philhealth) out.push("PhilHealth");
  return out;
}

const importOpen = ref(false);
const govForm = ref<Record<GovIdKey, string>>({ sss: "", pagibig: "", philhealth: "", tin: "" });
const govOriginal = ref<Record<GovIdKey, string>>({ sss: "", pagibig: "", philhealth: "", tin: "" });
const govLoading = ref(false);
const govSaving = ref(false);
const govErrors = ref<Partial<Record<GovIdKey, string>>>({});
const govDirty = computed(() =>
  GOV_ID_FIELDS.some(
    (f) => (govForm.value[f.key] ?? "").replace(/\D/g, "") !== (govOriginal.value[f.key] ?? "").replace(/\D/g, ""),
  ),
);
const TABLE_FILTER_KEYS = ["name", "position", "salary_grade", "wageDisp"];
const isEditing = ref(false);
const sssOptIn = ref(false);
const philhealthOptIn = ref(false);

const historyRows = ref<HistoryRow[]>([]);
const historyLoading = ref(false);
const editingHistoryId = ref<number | null>(null); // null = "add new entry" mode
const editingOriginalRow = ref<HistoryRow | null>(null); // row as it was before editing
const affectedRuns = ref<AffectedRun[]>([]);
const affectedLoading = ref(false);
let affectedRequestId = 0;
let affectedDebounce: ReturnType<typeof setTimeout> | undefined;
const confirmHistoryEditDialog = ref(false);
const confirmHistoryDeleteDialog = ref(false);
const selectedHistoryRow = ref<any | null>(null);
const historyDeleteLoading = ref(false);

const alertVisible = ref(false);
const alertMessage = ref("");
const alertType = ref<AlertType>("success");

const confirmSaveDialog = ref(false);
const confirmResetDialog = ref(false);
const resetLoading = ref(false);

const exportDialog = ref(false);
const exportFormat = ref<"excel" | "pdf">("excel");
const exportLoading = ref(false);
const payrollRuns = ref<PayrollRun[]>([]);
const batchesLoading = ref(false);
const selectedRunId = ref<number | null>(null);

/* ─────────────────────────────────────────
   COMPUTED
───────────────────────────────────────── */
const philhealthMin = computed(() => {
  if (!selectedEmp.value) return 500;
  return selectedEmp.value.salary_grade >= SG_CUTOFF
    ? Math.round(form.value.wage * 0.05 * 100) / 100
    : 500;
});

const philhealthHint = computed(() => {
  if (!selectedEmp.value)
    return "Stored monthly amount. Deducted ×3 on Jan/Apr/Jul/Oct.";
  return selectedEmp.value.salary_grade >= SG_CUTOFF
    ? `SG ${selectedEmp.value.salary_grade} — 5% of wage (${fmt(philhealthMin.value)}) deducted monthly`
    : `Stored monthly amount (min ₱500). Deducted ×3 = ${fmt((form.value.philhealth || 500) * 3)} on Jan/Apr/Jul/Oct only.`;
});

const filteredItems = computed(() =>
  employees.value
    .filter((e) => {
      if (filterStatus.value === "Set") return e.has_deductions;
      if (filterStatus.value === "Not Set") return !e.has_deductions;
      if (filterStatus.value === "No SG") return !e.salary_grade;
      if (filterStatus.value === "Missing IDs") return missingGovIds(e).length > 0;
      return true;
    })
    .map((e) => ({
      ...e,
      wageDisp: e.deductions
        ? fmt(e.deductions.wage)
        : e.has_hrmis_wage
          ? `${fmt(e.hrmis_wage!)} *`
          : "—",
      premiumDisp: e.deductions
        ? `${fmt(e.deductions.premium)} (${Math.round(Number(e.deductions.premium_percent) * 100)}%)`
        : "—",
      philhealthDisp: e.deductions
        ? Number(e.deductions.philhealth) > 0
          ? fmt(e.deductions.philhealth)
          : "Opted out"
        : "—",
      pagibigDisp: e.deductions ? fmt(e.deductions.pag_ibig) : "—",
      sssDisp: e.deductions
        ? e.deductions.sss > 0
          ? fmt(e.deductions.sss)
          : "Opted out"
        : "—",
      ewtDisp: e.deductions ? `${e.deductions.ewt_rate}%` : "—",
      status: e.has_deductions ? "Set" : "Not Set",
      missingIds: missingGovIds(e),
      nonDefaultEwt:
        e.deductions && Number(e.deductions.ewt_rate) !== DEFAULT_EWT
          ? `EWT ${Number(e.deductions.ewt_rate)}%`
          : null,
      nextRateLabel: e.next_rate
        ? `New rate ${MONTH_NAMES[Number(e.next_rate.effective_date.slice(5, 7)) - 1].slice(0, 3)} ${e.next_rate.effective_date.slice(0, 4)}`
        : null,
    })),
);

const totalSet = computed(
  () => employees.value.filter((e) => e.has_deductions).length,
);
const totalNotSet = computed(
  () => employees.value.filter((e) => !e.has_deductions).length,
);
const totalNoSg = computed(
  () => employees.value.filter((e) => !e.salary_grade).length,
);
const totalMissingIds = computed(
  () => employees.value.filter((e) => missingGovIds(e).length > 0).length,
);

const hasAnyHrmisOnly = computed(() =>
  employees.value.some((e) => e.has_hrmis_wage && !e.has_deductions),
);

const computedPremium = computed(
  () =>
    Math.round(
      Number(form.value.wage) * Number(form.value.premium_percent) * 100,
    ) / 100,
);

const preview = computed(() => {
  if (!selectedEmp.value || !form.value.wage) return null;
  const wage = Number(form.value.wage) || 0;
  const philhealth = Number(form.value.philhealth) || 0;
  const pag_ibig = Number(form.value.pag_ibig) || 0;
  const sss = Number(form.value.sss) || 0;
  const premium = computedPremium.value;
  const gross = wage + premium;
  const totalDeduct = philhealth + pag_ibig + sss;
  return {
    gross: fmt(gross),
    premium: fmt(premium),
    totalDeductions: fmt(totalDeduct),
    estimatedNet: fmt(gross - totalDeduct),
  };
});

/* ── Effective month (stored as YYYY-MM-01) ──
   When editing an older row whose date isn't the 1st, its original date is
   kept as long as the month isn't changed. */
function setEffective(year: number, month: number) {
  const orig = editingOriginalRow.value?.effective_date?.slice(0, 10);
  if (orig && Number(orig.slice(0, 4)) === year && Number(orig.slice(5, 7)) === month) {
    form.value.effective_date = orig;
  } else {
    form.value.effective_date = `${year}-${pad2(month)}-01`;
  }
}

const effMonth = computed({
  get: () => Number(form.value.effective_date.slice(5, 7)),
  set: (m: number) => setEffective(effYear.value, m),
});

const effYear = computed({
  get: () => Number(form.value.effective_date.slice(0, 4)),
  set: (y: number) => setEffective(y, effMonth.value),
});

const effYearOptions = computed(() => {
  const now = new Date().getFullYear();
  const years = new Set<number>([now - 2, now - 1, now, now + 1, now + 2, effYear.value]);
  historyRows.value.forEach((r) => years.add(Number(r.effective_date.slice(0, 4))));
  return [...years].filter(Boolean).sort((a, b) => a - b);
});

function fmtEffective(date?: string | null): string {
  if (!date) return "—";
  const d = date.slice(0, 10);
  const label = `${MONTH_NAMES[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`;
  return d.slice(8, 10) === "01" ? label : `${label} (from ${fmtDate(d)})`;
}

const effectiveLabel = computed(() => fmtEffective(form.value.effective_date));

/* ── History row status: Current / Scheduled / Past ──
   historyRows come sorted by effective_date DESC, id DESC (same as backend currentFor). */
const currentHistoryId = computed(() => {
  const t = todayStr();
  return historyRows.value.find((r) => r.effective_date.slice(0, 10) <= t)?.id ?? null;
});

function historyStatus(row: HistoryRow): "current" | "scheduled" | "past" {
  if (row.id === currentHistoryId.value) return "current";
  return row.effective_date.slice(0, 10) > todayStr() ? "scheduled" : "past";
}

const HISTORY_STATUS_META = {
  current: { label: "Current", color: "success" },
  scheduled: { label: "Scheduled", color: "info" },
  past: { label: "Past", color: "default" },
} as const;

/* Another entry already starts in the same month → probably a duplicate. */
const sameMonthRow = computed(() =>
  historyRows.value.find(
    (r) =>
      r.id !== editingHistoryId.value &&
      r.effective_date.slice(0, 7) === form.value.effective_date.slice(0, 7),
  ) ?? null,
);

/* ── What changes vs. the rate it replaces ──
   Add mode: the entry in force on the chosen date. Edit mode: the row as it was. */
const baselineRow = computed<HistoryRow | null>(() => {
  if (editingHistoryId.value) return editingOriginalRow.value;
  const d = form.value.effective_date;
  return historyRows.value.find((r) => r.effective_date.slice(0, 10) <= d) ?? null;
});

const rateChanges = computed(() => {
  const base = baselineRow.value;
  if (!base) return [];
  const money = (v: number, optOut = false) => (optOut && v <= 0 ? "Opted out" : fmt(v));
  const rows: { label: string; from: string; to: string; delta: string | null }[] = [];
  const add = (label: string, oldV: number, newV: number, show: (v: number) => string, pct = false) => {
    if (Math.abs(oldV - newV) < 0.005) return;
    const delta = pct && oldV > 0 ? ((newV - oldV) / oldV) * 100 : null;
    rows.push({
      label,
      from: show(oldV),
      to: show(newV),
      delta: delta === null ? null : `${delta > 0 ? "+" : ""}${delta.toFixed(1)}%`,
    });
  };
  add("Wage", Number(base.wage), Number(form.value.wage) || 0, (v) => money(v), true);
  add("Premium rate", Math.round(Number(base.premium_percent) * 100), Math.round(Number(form.value.premium_percent) * 100), (v) => `${v}%`);
  add("PhilHealth", Number(base.philhealth), philhealthOptIn.value ? Number(form.value.philhealth) || 0 : 0, (v) => money(v, true));
  add("Pag-IBIG", Number(base.pag_ibig), Number(form.value.pag_ibig) || 0, (v) => money(v));
  add("SSS", Number(base.sss), sssOptIn.value ? Number(form.value.sss) || 0 : 0, (v) => money(v, true));
  add("EWT", Number(base.ewt_rate), Number(form.value.ewt_rate) || 0, (v) => `${v}%`);
  return rows;
});

const affectedDraft = computed(() => affectedRuns.value.filter((r) => r.status === "draft"));
const affectedFinalized = computed(() => affectedRuns.value.filter((r) => r.status === "finalized"));
const runLabel = (r: AffectedRun) => `${r.payroll_no} (${MONTH_NAMES[r.period_month - 1].slice(0, 3)} ${r.period_year})`;

const runOptions = computed(() =>
  payrollRuns.value.map((r) => ({
    title: `${MONTH_NAMES[r.period_month - 1]} ${r.period_year}  ${r.status === "finalized" ? "✓" : "●"}`,
    subtitle: `${r.payroll_no ?? "—"}  ·  ${r.division_name ?? ""}${r.section_name ? ` · ${r.section_name}` : ""}`,
    value: r.id,
  })),
);

const selectedRun = computed(
  () => payrollRuns.value.find((r) => r.id === selectedRunId.value) ?? null,
);

const exportPeriodLabel = computed(() => {
  if (!selectedRun.value) return "";
  const { period_month, period_year } = selectedRun.value;
  return `${MONTH_NAMES[period_month - 1]} ${period_year}`;
});

/* ─────────────────────────────────────────
   WATCHERS
───────────────────────────────────────── */
watch(
  () => form.value.wage,
  (newWage) => {
    if (
      philhealthOptIn.value &&
      (selectedEmp.value?.salary_grade ?? 0) >= SG_CUTOFF
    ) {
      form.value.philhealth = Math.round(newWage * 0.05 * 100) / 100;
    }
  },
);
function onVisibleItemsChange(items: Record<string, any>[]) {
  ensurePhotosLoaded(items.map((i) => photoUrl(i.emp_id)));
}

/* ─────────────────────────────────────────
   HELPERS
───────────────────────────────────────── */
const fmt = (v: number) =>
  new Intl.NumberFormat("en-PH", {
    style: "currency",
    currency: "PHP",
    minimumFractionDigits: 2,
  }).format(v);

const fmtNum = (v: number) =>
  new Intl.NumberFormat("en-PH", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(v);

const fmtDate = (v?: string | null) => {
  if (!v) return "—";
  const [year, month, day] = v.slice(0, 10).split("-").map(Number);
  return new Date(year, month - 1, day).toLocaleDateString("en-US", {
    month: "short",
    day: "2-digit",
    year: "numeric",
  });
};

function showAlert(type: AlertType, message: string) {
  alertType.value = type;
  alertMessage.value = message;
  alertVisible.value = true;
}

function initials(name: string) {
  return name
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join("");
}

const AVATAR_COLORS = [
  "primary",
  "teal",
  "orange",
  "purple",
  "pink",
  "indigo",
] as const;

function avatarColor(id: number): string {
  return AVATAR_COLORS[id % AVATAR_COLORS.length];
}
function photoUrl(empId: number): string {
  return `/api/employee/${empId}/photo`;
}

function validate(): boolean {
  const errs: Partial<Record<keyof Deductions | "effective_date", string>> = {};

  if (!form.value.wage || Number(form.value.wage) <= 0)
    errs.wage = "Monthly wage is required and must be greater than ₱0.";

  if (!form.value.effective_date)
    errs.effective_date = "Effective date is required.";

  if (!form.value.premium_percent)
    errs.premium_percent = "Premium percent is required.";

  if (
    philhealthOptIn.value &&
    Number(form.value.philhealth) < philhealthMin.value
  )
    errs.philhealth = `PhilHealth must be at least ${fmt(philhealthMin.value)}.`;

  if (Number(form.value.pag_ibig) < PAGIBIG_MIN)
    errs.pag_ibig = `Pag-IBIG must be at least ${fmt(PAGIBIG_MIN)}.`;

  if (sssOptIn.value && Number(form.value.sss) < SSS_MIN)
    errs.sss = `SSS must be at least ${fmt(SSS_MIN)} if deducting.`;

  if (Number(form.value.ewt_rate) < 0 || Number(form.value.ewt_rate) > 100)
    errs.ewt_rate = "EWT rate must be between 0% and 100%.";

  formErrors.value = errs;
  return Object.keys(errs).length === 0;
}

/* ─────────────────────────────────────────
   EXPORT HELPERS
───────────────────────────────────────── */
async function fetchExportData(): Promise<Employee[]> {
  if (selectedRunId.value) {
    // Filter to employees actually in this payroll run's batch items
    const { data } = await axios.get(
      `/api/wage/export-run/${selectedRunId.value}`,
    );
    return (data.data ?? []) as Employee[];
  }
  // No run selected — fall back to all employees with deductions set
  const { data } = await axios.get("/api/wage", { params: { export: true } });
  return (data.data ?? []) as Employee[];
}

function buildExportRows(data: Employee[]) {
  return data
    .filter((e) => e.has_deductions && e.deductions)
    .map((e) => {
      const d = e.deductions!;
      const wage = Number(d.wage);
      const premium = Number(d.premium);
      const philhealth = Number(d.philhealth);
      const pagibig = Number(d.pag_ibig);
      const sss = Number(d.sss);
      const gross = wage + premium;
      const totalDeduct = philhealth + pagibig + sss;
      const netPay = gross - totalDeduct;
      return {
        name: e.name,
        position: e.position,
        sg: e.salary_grade || "—",
        wage,
        premiumPercent: `${Math.round(Number(d.premium_percent) * 100)}%`,
        premium,
        gross,
        philhealth,
        pagibig,
        sss,
        philhealthLabel: philhealth > 0 ? fmtNum(philhealth) : "Opted out",
        sssLabel: sss > 0 ? fmtNum(sss) : "Opted out",
        ewtRate: `${d.ewt_rate}%`,
        totalDeduct,
        netPay,
      };
    });
}

async function handleExportExcel() {
  exportLoading.value = true;
  try {
    const raw = await fetchExportData();
    const rows = buildExportRows(raw);
    if (!rows.length) {
      showAlert("warning", "No employees with deductions found.");
      return;
    }

    const periodLabel = exportPeriodLabel.value || "All Periods";
    const headerRows = [
      ["DEPARTMENT OF HEALTH — REGION XII (SOCCSKSARGEN)"],
      ["JO Employee Government Remittances"],
      [`Period Covered: ${periodLabel}`],
      [
        `Generated: ${new Date().toLocaleDateString("en-PH", { month: "long", day: "numeric", year: "numeric" })}`,
      ],
      [],
      [
        "Name",
        "Position",
        "SG",
        "Monthly Wage",
        "Premium Rate",
        "Premium Amount",
        "Gross Pay",
        "PhilHealth",
        "Pag-IBIG",
        "SSS",
        "EWT Rate",
        "Total Deductions",
        "Est. Net Pay",
      ],
    ];
    const dataRows = rows.map((r) => [
      r.name,
      r.position,
      r.sg,
      r.wage,
      r.premiumPercent,
      r.premium,
      r.gross,
      r.philhealth,
      r.pagibig,
      r.sss,
      r.ewtRate,
      r.totalDeduct,
      r.netPay,
    ]);
    const totalsRow = [
      "TOTAL",
      "",
      "",
      rows.reduce((s, r) => s + r.wage, 0),
      "",
      rows.reduce((s, r) => s + r.premium, 0),
      rows.reduce((s, r) => s + r.gross, 0),
      rows.reduce((s, r) => s + r.philhealth, 0),
      rows.reduce((s, r) => s + r.pagibig, 0),
      rows.reduce((s, r) => s + r.sss, 0),
      "",
      rows.reduce((s, r) => s + r.totalDeduct, 0),
      rows.reduce((s, r) => s + r.netPay, 0),
    ];

    const ws = XLSX.utils.aoa_to_sheet([
      ...headerRows,
      ...dataRows,
      [],
      totalsRow,
    ]);
    ws["!cols"] = [
      { wch: 36 },
      { wch: 28 },
      { wch: 6 },
      { wch: 16 },
      { wch: 14 },
      { wch: 16 },
      { wch: 16 },
      { wch: 14 },
      { wch: 12 },
      { wch: 14 },
      { wch: 10 },
      { wch: 18 },
      { wch: 16 },
    ];
    ws["!merges"] = [
      { s: { r: 0, c: 0 }, e: { r: 0, c: 12 } },
      { s: { r: 1, c: 0 }, e: { r: 1, c: 12 } },
      { s: { r: 2, c: 0 }, e: { r: 2, c: 12 } },
      { s: { r: 3, c: 0 }, e: { r: 3, c: 12 } },
    ];

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Remittances");
    const batchSuffix = selectedRun.value
      ? `${MONTH_NAMES[selectedRun.value.period_month - 1]}_${selectedRun.value.period_year}`
      : "All";
    XLSX.writeFile(wb, `DOH_R12_Remittances_${batchSuffix}.xlsx`);
    showAlert("success", "Excel exported successfully.");
    exportDialog.value = false;
  } catch (err: any) {
    showAlert("error", err.message ?? "Export failed.");
  } finally {
    exportLoading.value = false;
  }
}

async function handleExportPdf() {
  exportLoading.value = true;
  try {
    const raw = await fetchExportData();
    const rows = buildExportRows(raw);
    if (!rows.length) {
      showAlert("warning", "No employees with deductions found.");
      return;
    }

    if (!(window as any).jspdf) {
      await new Promise<void>((resolve, reject) => {
        const s = document.createElement("script");
        s.src =
          "https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js";
        s.onload = () => resolve();
        s.onerror = () => reject(new Error("Failed to load jsPDF."));
        document.head.appendChild(s);
      });
    }
    if (!(window as any).jspdfAutotable) {
      await new Promise<void>((resolve, reject) => {
        const s = document.createElement("script");
        s.src =
          "https://cdnjs.cloudflare.com/ajax/libs/jspdf-autotable/3.8.2/jspdf.plugin.autotable.min.js";
        s.onload = () => resolve();
        s.onerror = () => reject(new Error("Failed to load AutoTable."));
        document.head.appendChild(s);
        (window as any).jspdfAutotable = true;
      });
    }

    const { jsPDF } = (window as any).jspdf;
    const doc = new jsPDF({
      orientation: "landscape",
      unit: "mm",
      format: "a4",
    });
    const periodLabel = exportPeriodLabel.value || "All Periods";
    const generated = new Date().toLocaleDateString("en-PH", {
      month: "long",
      day: "numeric",
      year: "numeric",
    });
    const totals = {
      wage: rows.reduce((s, r) => s + r.wage, 0),
      premium: rows.reduce((s, r) => s + r.premium, 0),
      gross: rows.reduce((s, r) => s + r.gross, 0),
      philhealth: rows.reduce((s, r) => s + r.philhealth, 0),
      pagibig: rows.reduce((s, r) => s + r.pagibig, 0),
      sss: rows.reduce((s, r) => s + r.sss, 0),
      totalDeduct: rows.reduce((s, r) => s + r.totalDeduct, 0),
      netPay: rows.reduce((s, r) => s + r.netPay, 0),
    };
    const pageW = doc.internal.pageSize.getWidth();
    const pageH = doc.internal.pageSize.getHeight();
    const DEEP_NAVY = [31, 42, 69] as [number, number, number],
      CHARCOAL_GRAY = [51, 51, 51] as [number, number, number];
    const MINT_CREAM = [238, 250, 246] as [number, number, number],
      HONEYDEW = [222, 240, 233] as [number, number, number];
    const FROSTED_MINT = [230, 246, 216] as [number, number, number],
      SOFT_NAVY = [54, 81, 117] as [number, number, number];
    const HERITAGE_YELLOW = [255, 215, 0] as [number, number, number],
      WHITE = [255, 255, 255] as [number, number, number];
    const LIGHT_GRAY = [140, 140, 140] as [number, number, number];

    doc.setFillColor(...DEEP_NAVY);
    doc.rect(0, 0, pageW, 32, "F");
    doc.setFillColor(...HERITAGE_YELLOW);
    doc.rect(0, 32, pageW, 2, "F");
    doc.setFillColor(...SOFT_NAVY);
    doc.rect(0, 0, 3, 34, "F");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(10);
    doc.setTextColor(...WHITE);
    doc.text(
      "DEPARTMENT OF HEALTH — REGION XII (SOCCSKSARGEN)",
      pageW / 2,
      11,
      { align: "center" },
    );
    doc.setFontSize(13.5);
    doc.text("JO Employee Government Remittances", pageW / 2, 20, {
      align: "center",
    });
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.5);
    doc.setTextColor(196, 214, 230);
    doc.text(
      `Period Covered: ${periodLabel}   ·   Generated: ${generated}   ·   Total Employees: ${rows.length}`,
      pageW / 2,
      28,
      { align: "center" },
    );

    const summaryY = 43;
    const summaries = [
      {
        label: "Total Wage",
        value: `PHP ${fmtNum(totals.wage)}`,
        accent: false,
      },
      {
        label: "Premium",
        value: `PHP ${fmtNum(totals.premium)}`,
        accent: false,
      },
      {
        label: "Gross Pay",
        value: `PHP ${fmtNum(totals.gross)}`,
        accent: false,
      },
      {
        label: "PhilHealth",
        value: `PHP ${fmtNum(totals.philhealth)}`,
        accent: false,
      },
      {
        label: "Pag-IBIG",
        value: `PHP ${fmtNum(totals.pagibig)}`,
        accent: false,
      },
      { label: "SSS", value: `PHP ${fmtNum(totals.sss)}`, accent: false },
      {
        label: "Total Deductions",
        value: `PHP ${fmtNum(totals.totalDeduct)}`,
        accent: false,
      },
      {
        label: "Est. Net Pay",
        value: `PHP ${fmtNum(totals.netPay)}`,
        accent: true,
      },
    ];
    const chipW = (pageW - 28) / summaries.length;
    summaries.forEach(({ label, value, accent }, i) => {
      const x = 14 + i * chipW;
      doc.setFillColor(
        ...(accent
          ? ([255, 248, 200] as [number, number, number])
          : MINT_CREAM),
      );
      doc.setDrawColor(...(accent ? HERITAGE_YELLOW : HONEYDEW));
      doc.setLineWidth(0.4);
      doc.roundedRect(x, summaryY - 5, chipW - 2, 11, 1.5, 1.5, "FD");
      doc.setFont("helvetica", "normal");
      doc.setFontSize(6);
      doc.setTextColor(...LIGHT_GRAY);
      doc.text(label, x + (chipW - 2) / 2, summaryY - 0.8, { align: "center" });
      doc.setFont("helvetica", "bold");
      doc.setFontSize(7.5);
      doc.setTextColor(...(accent ? DEEP_NAVY : SOFT_NAVY));
      doc.text(value, x + (chipW - 2) / 2, summaryY + 3.8, { align: "center" });
    });

    const tableBody = rows.map((r, i) => [
      i + 1,
      r.name,
      r.position,
      r.sg,
      `PHP ${fmtNum(r.wage)}`,
      r.premiumPercent,
      `PHP ${fmtNum(r.premium)}`,
      `PHP ${fmtNum(r.gross)}`,
      `PHP ${fmtNum(r.philhealth)}`,
      `PHP ${fmtNum(r.pagibig)}`,
      r.sssLabel === "Opted out" ? "Opted out" : `PHP ${r.sssLabel}`,
      r.ewtRate,
      `PHP ${fmtNum(r.totalDeduct)}`,
      `PHP ${fmtNum(r.netPay)}`,
    ]);
    const totalsRow = [
      {
        content: "TOTAL",
        colSpan: 4,
        styles: { fontStyle: "bold" as const, halign: "left" as const },
      },
      `PHP ${fmtNum(totals.wage)}`,
      "",
      `PHP ${fmtNum(totals.premium)}`,
      `PHP ${fmtNum(totals.gross)}`,
      `PHP ${fmtNum(totals.philhealth)}`,
      `PHP ${fmtNum(totals.pagibig)}`,
      `PHP ${fmtNum(totals.sss)}`,
      "",
      `PHP ${fmtNum(totals.totalDeduct)}`,
      `PHP ${fmtNum(totals.netPay)}`,
    ];
    (doc as any).autoTable({
      startY: summaryY + 9,
      head: [
        [
          "#",
          "Name",
          "Position",
          "SG",
          "Monthly Wage",
          "Premium %",
          "Premium Amt",
          "Gross Pay",
          "PhilHealth",
          "Pag-IBIG",
          "SSS",
          "EWT Rate",
          "Total Deductions",
          "Est. Net Pay",
        ],
      ],
      body: tableBody,
      foot: [totalsRow],
      showFoot: "lastPage",
      theme: "grid",
      styles: {
        fontSize: 7.5,
        cellPadding: 2.5,
        valign: "middle",
        overflow: "linebreak",
        textColor: CHARCOAL_GRAY,
        lineColor: [210, 220, 230],
        lineWidth: 0.2,
      },
      headStyles: {
        fillColor: SOFT_NAVY,
        textColor: WHITE,
        fontStyle: "bold",
        halign: "center",
        fontSize: 7.5,
        lineColor: DEEP_NAVY,
        lineWidth: 0.3,
      },
      footStyles: {
        fillColor: HONEYDEW,
        textColor: DEEP_NAVY,
        fontStyle: "bold",
        lineColor: [180, 210, 195],
        lineWidth: 0.3,
      },
      alternateRowStyles: { fillColor: FROSTED_MINT },
      columnStyles: {
        0: { halign: "center", cellWidth: 7 },
        1: { cellWidth: 38 },
        2: { cellWidth: 30 },
        3: { halign: "center", cellWidth: 9 },
        4: { halign: "right", cellWidth: 20 },
        5: { halign: "center", cellWidth: 13 },
        6: { halign: "right", cellWidth: 18 },
        7: { halign: "right", cellWidth: 18 },
        8: { halign: "right", cellWidth: 18 },
        9: { halign: "right", cellWidth: 16 },
        10: { halign: "right", cellWidth: 18 },
        11: { halign: "center", cellWidth: 13 },
        12: { halign: "right", cellWidth: 22 },
        13: { halign: "right", cellWidth: 20 },
      },
      margin: { left: 14, right: 14 },
    });

    doc.setFillColor(...HERITAGE_YELLOW);
    doc.rect(0, pageH - 7, pageW, 2, "F");
    doc.setFillColor(...DEEP_NAVY);
    doc.rect(0, pageH - 5, pageW, 5, "F");
    const finalY = (doc as any).lastAutoTable.finalY + 5;
    doc.setFont("helvetica", "italic");
    doc.setFontSize(7);
    doc.setTextColor(...LIGHT_GRAY);
    doc.text(
      "This report is system-generated. Employee share only. EWT applied after PHP 250,000 annual gross threshold.",
      pageW - 14,
      finalY,
      { align: "right" },
    );

    const pdfBlob = doc.output("blob");
    const url = URL.createObjectURL(pdfBlob);
    const tab = window.open(url, "_blank");
    if (!tab) {
      showAlert("error", "Popup blocked. Please allow popups for this site.");
      URL.revokeObjectURL(url);
      return;
    }
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    showAlert("success", "PDF opened in a new tab.");
    exportDialog.value = false;
  } catch (err: any) {
    showAlert("error", err.message ?? "PDF export failed.");
  } finally {
    exportLoading.value = false;
  }
}

async function handleExport() {
  if (exportFormat.value === "excel") await handleExportExcel();
  else await handleExportPdf();
}

/* ─────────────────────────────────────────
   API
───────────────────────────────────────── */

async function fetchGovIds(empId: number) {
  govLoading.value = true;
  govErrors.value = {};
  const blank = { sss: "", pagibig: "", philhealth: "", tin: "" };
  govForm.value = { ...blank };
  govOriginal.value = { ...blank };
  try {
    const { data } = await axios.get(`/api/gov-ids/${empId}`);
    const ids = { ...blank };
    for (const f of GOV_ID_FIELDS) ids[f.key] = data.data?.[f.key] ?? "";
    govForm.value = { ...ids };
    govOriginal.value = { ...ids };
  } catch {
    showAlert("error", "Failed to load government IDs.");
  } finally {
    govLoading.value = false;
  }
}

function validateGovIds(): boolean {
  const errs: Partial<Record<GovIdKey, string>> = {};
  for (const f of GOV_ID_FIELDS) {
    const d = (govForm.value[f.key] ?? "").replace(/\D/g, "");
    if (d && !f.digits.includes(d.length))
      errs[f.key] = `Must be ${f.digits.join(" or ")} digits (has ${d.length}).`;
  }
  govErrors.value = errs;
  return !Object.keys(errs).length;
}

async function saveGovIds() {
  if (!selectedEmp.value || !validateGovIds()) return;
  govSaving.value = true;
  try {
    const { data } = await axios.post(`/api/gov-ids/${selectedEmp.value.emp_id}`, govForm.value);
    const ids = { sss: "", pagibig: "", philhealth: "", tin: "" };
    for (const f of GOV_ID_FIELDS) ids[f.key] = data.data?.[f.key] ?? "";
    govForm.value = { ...ids };
    govOriginal.value = { ...ids };
    // keep the table's masked copy in sync
    const emp = employees.value.find((e) => e.emp_id === selectedEmp.value!.emp_id);
    if (emp) {
      emp.gov_ids = Object.fromEntries(
        GOV_ID_FIELDS.map((f) => {
          const d = ids[f.key].replace(/\D/g, "");
          return [f.key, d ? `•••• ${d.slice(-4)}` : null];
        }),
      ) as Record<GovIdKey, string | null>;
    }
    showAlert("success", data.message ?? "Government IDs saved.");
  } catch (err: any) {
    if (err.response?.data?.errors) {
      govErrors.value = Object.fromEntries(
        Object.entries(err.response.data.errors).map(([k, v]) => [k, (v as string[])[0]]),
      );
    }
    showAlert("error", err.response?.data?.message ?? "Failed to save government IDs.");
  } finally {
    govSaving.value = false;
  }
}

async function fetchHistory(empId: number) {
  historyLoading.value = true;
  try {
    const { data } = await axios.get(`/api/wage/history/${empId}`);
    historyRows.value = data.data ?? [];
  } catch {
    historyRows.value = [];
  } finally {
    historyLoading.value = false;
  }
}

async function fetchAffectedRuns() {
  const id = ++affectedRequestId;
  if (!modalOpen.value || !selectedEmp.value || !form.value.effective_date) {
    affectedRuns.value = [];
    affectedLoading.value = false;
    return;
  }
  // When editing, the range the row used to cover matters too.
  let from = form.value.effective_date;
  const orig = editingOriginalRow.value?.effective_date?.slice(0, 10);
  if (editingHistoryId.value && orig && orig < from) from = orig;

  affectedLoading.value = true;
  try {
    const { data } = await axios.get(
      `/api/wage/${selectedEmp.value.emp_id}/affected-runs`,
      {
        params: {
          effective_date: from,
          exclude_history_id: editingHistoryId.value ?? undefined,
        },
      },
    );
    if (id !== affectedRequestId) return; // stale
    affectedRuns.value = data.data ?? [];
  } catch {
    if (id === affectedRequestId) affectedRuns.value = [];
  } finally {
    if (id === affectedRequestId) affectedLoading.value = false;
  }
}

watch(
  () => [form.value.effective_date, editingHistoryId.value, modalOpen.value],
  () => {
    clearTimeout(affectedDebounce);
    affectedDebounce = setTimeout(fetchAffectedRuns, 300);
  },
);
onBeforeUnmount(() => clearTimeout(affectedDebounce));

function startEditHistoryRow(row: HistoryRow) {
  editingHistoryId.value = row.id;
  editingOriginalRow.value = { ...row };
  sssOptIn.value = Number(row.sss) > 0;
  philhealthOptIn.value = Number(row.philhealth) > 0;
  form.value = {
    wage: Number(row.wage),
    premium_percent: Number(row.premium_percent),
    philhealth: Number(row.philhealth),
    pag_ibig: Number(row.pag_ibig),
    sss: Number(row.sss),
    ewt_rate: Number(row.ewt_rate),
    effective_date: row.effective_date.slice(0, 10),
  };
  formErrors.value = {};
}

function resetToAddMode() {
  editingHistoryId.value = null;
  editingOriginalRow.value = null;
  sssOptIn.value = selectedEmp.value?.has_deductions
    ? Number(selectedEmp.value.deductions?.sss ?? 0) > 0
    : false;
  philhealthOptIn.value = selectedEmp.value?.has_deductions
    ? Number(selectedEmp.value.deductions?.philhealth ?? 0) > 0
    : false;
  form.value = selectedEmp.value?.deductions
    ? {
        wage: Number(selectedEmp.value.deductions.wage),
        premium_percent: Number(selectedEmp.value.deductions.premium_percent),
        philhealth: Number(selectedEmp.value.deductions.philhealth),
        pag_ibig: Number(selectedEmp.value.deductions.pag_ibig),
        sss: Number(selectedEmp.value.deductions.sss),
        ewt_rate: Number(selectedEmp.value.deductions.ewt_rate),
        effective_date: currentMonthStart(),
      }
    : {
        ...BLANK_FORM(),
        ...(selectedEmp.value?.has_hrmis_wage && selectedEmp.value.hrmis_wage
          ? { wage: selectedEmp.value.hrmis_wage }
          : {}),
      };
  formErrors.value = {};
}

function openHistoryDeleteConfirm(row: HistoryRow) {
  selectedHistoryRow.value = row;
  confirmHistoryDeleteDialog.value = true;
}

async function executeUpdateHistoryRow() {
  if (!selectedEmp.value || !editingHistoryId.value) return;
  confirmHistoryEditDialog.value = false;
  modalLoading.value = true;
  const payload = {
    ...form.value,
    philhealth: philhealthOptIn.value ? form.value.philhealth : 0,
    sss: sssOptIn.value ? form.value.sss : 0,
  };
  try {
    const { data } = await axios.post(
      `/api/wage/history/update/${editingHistoryId.value}`,
      payload,
    );
    if (!data.success) throw new Error(data.message ?? "Update failed.");
    showAlert(
      "success",
      `Wage history entry updated for ${selectedEmp.value.name}.`,
    );
    await fetchHistory(selectedEmp.value.emp_id);
    await fetchEmployees();
    modalOpen.value = false;
  } catch (err: any) {
    if (err.response?.data?.errors) {
      formErrors.value = Object.fromEntries(
        Object.entries(err.response.data.errors).map(([k, v]) => [
          k,
          (v as string[])[0],
        ]),
      );
    }
    showAlert(
      "error",
      err.response?.data?.message ?? err.message ?? "Failed to update entry.",
    );
  } finally {
    modalLoading.value = false;
  }
}

async function executeDeleteHistoryRow() {
  if (!selectedHistoryRow.value || !selectedEmp.value) return;
  confirmHistoryDeleteDialog.value = false;
  historyDeleteLoading.value = true;
  try {
    const { data } = await axios.post(
      `/api/wage/history/delete/${selectedHistoryRow.value.id}`,
    );
    if (!data.success) throw new Error(data.message ?? "Delete failed.");
    showAlert("success", "Wage history entry deleted.");
    if (editingHistoryId.value === selectedHistoryRow.value.id)
      resetToAddMode();
    await fetchHistory(selectedEmp.value.emp_id);
    await fetchEmployees();
  } catch (err: any) {
    showAlert(
      "error",
      err.response?.data?.message ?? err.message ?? "Failed to delete entry.",
    );
  } finally {
    historyDeleteLoading.value = false;
    selectedHistoryRow.value = null;
  }
}

async function fetchEmployees() {
  loading.value = true;
  try {
    const { data } = await axios.get("/api/wage");
    employees.value = data.data ?? [];
  } catch {
    showAlert("error", "Failed to load employees.");
  } finally {
    loading.value = false;
  }
}

async function fetchRuns() {
  batchesLoading.value = true;
  try {
    const { data } = await axios.get("/api/payroll-run");
    payrollRuns.value = data.data ?? [];
  } catch {
    showAlert("error", "Failed to load payroll runs.");
  } finally {
    batchesLoading.value = false;
  }
}

async function handleSave() {
  if (!validate() || !selectedEmp.value) return;
  if (editingHistoryId.value)
    confirmHistoryEditDialog.value = true; // NEW branch
  else confirmSaveDialog.value = true;
}

async function executeSave() {
  if (!selectedEmp.value) return;
  confirmSaveDialog.value = false;
  modalLoading.value = true;
  const payload = {
    ...form.value,
    philhealth: philhealthOptIn.value ? form.value.philhealth : 0,
    sss: sssOptIn.value ? form.value.sss : 0,
  };
  try {
    const { data } = await axios.post(
      `/api/wage/upsert/${selectedEmp.value.emp_id}`,
      payload,
    );
    if (!data.success) throw new Error(data.message ?? "Save failed.");
    showAlert(
      "success",
      `New rate saved for ${selectedEmp.value.name}, effective ${effectiveLabel.value}.`,
    );
    modalOpen.value = false;
    // Reload instead of patching locally — a scheduled (future) rate must
    // not show as the current one in the table.
    await fetchEmployees();
  } catch (err: any) {
    if (err.response?.data?.errors) {
      formErrors.value = Object.fromEntries(
        Object.entries(err.response.data.errors).map(([k, v]) => [
          k,
          (v as string[])[0],
        ]),
      );
    }
    showAlert(
      "error",
      err.response?.data?.message ?? err.message ?? "Failed to save.",
    );
  } finally {
    modalLoading.value = false;
  }
}

async function executeReset() {
  if (!selectedEmp.value) return;
  confirmResetDialog.value = false;
  resetLoading.value = true;
  try {
    const { data } = await axios.post(
      `/api/wage/delete/${selectedEmp.value.emp_id}`,
    );
    if (!data.success) throw new Error(data.message ?? "Reset failed.");
    const idx = employees.value.findIndex(
      (e) => e.emp_id === selectedEmp.value!.emp_id,
    );
    if (idx !== -1) {
      employees.value[idx].deductions = null;
      employees.value[idx].has_deductions = false;
    }
    showAlert("success", `Deductions cleared for ${selectedEmp.value.name}.`);
    modalOpen.value = false;
  } catch (err: any) {
    showAlert(
      "error",
      err.response?.data?.message ??
        err.message ??
        "Failed to clear deductions.",
    );
  } finally {
    resetLoading.value = false;
  }
}

/* ─────────────────────────────────────────
   HANDLERS
───────────────────────────────────────── */
function openEdit(item: Record<string, any>) {
  const emp = employees.value.find((e) => e.emp_id === item.emp_id);
  if (!emp) return;
  selectedEmp.value = emp;
  isEditing.value = emp.has_deductions;
  sssOptIn.value = emp.has_deductions && (emp.deductions?.sss ?? 0) > 0;
  philhealthOptIn.value =
    emp.has_deductions && Number(emp.deductions?.philhealth ?? 0) > 0;
  editingHistoryId.value = null; // NEW — always opens in "add new" mode
  editingOriginalRow.value = null;
  affectedRuns.value = [];
  form.value = emp.deductions
    ? {
        wage: Number(emp.deductions.wage),
        premium_percent: Number(emp.deductions.premium_percent),
        philhealth: Number(emp.deductions.philhealth),
        pag_ibig: Number(emp.deductions.pag_ibig),
        sss: Number(emp.deductions.sss),
        ewt_rate: Number(emp.deductions.ewt_rate),
        effective_date: currentMonthStart(),
      }
    : {
        ...BLANK_FORM(),
        ...(emp.has_hrmis_wage && emp.hrmis_wage
          ? { wage: emp.hrmis_wage }
          : {}),
      };
  formErrors.value = {};
  historyRows.value = []; // NEW
  fetchHistory(emp.emp_id); // NEW
  fetchGovIds(emp.emp_id);
  modalOpen.value = true;
}

function openDeleteConfirm(item: Record<string, any>) {
  const emp = employees.value.find((e) => e.emp_id === item.emp_id);
  if (!emp || !emp.has_deductions) return;
  selectedEmp.value = emp;
  confirmResetDialog.value = true;
}

function openExportDialog(format: "excel" | "pdf") {
  exportFormat.value = format;
  selectedRunId.value = null;
  exportDialog.value = true;
  fetchRuns();
}

/* ─────────────────────────────────────────
   INIT
───────────────────────────────────────── */
onMounted(fetchEmployees);
</script>

<template>
  <div>
    <VContainer fluid class="pa-6">
      <!-- ── Page Header ── -->
      <div
        class="d-flex align-center justify-space-between flex-wrap gap-4 mb-2"
      >
        <div>
          <h4 class="text-h5 font-weight-bold mb-1">Employee Deductions</h4>
          <p class="text-body-2 text-medium-emphasis mb-0">
            Set monthly wage and deduction amounts per JO employee.
          </p>
        </div>
        <div class="d-flex gap-2">
          <VBtn
            variant="outlined"
            color="primary"
            prepend-icon="mdi-card-account-details-outline"
            size="small"
            @click="importOpen = true"
          >
            Import Gov IDs
          </VBtn>
          <VBtn
            variant="outlined"
            color="success"
            prepend-icon="mdi-microsoft-excel"
            size="small"
            @click="openExportDialog('excel')"
          >
            Export Excel
          </VBtn>
          <VBtn
            variant="outlined"
            color="error"
            prepend-icon="mdi-file-pdf-box"
            size="small"
            @click="openExportDialog('pdf')"
          >
            Export PDF
          </VBtn>
        </div>
      </div>

      <!-- ── Summary Cards ── -->
      <VRow class="mb-5 mt-3" dense>
        <VCol cols="12" sm="4">
          <VCard variant="tonal" color="primary" rounded="lg" flat>
            <VCardText class="d-flex align-center gap-3 py-4">
              <VAvatar color="primary" variant="tonal" size="44" rounded="lg">
                <VIcon icon="mdi-account-group-outline" size="22" />
              </VAvatar>
              <div>
                <div class="text-h5 font-weight-bold">
                  {{ employees.length }}
                </div>
                <div class="text-body-2 text-medium-emphasis">
                  Total JO Employees
                </div>
              </div>
            </VCardText>
          </VCard>
        </VCol>

        <VCol cols="12" sm="4">
          <VCard variant="tonal" color="success" rounded="lg" flat>
            <VCardText class="d-flex align-center gap-3 py-4">
              <VAvatar color="success" variant="tonal" size="44" rounded="lg">
                <VIcon icon="mdi-check-circle-outline" size="22" />
              </VAvatar>
              <div>
                <div class="text-h5 font-weight-bold">{{ totalSet }}</div>
                <div class="text-body-2 text-medium-emphasis">
                  Deductions Set
                </div>
              </div>
            </VCardText>
          </VCard>
        </VCol>

        <VCol cols="12" sm="4">
          <VCard variant="tonal" color="warning" rounded="lg" flat>
            <VCardText class="d-flex align-center gap-3 py-4">
              <VAvatar color="warning" variant="tonal" size="44" rounded="lg">
                <VIcon icon="mdi-alert-circle-outline" size="22" />
              </VAvatar>
              <div>
                <div class="text-h5 font-weight-bold">{{ totalNotSet }}</div>
                <div class="text-body-2 text-medium-emphasis">
                  Deductions Not Set
                </div>
              </div>
            </VCardText>
          </VCard>
        </VCol>
      </VRow>

      <!-- ── Toolbar: Filter Pills + rules ── -->
      <div class="d-flex align-center flex-wrap gap-3 mb-3">
        <div class="d-flex gap-2 flex-wrap">
          <VChip
            v-for="opt in FILTER_OPTIONS"
            v-show="
              (opt.value !== 'No SG' || totalNoSg > 0) &&
              (opt.value !== 'Missing IDs' || totalMissingIds > 0)
            "
            :key="opt.value"
            :color="filterStatus === opt.value ? opt.color : undefined"
            :variant="filterStatus === opt.value ? 'tonal' : 'outlined'"
            size="small"
            label
            style="cursor: pointer"
            @click="filterStatus = opt.value"
          >
            <VIcon v-if="opt.icon" start size="13" :icon="opt.icon" />
            {{ opt.label }}
            <span v-if="opt.value === 'No SG'" class="ml-1">({{ totalNoSg }})</span>
            <span v-if="opt.value === 'Missing IDs'" class="ml-1">({{ totalMissingIds }})</span>
          </VChip>
        </div>
        <VSpacer />
        <VMenu location="bottom end" :close-on-content-click="false" max-width="520">
          <template #activator="{ props }">
            <VBtn
              v-bind="props"
              size="small"
              variant="text"
              color="info"
              prepend-icon="mdi-information-outline"
            >
              Deduction rules
            </VBtn>
          </template>
          <VCard rounded="lg">
            <VCardText class="text-body-2">
              <div class="text-caption text-medium-emphasis font-weight-medium text-uppercase mb-2">
                Deduction rules
              </div>
              <ul class="pl-4 d-flex flex-column gap-1">
                <li>
                  <strong>PhilHealth (SG 15 and below):</strong> enter the monthly amount
                  (min ₱500). Deducted <strong>×3 on Jan, Apr, Jul, Oct</strong>
                  (min ₱1,500/quarter); zero on other months.
                </li>
                <li>
                  <strong>PhilHealth (SG 16 and above):</strong> 5% of monthly wage, every month.
                </li>
                <li><strong>Pag-IBIG:</strong> min ₱400 (mandatory).</li>
                <li><strong>SSS:</strong> voluntary — min ₱750 if deducting.</li>
                <li><strong>Premium:</strong> 5 / 10 / 15 / 20% of wage.</li>
                <li><strong>EWT:</strong> 5% after ₱250,000 annual gross. Only non-default rates are shown in the table.</li>
              </ul>
            </VCardText>
          </VCard>
        </VMenu>
      </div>

      <!-- ── HRMIS legend note ── -->
      <p v-if="hasAnyHrmisOnly" class="text-caption text-medium-emphasis mb-3">
        <VIcon icon="mdi-information-outline" size="13" class="mr-1" />
        * Wage sourced from HRMIS — deductions not yet set locally.
      </p>

      <!-- ── Table ── -->
      <BaseTable
        title="JO Employee Deductions"
        :headers="TABLE_HEADERS"
        :items="filteredItems"
        :loading="loading"
        :items-per-page="25"
        :filter-keys="TABLE_FILTER_KEYS"
        searchable
        @edit="openEdit"
        @delete="openDeleteConfirm"
        @update:visible-items="onVisibleItemsChange"
      >
        <!-- Employee cell with avatar -->
        <template #item.name="{ item }">
          <div class="d-flex align-center gap-3">
            <VAvatar
              :color="avatarColor(item.emp_id)"
              variant="tonal"
              size="36"
            >
              <VImg
                v-if="getPhoto(photoUrl(item.emp_id))"
                :src="getPhoto(photoUrl(item.emp_id))!"
                cover
              />
              <span v-else class="text-caption font-weight-medium">{{
                initials(item.name)
              }}</span>
            </VAvatar>
            <div>
              <div class="text-body-2 font-weight-medium">{{ item.name }}</div>
              <div class="text-caption text-medium-emphasis">
                {{ item.position }}
              </div>
              <div
                v-if="item.nonDefaultEwt || item.nextRateLabel || item.missingIds.length"
                class="d-flex flex-wrap gap-1 mt-1"
              >
                <VChip
                  v-if="item.missingIds.length"
                  color="error"
                  size="x-small"
                  variant="tonal"
                  label
                >
                  <VIcon start size="11">mdi-card-account-details-outline</VIcon>
                  No {{ item.missingIds.join(", ") }} no.
                  <VTooltip activator="parent" location="top" max-width="280">
                    Deducted but no member number on file. Needed for remittance reports.
                  </VTooltip>
                </VChip>
                <VChip
                  v-if="item.nextRateLabel"
                  color="info"
                  size="x-small"
                  variant="tonal"
                  label
                >
                  <VIcon start size="11">mdi-calendar-arrow-right</VIcon>
                  {{ item.nextRateLabel }}
                  <VTooltip activator="parent" location="top">
                    {{ fmt(item.next_rate.wage) }} from {{ fmtDate(item.next_rate.effective_date) }}
                  </VTooltip>
                </VChip>
                <VChip
                  v-if="item.nonDefaultEwt"
                  color="secondary"
                  size="x-small"
                  variant="tonal"
                  label
                >
                  {{ item.nonDefaultEwt }}
                </VChip>
              </div>
            </div>
          </div>
        </template>

        <!-- Salary Grade chip -->
        <template #item.salary_grade="{ item }">
          <VChip
            v-if="item.salary_grade"
            :color="item.salary_grade >= SG_CUTOFF ? 'purple' : 'default'"
            size="small"
            variant="tonal"
            label
          >
            SG {{ item.salary_grade }}
          </VChip>
          <VChip v-else color="error" size="small" variant="tonal" label>
            No SG
            <VTooltip activator="parent" location="top" max-width="280">
              No salary grade in HRMIS. PhilHealth is treated as SG 15 and below
              (quarterly) until a grade is set.
            </VTooltip>
          </VChip>
        </template>

        <!-- Actions -->
        <template #item.actions="{ item }">
          <div class="d-flex align-center justify-center gap-1">
            <VTooltip v-if="(item.wage_history_count ?? 0) > 1" location="top">
              <template #activator="{ props }">
                <VBtn
                  v-bind="props"
                  icon
                  size="small"
                  variant="text"
                  color="primary"
                  style="position: relative"
                  @click.stop="openEdit(item)"
                >
                  <VIcon size="18">mdi-pencil-outline</VIcon>
                  <VBadge
                    :content="item.wage_history_count"
                    color="secondary"
                    offset-x="-2"
                    offset-y="-2"
                    style="position: absolute"
                  />
                </VBtn>
              </template>
              <span>{{ item.wage_history_count }} wage history entries</span>
            </VTooltip>
            <VBtn
              v-else-if="item.status === 'Not Set'"
              size="small"
              variant="tonal"
              color="warning"
              prepend-icon="mdi-cash-plus"
              @click.stop="openEdit(item)"
            >
              Set up
            </VBtn>
            <VBtn
              v-else
              icon
              size="small"
              variant="text"
              color="primary"
              @click.stop="openEdit(item)"
            >
              <VIcon size="18">mdi-pencil-outline</VIcon>
            </VBtn>
            <VBtn
              v-if="item.status === 'Set'"
              icon
              size="small"
              variant="text"
              color="error"
              @click.stop="openDeleteConfirm(item)"
            >
              <VIcon size="18">mdi-delete-outline</VIcon>
            </VBtn>
          </div>
        </template>
      </BaseTable>
    </VContainer>

    <!-- ── Edit Modal ── -->
    <BaseModal
      v-model="modalOpen"
      :title="`${editingHistoryId ? 'Edit Wage History Entry' : (isEditing ? 'Add' : 'Set') + ' Deductions'} — ${selectedEmp?.name ?? ''}`"
      width="640"
      :persistent="true"
      :loading="modalLoading || resetLoading"
      :confirm-text="editingHistoryId ? 'Update Entry' : 'Save Deductions'"
      cancel-text="Cancel"
      @confirm="handleSave"
      @cancel="modalOpen = false"
    >
      <VRow dense>
        <!-- ── Employee Info Card ── -->
        <VCol cols="12">
          <VCard variant="tonal" color="default" rounded="lg" flat class="mb-1">
            <VCardText class="py-3 px-4">
              <div class="d-flex align-center gap-3">
                <VAvatar
                  :color="
                    selectedEmp ? avatarColor(selectedEmp.emp_id) : 'primary'
                  "
                  variant="tonal"
                  size="40"
                  rounded="lg"
                >
                  <VImg
                    v-if="selectedEmp && getPhoto(photoUrl(selectedEmp.emp_id))"
                    :src="getPhoto(photoUrl(selectedEmp.emp_id))!"
                    cover
                  />
                  <span v-else class="text-body-2 font-weight-medium">
                    {{ selectedEmp ? initials(selectedEmp.name) : "?" }}
                  </span>
                </VAvatar>
                <div class="flex-grow-1">
                  <div class="text-body-2 font-weight-medium">
                    {{ selectedEmp?.position ?? "—" }}
                  </div>
                  <div class="d-flex align-center gap-2 mt-1">
                    <VChip
                      :color="
                        (selectedEmp?.salary_grade ?? 0) >= SG_CUTOFF
                          ? 'purple'
                          : 'default'
                      "
                      size="x-small"
                      variant="tonal"
                      label
                    >
                      SG {{ selectedEmp?.salary_grade ?? "—" }}
                    </VChip>
                    <span class="text-caption text-medium-emphasis">
                      PhilHealth:
                      {{
                        (selectedEmp?.salary_grade ?? 0) >= SG_CUTOFF
                          ? "5% of wage — monthly"
                          : "Quarterly lump-sum (×3 on Jan/Apr/Jul/Oct)"
                      }}
                    </span>
                  </div>
                </div>
              </div>
            </VCardText>
          </VCard>
        </VCol>

        <!-- ── Government IDs (saved separately — never adds a wage entry) ── -->
        <VCol cols="12">
          <VExpansionPanels variant="accordion" class="mb-1">
            <VExpansionPanel>
              <VExpansionPanelTitle>
                <div class="d-flex align-center gap-2 w-100 pr-2">
                  <VIcon icon="mdi-card-account-details-outline" size="18" />
                  <span class="text-body-2 font-weight-medium">Government IDs</span>
                  <VProgressCircular v-if="govLoading" indeterminate size="14" width="2" />
                  <template v-else>
                    <VChip
                      v-for="f in GOV_ID_FIELDS"
                      :key="f.key"
                      size="x-small"
                      :color="govOriginal[f.key] ? 'success' : undefined"
                      :variant="govOriginal[f.key] ? 'tonal' : 'outlined'"
                      label
                    >
                      <VIcon start size="10">{{ govOriginal[f.key] ? "mdi-check" : "mdi-minus" }}</VIcon>
                      {{ f.label.replace(/ (No\.|MID No\.)$/, "") }}
                    </VChip>
                  </template>
                  <VSpacer />
                  <VChip v-if="govDirty" size="x-small" color="warning" variant="tonal" label>
                    Unsaved
                  </VChip>
                </div>
              </VExpansionPanelTitle>
              <VExpansionPanelText>
                <VRow dense>
                  <VCol v-for="f in GOV_ID_FIELDS" :key="f.key" cols="12" sm="6">
                    <VTextField
                      v-model="govForm[f.key]"
                      :label="f.label"
                      :placeholder="f.placeholder"
                      variant="outlined"
                      density="compact"
                      class="font-monospace"
                      :error-messages="govErrors[f.key]"
                      :disabled="govLoading"
                      :hint="`${f.digits.join(' or ')} digits`"
                      persistent-hint
                      clearable
                      @update:model-value="govErrors[f.key] = undefined"
                    />
                  </VCol>
                  <VCol cols="12" class="d-flex align-center justify-space-between flex-wrap gap-2">
                    <span class="text-caption text-medium-emphasis">
                      Saved to the employee's HRMIS record (same fields as their PDS).
                    </span>
                    <VBtn
                      size="small"
                      color="primary"
                      variant="tonal"
                      prepend-icon="mdi-content-save-outline"
                      :disabled="!govDirty || govLoading"
                      :loading="govSaving"
                      @click="saveGovIds"
                    >
                      Save IDs
                    </VBtn>
                  </VCol>
                </VRow>
              </VExpansionPanelText>
            </VExpansionPanel>
          </VExpansionPanels>
        </VCol>

        <!-- ── Wage History (collapsible) ── -->
        <VCol v-if="isEditing" cols="12">
          <VExpansionPanels variant="accordion" class="mb-1">
            <VExpansionPanel>
              <VExpansionPanelTitle>
                <div class="d-flex align-center gap-2">
                  <VIcon icon="mdi-history" size="18" />
                  <span class="text-body-2 font-weight-medium"
                    >Wage History</span
                  >
                  <VChip size="x-small" variant="tonal" color="primary">{{
                    historyRows.length
                  }}</VChip>
                </div>
              </VExpansionPanelTitle>
              <VExpansionPanelText>
                <VProgressLinear
                  v-if="historyLoading"
                  indeterminate
                  color="primary"
                  class="mb-2"
                />
                <div
                  v-else-if="!historyRows.length"
                  class="text-center text-body-2 text-medium-emphasis py-3"
                >
                  No wage history entries yet.
                </div>
                <div v-else class="d-flex flex-column">
                  <div
                    v-for="(row, i) in historyRows"
                    :key="row.id"
                    class="d-flex align-start gap-3 py-2 px-2 rounded"
                    :class="{
                      'border-t': i > 0,
                      'bg-primary-lighten-5': editingHistoryId === row.id,
                    }"
                  >
                    <VChip
                      :color="HISTORY_STATUS_META[historyStatus(row)].color"
                      :variant="historyStatus(row) === 'past' ? 'outlined' : 'tonal'"
                      size="x-small"
                      label
                      class="mt-1 flex-shrink-0"
                      style="min-width: 70px; justify-content: center"
                    >
                      {{ HISTORY_STATUS_META[historyStatus(row)].label }}
                    </VChip>
                    <div class="flex-grow-1" style="min-width: 0">
                      <div class="d-flex align-baseline flex-wrap gap-x-3">
                        <span class="text-body-2 font-weight-medium">
                          {{ fmtEffective(row.effective_date) }}
                        </span>
                        <span class="text-body-2">
                          {{ fmt(Number(row.wage)) }}
                          <span class="text-medium-emphasis">
                            + {{ fmt(Number(row.premium)) }}
                            ({{ Math.round(Number(row.premium_percent) * 100) }}%)
                          </span>
                        </span>
                      </div>
                      <div class="d-flex flex-wrap gap-1 mt-1">
                        <VChip size="x-small" variant="tonal" label>
                          PhilHealth
                          {{ Number(row.philhealth) > 0 ? fmt(Number(row.philhealth)) : "opted out" }}
                        </VChip>
                        <VChip size="x-small" variant="tonal" label>
                          Pag-IBIG {{ fmt(Number(row.pag_ibig)) }}
                        </VChip>
                        <VChip size="x-small" variant="tonal" label>
                          SSS {{ Number(row.sss) > 0 ? fmt(Number(row.sss)) : "opted out" }}
                        </VChip>
                        <VChip size="x-small" variant="tonal" label>
                          EWT {{ Number(row.ewt_rate) }}%
                        </VChip>
                      </div>
                    </div>
                    <VMenu location="bottom end">
                      <template #activator="{ props }">
                        <VBtn
                          icon
                          size="x-small"
                          variant="text"
                          v-bind="props"
                          :loading="historyDeleteLoading && selectedHistoryRow?.id === row.id"
                        >
                          <VIcon size="18">mdi-dots-vertical</VIcon>
                        </VBtn>
                      </template>
                      <VList density="compact">
                        <VListItem @click="startEditHistoryRow(row)">
                          <template #prepend>
                            <VIcon size="16" class="mr-2">mdi-pencil-outline</VIcon>
                          </template>
                          <VListItemTitle class="text-body-2">Correct this entry</VListItemTitle>
                          <VListItemSubtitle class="text-caption">
                            Fix a typo — doesn't add a new rate
                          </VListItemSubtitle>
                        </VListItem>
                        <VListItem @click="openHistoryDeleteConfirm(row)">
                          <template #prepend>
                            <VIcon size="16" color="error" class="mr-2">mdi-delete-outline</VIcon>
                          </template>
                          <VListItemTitle class="text-body-2 text-error">Delete entry</VListItemTitle>
                        </VListItem>
                      </VList>
                    </VMenu>
                  </div>
                </div>
              </VExpansionPanelText>
            </VExpansionPanel>
          </VExpansionPanels>
        </VCol>

        <VCol v-if="editingHistoryId" cols="12">
          <VAlert
            type="warning"
            variant="tonal"
            density="compact"
            icon="mdi-pencil-outline"
            class="mb-1"
          >
            <div class="d-flex align-center justify-space-between flex-wrap gap-2">
              <span class="text-body-2">
                Correcting the entry for
                <strong>{{ fmtEffective(editingOriginalRow?.effective_date) }}</strong>.
                No new rate is added.
              </span>
              <VBtn
                size="small"
                variant="text"
                color="warning"
                prepend-icon="mdi-close"
                @click="resetToAddMode"
              >
                Cancel correction
              </VBtn>
            </div>
          </VAlert>
        </VCol>

        <!-- HRMIS pre-fill notice -->
        <VCol v-if="selectedEmp?.has_hrmis_wage && !isEditing" cols="12">
          <VAlert
            type="info"
            variant="tonal"
            density="compact"
            icon="mdi-database-sync-outline"
            class="mb-1"
          >
            <span class="text-body-2">
              Wage pre-filled from HRMIS (<strong>{{
                fmt(selectedEmp.hrmis_wage!)
              }}</strong
              >). Saving will also update the HRMIS record.
            </span>
          </VAlert>
        </VCol>

        <!-- ── Takes effect ── -->
        <VCol cols="12" class="mt-2">
          <p
            class="text-caption text-medium-emphasis font-weight-medium text-uppercase mb-0"
          >
            {{ editingHistoryId ? "Entry Takes Effect" : isEditing ? "New Rate — Takes Effect" : "Takes Effect" }}
          </p>
          <VDivider class="mt-1 mb-3" />
        </VCol>

        <VCol cols="7" sm="4">
          <VSelect
            v-model="effMonth"
            label="Month"
            :items="MONTH_OPTIONS"
            item-title="title"
            item-value="value"
            variant="outlined"
            density="compact"
            prepend-inner-icon="mdi-calendar-month-outline"
            :error-messages="formErrors.effective_date"
            hide-details="auto"
          />
        </VCol>
        <VCol cols="5" sm="3">
          <VSelect
            v-model="effYear"
            label="Year"
            :items="effYearOptions"
            variant="outlined"
            density="compact"
            hide-details
          />
        </VCol>
        <VCol cols="12" sm="5" class="d-flex align-center">
          <span class="text-caption text-medium-emphasis">
            Payroll uses this rate from <strong>{{ effectiveLabel }}</strong>
            until the next entry.
          </span>
        </VCol>

        <!-- Same-month duplicate -->
        <VCol v-if="sameMonthRow" cols="12">
          <VAlert type="warning" variant="tonal" density="compact" icon="mdi-content-duplicate">
            <div class="d-flex align-center justify-space-between flex-wrap gap-2">
              <span class="text-body-2">
                There's already an entry for
                <strong>{{ fmtEffective(sameMonthRow.effective_date) }}</strong>.
                Saving adds a second one; the newer entry wins.
              </span>
              <VBtn
                v-if="!editingHistoryId"
                size="small"
                variant="text"
                color="warning"
                @click="startEditHistoryRow(sameMonthRow!)"
              >
                Correct that entry instead
              </VBtn>
            </div>
          </VAlert>
        </VCol>

        <!-- Runs that already include this employee for the affected months -->
        <VCol v-if="affectedRuns.length" cols="12">
          <VAlert type="info" variant="tonal" density="compact" icon="mdi-file-document-alert-outline">
            <div class="text-body-2">
              <div v-if="affectedDraft.length">
                <strong>Draft runs to recompute:</strong>
                {{ affectedDraft.map(runLabel).join(", ") }}.
                They include this employee at the old rate. Open each run and recompute after saving.
              </div>
              <div v-if="affectedFinalized.length" :class="{ 'mt-1': affectedDraft.length }">
                <strong>Finalized runs (won't change):</strong>
                {{ affectedFinalized.map(runLabel).join(", ") }}.
                Revert a run first if its figures must change.
              </div>
            </div>
          </VAlert>
        </VCol>

        <!-- ── Wage & Premium ── -->
        <VCol cols="12" class="mt-2">
          <p
            class="text-caption text-medium-emphasis font-weight-medium text-uppercase mb-0"
          >
            Monthly Wage & Premium
          </p>
          <VDivider class="mt-1 mb-3" />
        </VCol>

        <VCol cols="12" sm="5">
          <VTextField
            v-model.number="form.wage"
            label="Monthly Wage"
            type="number"
            prefix="₱"
            variant="outlined"
            density="compact"
            prepend-inner-icon="mdi-cash-outline"
            :error-messages="formErrors.wage"
            hint="Employee's monthly wage."
            persistent-hint
            min="0.01"
          />
        </VCol>

        <VCol cols="12" sm="3">
          <VSelect
            v-model="form.premium_percent"
            label="Premium Rate"
            :items="PREMIUM_OPTIONS"
            item-title="title"
            item-value="value"
            variant="outlined"
            density="compact"
            prepend-inner-icon="mdi-percent-outline"
            :error-messages="formErrors.premium_percent"
            hint="Per employee contract."
            persistent-hint
          />
        </VCol>

        <VCol cols="12" sm="4">
          <VTextField
            :model-value="fmt(computedPremium)"
            label="Premium Amount"
            variant="outlined"
            density="compact"
            prepend-inner-icon="mdi-calculator-variant-outline"
            hint="Auto-computed."
            persistent-hint
            readonly
          />
        </VCol>

        <!-- ── Government Contributions ── -->
        <VCol cols="12" class="mt-2">
          <p
            class="text-caption text-medium-emphasis font-weight-medium text-uppercase mb-0"
          >
            Government Contributions
          </p>
          <VDivider class="mt-1 mb-3" />
        </VCol>

        <VCol cols="12" sm="4">
          <VCard
            :variant="philhealthOptIn ? 'tonal' : 'outlined'"
            :color="philhealthOptIn ? 'primary' : undefined"
            rounded="lg"
            flat
          >
            <VCardText class="pa-3">
              <div class="d-flex align-center justify-space-between mb-1">
                <div class="d-flex align-center gap-2">
                  <VIcon
                    icon="mdi-hospital-box-outline"
                    size="16"
                    :color="philhealthOptIn ? 'primary' : 'medium-emphasis'"
                  />
                  <span class="text-body-2 font-weight-medium">PhilHealth</span>
                </div>

                <VSwitch
                  v-model="philhealthOptIn"
                  color="primary"
                  density="compact"
                  hide-details
                  inset
                  @update:model-value="
                    (val) => {
                      if (!val) {
                        form.philhealth = 0;
                      } else if (Number(form.philhealth) === 0) {
                        form.philhealth = philhealthMin;
                      }
                    }
                  "
                />
              </div>

              <VTextField
                v-if="philhealthOptIn"
                v-model.number="form.philhealth"
                label="PhilHealth Amount"
                type="number"
                prefix="₱"
                variant="outlined"
                density="compact"
                prepend-inner-icon="mdi-hospital-box-outline"
                :error-messages="formErrors.philhealth"
                :hint="philhealthHint"
                persistent-hint
                :min="philhealthMin"
                :readonly="(selectedEmp?.salary_grade ?? 0) >= SG_CUTOFF"
                class="mt-2"
              />

              <p v-else class="text-caption text-medium-emphasis mb-0">
                Opted out — recorded as ₱0.
              </p>
            </VCardText>
          </VCard>
        </VCol>

        <VCol cols="12" sm="4">
          <VTextField
            v-model.number="form.pag_ibig"
            label="Pag-IBIG"
            type="number"
            prefix="₱"
            variant="outlined"
            density="compact"
            prepend-inner-icon="mdi-home-outline"
            :error-messages="formErrors.pag_ibig"
            :hint="`Min: ${fmt(PAGIBIG_MIN)}/month (mandatory)`"
            persistent-hint
            :min="PAGIBIG_MIN"
          />
        </VCol>

        <!-- SSS toggle + field -->
        <VCol cols="12" sm="4">
          <VCard
            :variant="sssOptIn ? 'tonal' : 'outlined'"
            :color="sssOptIn ? 'primary' : undefined"
            rounded="lg"
            flat
          >
            <VCardText class="pa-3">
              <div class="d-flex align-center justify-space-between mb-1">
                <div class="d-flex align-center gap-2">
                  <VIcon
                    icon="mdi-shield-check-outline"
                    size="16"
                    :color="sssOptIn ? 'primary' : 'medium-emphasis'"
                  />
                  <span class="text-body-2 font-weight-medium">SSS</span>
                </div>
                <VSwitch
                  v-model="sssOptIn"
                  color="primary"
                  density="compact"
                  hide-details
                  inset
                  @update:model-value="
                    (val) => {
                      if (!val) form.sss = 0;
                      else if (form.sss === 0) form.sss = SSS_MIN;
                    }
                  "
                />
              </div>
              <VTextField
                v-if="sssOptIn"
                v-model.number="form.sss"
                label="SSS Amount"
                type="number"
                prefix="₱"
                variant="outlined"
                density="compact"
                :error-messages="formErrors.sss"
                :hint="`Min: ${fmt(SSS_MIN)}/month`"
                persistent-hint
                :min="SSS_MIN"
                class="mt-2"
              />
              <p v-else class="text-caption text-medium-emphasis mb-0">
                Opted out — recorded as ₱0.
              </p>
            </VCardText>
          </VCard>
        </VCol>

        <!-- ── EWT ── -->
        <VCol cols="12" class="mt-2">
          <p
            class="text-caption text-medium-emphasis font-weight-medium text-uppercase mb-0"
          >
            Expanded Withholding Tax (EWT)
          </p>
          <VDivider class="mt-1 mb-3" />
        </VCol>

        <VCol cols="12" sm="5">
          <VTextField
            v-model.number="form.ewt_rate"
            label="EWT Rate"
            type="number"
            suffix="%"
            variant="outlined"
            density="compact"
            prepend-inner-icon="mdi-percent-outline"
            :error-messages="formErrors.ewt_rate"
            hint="Default 5%. Applied after ₱250,000 annual gross."
            persistent-hint
            min="0"
            max="100"
            step="0.01"
          />
        </VCol>

        <VCol cols="12" sm="7" class="d-flex align-center">
          <VAlert
            type="info"
            variant="tonal"
            density="compact"
            icon="mdi-information-outline"
            class="text-body-2 w-100"
          >
            EWT applies only after cumulative annual gross exceeds
            <strong>₱250,000</strong>. Only the excess is taxed in the crossing
            month.
          </VAlert>
        </VCol>

        <!-- ── What changes vs. the rate it replaces ── -->
        <VCol v-if="baselineRow" cols="12" class="mt-2">
          <VCard variant="outlined" rounded="lg">
            <VCardText class="py-3">
              <p
                class="text-caption text-medium-emphasis font-weight-medium text-uppercase mb-2"
              >
                {{ editingHistoryId ? "Correction" : "Changes from" }}
                {{ editingHistoryId ? "" : fmtEffective(baselineRow.effective_date) + " rate" }}
              </p>
              <div v-if="!rateChanges.length" class="text-body-2 text-medium-emphasis">
                No changes yet. Same values as the current entry.
              </div>
              <div
                v-for="c in rateChanges"
                :key="c.label"
                class="d-flex align-center flex-wrap gap-2 text-body-2 py-1"
              >
                <span class="text-medium-emphasis" style="min-width: 110px">{{ c.label }}</span>
                <span class="text-decoration-line-through text-medium-emphasis">{{ c.from }}</span>
                <VIcon size="14">mdi-arrow-right</VIcon>
                <strong>{{ c.to }}</strong>
                <VChip
                  v-if="c.delta"
                  size="x-small"
                  :color="c.delta.startsWith('+') ? 'success' : 'error'"
                  variant="tonal"
                  label
                >
                  {{ c.delta }}
                </VChip>
              </div>
            </VCardText>
          </VCard>
        </VCol>

        <!-- ── Preview ── -->
        <VCol v-if="preview" cols="12" class="mt-2">
          <VCard variant="tonal" color="success" rounded="lg" flat>
            <VCardText class="py-3">
              <p
                class="text-caption text-medium-emphasis font-weight-medium text-uppercase mb-3"
              >
                Estimated Monthly Summary
              </p>
              <VRow dense>
                <VCol cols="6" sm="3">
                  <div class="text-caption text-medium-emphasis">Wage</div>
                  <div class="text-body-1 font-weight-bold">
                    {{ fmt(form.wage) }}
                  </div>
                </VCol>
                <VCol cols="6" sm="3">
                  <div class="text-caption text-medium-emphasis">Premium</div>
                  <div class="text-body-1 font-weight-bold">
                    {{ preview.premium }}
                  </div>
                </VCol>
                <VCol cols="6" sm="3">
                  <div class="text-caption text-medium-emphasis">Gross Pay</div>
                  <div class="text-body-1 font-weight-bold text-primary">
                    {{ preview.gross }}
                  </div>
                </VCol>
                <VCol cols="6" sm="3">
                  <div class="text-caption text-medium-emphasis">
                    Total Deductions
                  </div>
                  <div class="text-body-1 font-weight-bold text-error">
                    {{ preview.totalDeductions }}
                  </div>
                </VCol>
              </VRow>
              <VDivider class="my-2" />
              <div
                class="d-flex align-center justify-space-between flex-wrap gap-2"
              >
                <div>
                  <div class="text-caption text-medium-emphasis">
                    Est. Net Pay (excl. EWT)
                  </div>
                  <div class="text-h6 font-weight-bold text-success">
                    {{ preview.estimatedNet }}
                  </div>
                </div>
                <div class="text-caption text-medium-emphasis text-right">
                  <div>
                    <VIcon
                      icon="mdi-information-outline"
                      size="12"
                      class="mr-1"
                    />EWT computed per payroll period, not included here.
                  </div>
                  <div class="mt-1">
                    <VIcon
                      icon="mdi-alert-circle-outline"
                      size="12"
                      class="mr-1"
                    />Lates and absences not reflected in this estimate.
                  </div>
                </div>
              </div>
            </VCardText>
          </VCard>
        </VCol>

        <!-- Clear current deductions (moved out of the top banner) -->
        <VCol v-if="isEditing && !editingHistoryId" cols="12" class="d-flex justify-end mt-1">
          <VBtn
            size="small"
            variant="text"
            color="error"
            prepend-icon="mdi-delete-outline"
            :loading="resetLoading"
            @click="confirmResetDialog = true"
          >
            Clear current deductions…
          </VBtn>
        </VCol>
      </VRow>
    </BaseModal>

    <!-- ── Import Government IDs ── -->
    <GovIdImportDialog v-model="importOpen" @imported="fetchEmployees" />

    <!-- ── Save Confirmation Dialog ── -->
    <VDialog v-model="confirmSaveDialog" max-width="420" persistent>
      <VCard rounded="lg">
        <VCardText class="pa-6">
          <div class="d-flex align-center gap-3 mb-4">
            <VAvatar color="primary" variant="tonal" size="44" rounded="lg">
              <VIcon icon="mdi-content-save-outline" size="22" />
            </VAvatar>
            <div>
              <div class="text-body-1 font-weight-medium">
                {{ isEditing ? "Save New Rate?" : "Save Deductions?" }}
              </div>
              <div class="text-caption text-medium-emphasis">
                {{ selectedEmp?.name }}
              </div>
            </div>
          </div>
          <p class="text-body-2 text-medium-emphasis mb-0">
            <span v-if="isEditing">
              This adds a
              <strong class="text-high-emphasis">new rate</strong> for
              <strong class="text-high-emphasis">{{ selectedEmp?.name }}</strong
              >, effective
              <strong class="text-high-emphasis">{{ effectiveLabel }}</strong>.
              Earlier entries are kept as history.
              <span v-if="rateChanges.length" class="d-block mt-2">
                <span v-for="c in rateChanges" :key="c.label" class="d-block">
                  • {{ c.label }}: {{ c.from }} → <strong class="text-high-emphasis">{{ c.to }}</strong>
                  <span v-if="c.delta"> ({{ c.delta }})</span>
                </span>
              </span>
              <span v-if="affectedDraft.length" class="d-block mt-2 text-warning">
                Recompute after saving: {{ affectedDraft.map(runLabel).join(", ") }}.
              </span>
            </span>
            <span v-else>
              Save deductions for
              <strong class="text-high-emphasis">{{ selectedEmp?.name }}</strong
              >? You can edit or clear them later.
            </span>
          </p>
        </VCardText>
        <VDivider />
        <VCardActions class="justify-end pa-4 gap-2">
          <VBtn variant="text" @click="confirmSaveDialog = false">Cancel</VBtn>
          <VBtn
            color="primary"
            variant="tonal"
            :loading="modalLoading"
            @click="executeSave"
          >
            <VIcon start size="16">mdi-content-save-outline</VIcon>
            Yes, Save
          </VBtn>
        </VCardActions>
      </VCard>
    </VDialog>

    <!-- ── History Edit Confirmation Dialog ── -->
    <VDialog v-model="confirmHistoryEditDialog" max-width="440" persistent>
      <VCard rounded="lg">
        <VCardText class="pa-6">
          <div class="d-flex align-center gap-3 mb-4">
            <VAvatar color="warning" variant="tonal" size="44" rounded="lg">
              <VIcon icon="mdi-alert-outline" size="22" />
            </VAvatar>
            <div>
              <div class="text-body-1 font-weight-medium">
                Edit Wage History Entry?
              </div>
              <div class="text-caption text-medium-emphasis">
                {{ selectedEmp?.name }}
              </div>
            </div>
          </div>
          <p class="text-body-2 text-medium-emphasis mb-0">
            You are editing an
            <strong class="text-high-emphasis">existing</strong> wage history
            entry effective
            <strong class="text-high-emphasis">{{ form.effective_date }}</strong
            >. If any payroll runs already used this rate, their computed
            figures may no longer match this record. This does not automatically
            recompute finalized runs.
          </p>
        </VCardText>
        <VDivider />
        <VCardActions class="justify-end pa-4 gap-2">
          <VBtn variant="text" @click="confirmHistoryEditDialog = false"
            >Cancel</VBtn
          >
          <VBtn
            color="warning"
            variant="tonal"
            :loading="modalLoading"
            @click="executeUpdateHistoryRow"
          >
            <VIcon start size="16">mdi-content-save-outline</VIcon>
            Yes, Update Entry
          </VBtn>
        </VCardActions>
      </VCard>
    </VDialog>

    <!-- ── History Delete Confirmation Dialog ── -->
    <VDialog v-model="confirmHistoryDeleteDialog" max-width="420" persistent>
      <VCard rounded="lg">
        <VCardText class="pa-6">
          <div class="d-flex align-center gap-3 mb-4">
            <VAvatar color="error" variant="tonal" size="44" rounded="lg">
              <VIcon icon="mdi-delete-outline" size="22" />
            </VAvatar>
            <div>
              <div class="text-body-1 font-weight-medium">
                Delete Wage History Entry?
              </div>
              <div class="text-caption text-medium-emphasis">
                This action cannot be undone.
              </div>
            </div>
          </div>
          <p class="text-body-2 text-medium-emphasis mb-0">
            Delete the entry effective
            <strong class="text-high-emphasis">{{
              fmtDate(selectedHistoryRow?.effective_date)
            }}</strong>
            for
            <strong class="text-high-emphasis">{{ selectedEmp?.name }}</strong
            >?
            <span v-if="historyRows.length === 1">
              This is the
              <strong class="text-error">only remaining entry</strong> —
              deleting it will also clear this employee's current wage record
              and HRMIS basic salary.
            </span>
          </p>
        </VCardText>
        <VDivider />
        <VCardActions class="justify-end pa-4 gap-2">
          <VBtn variant="text" @click="confirmHistoryDeleteDialog = false"
            >Cancel</VBtn
          >
          <VBtn
            color="error"
            variant="tonal"
            :loading="historyDeleteLoading"
            @click="executeDeleteHistoryRow"
          >
            <VIcon start size="16">mdi-delete-outline</VIcon>
            Yes, Delete
          </VBtn>
        </VCardActions>
      </VCard>
    </VDialog>

    <!-- ── Reset Confirmation Dialog ── -->
    <VDialog v-model="confirmResetDialog" max-width="420" persistent>
      <VCard rounded="lg">
        <VCardText class="pa-6">
          <div class="d-flex align-center gap-3 mb-4">
            <VAvatar color="error" variant="tonal" size="44" rounded="lg">
              <VIcon icon="mdi-delete-outline" size="22" />
            </VAvatar>
            <div>
              <div class="text-body-1 font-weight-medium">
                Clear Deductions?
              </div>
              <div class="text-caption text-medium-emphasis">
                This action cannot be undone.
              </div>
            </div>
          </div>
          <p class="text-body-2 text-medium-emphasis mb-0">
            This will
            <strong class="text-high-emphasis">permanently delete</strong> all
            deduction records for
            <strong class="text-high-emphasis">{{ selectedEmp?.name }}</strong
            >, including wage, premium, PhilHealth, Pag-IBIG, SSS, and EWT rate.
          </p>
        </VCardText>
        <VDivider />
        <VCardActions class="justify-end pa-4 gap-2">
          <VBtn variant="text" @click="confirmResetDialog = false">Cancel</VBtn>
          <VBtn
            color="error"
            variant="tonal"
            :loading="resetLoading"
            @click="executeReset"
          >
            <VIcon start size="16">mdi-delete-outline</VIcon>
            Yes, Clear Deductions
          </VBtn>
        </VCardActions>
      </VCard>
    </VDialog>

    <!-- ── Export Dialog ── -->
    <VDialog v-model="exportDialog" max-width="460" persistent>
      <VCard rounded="lg">
        <VCardText class="pa-6">
          <div class="d-flex align-center gap-3 mb-4">
            <VAvatar
              :color="exportFormat === 'excel' ? 'success' : 'error'"
              variant="tonal"
              size="44"
              rounded="lg"
            >
              <VIcon
                :icon="
                  exportFormat === 'excel'
                    ? 'mdi-microsoft-excel'
                    : 'mdi-file-pdf-box'
                "
                size="22"
              />
            </VAvatar>
            <div>
              <div class="text-body-1 font-weight-medium">
                Export {{ exportFormat === "excel" ? "Excel" : "PDF" }} Report
              </div>
              <div class="text-caption text-medium-emphasis">
                Government Remittances Summary
              </div>
            </div>
          </div>

          <VAlert
            type="info"
            variant="tonal"
            density="compact"
            icon="mdi-information-outline"
            class="mb-4"
          >
            Select a payroll run to export only its batch employees and use it
            as the
            <strong>period label</strong>. Leave blank to export all employees
            with deductions set.
          </VAlert>

          <VSelect
            v-model="selectedRunId"
            label="Payroll Run (Period)"
            :items="runOptions"
            item-title="title"
            item-value="value"
            variant="outlined"
            density="compact"
            prepend-inner-icon="mdi-calendar-month-outline"
            :loading="batchesLoading"
            clearable
            hide-details
            :no-data-text="
              batchesLoading ? 'Loading...' : 'No payroll runs found'
            "
          >
            <template #item="{ props, item }">
              <VListItem v-bind="props" :title="item.raw.title">
                <template #title>
                  <div class="d-flex align-center justify-space-between gap-2">
                    <span class="text-body-2 font-weight-medium">{{
                      item.raw.title
                    }}</span>
                  </div>
                </template>
                <template #subtitle>
                  <span class="text-caption text-medium-emphasis">{{
                    item.raw.subtitle
                  }}</span>
                </template>
              </VListItem>
            </template>
            <template #selection="{ item }">
              <div
                class="d-flex flex-column"
                style="line-height: 1.3; padding: 4px 0"
              >
                <span class="text-body-2 font-weight-medium">{{
                  item.raw.title
                }}</span>
                <span class="text-caption text-medium-emphasis">{{
                  item.raw.subtitle
                }}</span>
              </div>
            </template>
          </VSelect>

          <p
            v-if="selectedRun"
            class="text-caption text-medium-emphasis mt-3 mb-0"
          >
            <VIcon icon="mdi-account-group-outline" size="13" class="mr-1" />
            Exports only employees in this run's batch. Period label:
            <strong>{{ exportPeriodLabel }}</strong>
          </p>
          <p v-else class="text-caption text-medium-emphasis mt-3 mb-0">
            <VIcon icon="mdi-information-outline" size="13" class="mr-1" />
            No run selected — exports all employees with deductions set.
          </p>
        </VCardText>

        <VDivider />
        <VCardActions class="justify-end pa-4 gap-2">
          <VBtn
            variant="text"
            :disabled="exportLoading"
            @click="exportDialog = false"
            >Cancel</VBtn
          >
          <VBtn
            :color="exportFormat === 'excel' ? 'success' : 'error'"
            variant="tonal"
            :prepend-icon="
              exportFormat === 'excel' ? 'mdi-download' : 'mdi-file-pdf-box'
            "
            :loading="exportLoading"
            @click="handleExport"
          >
            {{ exportFormat === "excel" ? "Download Excel" : "Open PDF" }}
          </VBtn>
        </VCardActions>
      </VCard>
    </VDialog>

    <!-- ── Alert ── -->
    <BaseAlert
      v-model="alertVisible"
      :message="alertMessage"
      :type="alertType"
      :timeout="3500"
    />
  </div>
</template>

<style scoped>
/* Freeze Employee column */
:deep(.v-data-table__td:nth-child(1)),
:deep(.v-data-table__th:nth-child(1)) {
  position: sticky;
  left: 0;
  z-index: 2;
  background: rgb(var(--v-theme-surface));
  border-right: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
}
</style>
