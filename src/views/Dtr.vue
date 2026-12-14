<script setup lang="ts">
import BaseAlert from "@/components/base/BaseAlert.vue";
import BaseModal from "@/components/base/BaseModal.vue";
import BaseTable from "@/components/base/BaseTable.vue";
import SetFlexiModal from "@/components/dtr/SetFlexiModal.vue";
import { useDtrTour } from "@/composable/useDtrTour";
import realtime from "@/plugins/realtime";
import { useUserStore } from "@/stores/user";
import axios from "@axios";
import { onUnmounted } from "vue";
import { useTheme } from "vuetify";

/* ─────────────────────────────────────────
   TYPES
───────────────────────────────────────── */
interface DeviceStatus {
  floor: string;
  ip: string;
  port: number;
  status: "connected" | "disconnected" | "error";
  message: string;
}

interface Employee {
  id: number;
  full_name: string;
  position: string | null;
  division_id: number | null;
  section_id: number | null;
  division: string | null;
  section: string | null;
  emp_type: string | null;
  emp_status: number | null;
  is_flexi: boolean;
  current_period_status: "not_saved" | "saved" | "overridden";
  last_saved: {
    month: number;
    year: number;
    label: string;
    date: string | null;
  } | null;
}

interface CurrentPeriod {
  month: number;
  year: number;
  label: string;
}

interface AttendanceDay {
  date: number;
  full_date: string;
  id_in_am: string | number;
  in_am: string;
  id_out_am: string | number;
  out_am: string;
  id_in_pm: string | number;
  in_pm: string;
  id_out_pm: string | number;
  out_pm: string;
  total_hours: number;
  is_late_am: boolean;
  late_minutes_am: number;
  is_late_pm: boolean;
  late_minutes_pm: number;
  total_late_minutes: number;
  is_absent_penalty: boolean;
  is_absent: boolean;
  entry_count: number;
  is_half_day_absent: boolean;
  undertime_minutes_am: number;
  undertime_minutes_pm: number;
  total_undertime_minutes: number;
  // Calendar flags
  is_holiday: boolean;
  holiday_type: "regular" | "special" | null;
  holiday_label: string | null;
  is_suspension: boolean;
  suspension_label: string | null;
  // Schedule fields returned by the backend
  is_rest_day: boolean; // CMP rest day — Friday by default, per section/employee rule otherwise
  rest_day_dow?: number; // ISO weekday of this employee's CMP rest day (1 = Mon … 5 = Fri)
  is_contract_break: boolean;
  contract_break_label: string | null;
  contract_break_resumption: string | null;
  contract_break_is_custom: boolean | null;
  schedule_type: "compressed" | "standard" | null;
  am_official_time: string | null;
  pm_official_time: string | null;
  has_pass_slip: boolean;
  pass_slips: PassSlipEntry[];
  has_rpo: boolean;
  rpo_entries: RpoEntry[];
  is_rpo_excused: boolean;
  rpo_excused_value: number; //1=full day, 0.5=half day
  has_missing_punches: boolean;
  missing_punch_slots: string[];
  is_welness_day: boolean;
  wellness_entry: WellnessEntry | null;
  is_wellness_day_excused: boolean;
}

interface PassSlipEntry {
  id: number;
  request_time_out: string;
  actual_time: string | null;
  estimated_arrival: string | null;
  reason: string | null;
  label: string;
  nature_business: string | null;
  minutes: number;
}

interface WeeklyAttendanceDay {
  date: string;
  schedule_type: "compressed" | "standard";
  required_hours: number;
  rendered_hours: number;
  credited_hours: number;
  is_complete: boolean;
}

interface WeeklyAttendance {
  week: number;
  week_start: string;
  week_end: string;
  schedule_type: "compressed" | "standard";
  required_weekly_hours: number;
  rendered_weekly_hours: number;
  is_complete_week: boolean;
  days: WeeklyAttendanceDay[];
}

interface DtrData {
  attendance: Record<string, AttendanceDay>;
  total_rendered_hours: number;
  total_late_minutes: number;
  total_late_hours: number;
  total_absent_days: number;
  total_rpo_excused_days: number;
  total_wellness_excused_days: number;
  total_undertime_minutes: number;
  total_undertime_hours: number;
  regdays: number;
  weekends: number;
  total_holidays: number;
  total_suspensions: number;
  monthno: number;
  month: string;
  year: number;
  period_start: string;
  period_end: string;
  period_type: "full_month" | "dec_first_half" | "dec_second_half_merged";
  period_label: string;
  carried_over_absent_days: number;
  carried_over_late_minutes: number;
  carried_over_undertime_minutes: number;
  current_period_absent_days: number;
  current_period_late_minutes: number;
  current_period_undertime_minutes: number;
  weekly_attendance: WeeklyAttendance[];
}

// Enriched row with display-only computed fields
interface AttendanceRow extends AttendanceDay {
  day: number;
  fullDate: string;
  monthShort: string;
  dayName: string;
  isWeekend: boolean;
  isSaturday: boolean;
  isSunday: boolean;
  isFriday: boolean;
}

// Calendar-only preview shown in the Save DTR confirmation dialog
interface PeriodSummary {
  regdays: number;
  total_holidays: number;
  total_suspensions: number;
  already_saved: boolean; // everyone in scope saved
  scope_total: number;
  scope_saved: number;
  scope_unsaved: number;
}

interface RpoEntry {
  id: number;
  rpo_number: string | null;
  remarks: string | null;
  day_type: "whole" | "half_am" | "half_pm";
  date_from: string;
  date_to: string;
  date_from_label: string;
  date_to_label: string;
}

interface WellnessEntry {
  id: number;
  days: number;
  date_from: string;
  date_to: string;
  date_from_label: string;
  date_to_label: string;
}

type AlertType = "success" | "error" | "warning" | "info";

/* ─────────────────────────────────────────
   CONSTANTS
───────────────────────────────────────── */
const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const SLOT_LABELS: Record<string, string> = {
  in_am: "AM IN",
  out_am: "AM OUT",
  in_pm: "PM IN",
  out_pm: "PM OUT",
};
const MONTH_SHORT_NAMES = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

const TABLE_HEADERS = [
  { title: "Employee", key: "full_name", sortable: true },
  { title: "Position", key: "position", sortable: true },
  { title: "Division", key: "division", sortable: true },
  { title: "Section", key: "section", sortable: true },
  { title: "DTR Status", key: "current_period_status", sortable: true },
  {
    title: "Actions",
    key: "actions",
    sortable: false,
    align: "center" as const,
  },
];

const MONTH_ITEMS = [
  { title: "January", value: 1 },
  { title: "February", value: 2 },
  { title: "March", value: 3 },
  { title: "April", value: 4 },
  { title: "May", value: 5 },
  { title: "June", value: 6 },
  { title: "July", value: 7 },
  { title: "August", value: 8 },
  { title: "September", value: 9 },
  { title: "October", value: 10 },
  { title: "November", value: 11 },
  { title: "December", value: 12 },
];

const currentYear = new Date().getFullYear();
const YEAR_ITEMS = Array.from({ length: 5 }, (_, i) => currentYear - i);

/* ─────────────────────────────────────────
   STATE
───────────────────────────────────────── */
const employees = ref<Employee[]>([]);
const deviceStatus = ref<DeviceStatus[]>([]);
const loading = ref(false);
const currentPeriod = ref<CurrentPeriod | null>(null);

const modalOpen = ref(false);
const modalLoading = ref(false);
const selectedEmp = ref<Employee | null>(null);
const selectedMonth = ref<number>(new Date().getMonth() + 1);
const selectedYear = ref<number>(currentYear);
const dtrData = ref<DtrData | null>(null);

// ── Save DTR state ──────────────────────────────────────────────────
const savingDtr = ref(false);
const confirmSaveOpen = ref(false);
const confirmOverrideOpen = ref(false);
const savingElapsedSecs = ref(0);
let savingTimer: ReturnType<typeof setInterval> | null = null;

// ── Cooldown after a successful save/override ───────────────────────
const DTR_COOLDOWN_MS = 3 * 60_000; //3 minutes
const DTR_COOLDOWN_STORAGE_KEY = "dtr_save_cooldown_until";

const cooldownActive = ref(false);
const cooldownRemainingSecs = ref(0);
let cooldownTimer: ReturnType<typeof setInterval> | null = null;

function tickCooldown() {
  const until = Number(localStorage.getItem(DTR_COOLDOWN_STORAGE_KEY) || 0);
  const remaining = until - Date.now();

  if (remaining <= 0) {
    cooldownActive.value = false;
    cooldownRemainingSecs.value = 0;
    if (cooldownTimer) clearInterval(cooldownTimer);
    cooldownTimer = null;
    localStorage.removeItem(DTR_COOLDOWN_STORAGE_KEY);
    return;
  }

  cooldownActive.value = true;
  cooldownRemainingSecs.value = Math.ceil(remaining / 1000);
}

function startCooldown() {
  localStorage.setItem(
    DTR_COOLDOWN_STORAGE_KEY,
    String(Date.now() + DTR_COOLDOWN_MS),
  );
  if (cooldownTimer) clearInterval(cooldownTimer);
  tickCooldown();
  cooldownTimer = setInterval(tickCooldown, 1000);
}

function resumeCooldownIfAny() {
  const until = Number(localStorage.getItem(DTR_COOLDOWN_STORAGE_KEY) || 0);
  if (until > Date.now()) {
    tickCooldown();
    cooldownTimer = setInterval(tickCooldown, 1000);
  }
}

// ── Save scope (All / By Section / Individual) ──────────────────────
type SaveScope = "all" | "section" | "individual";

const saveScope = ref<SaveScope>("all");
const scopeSectionIds = ref<number[]>([]);
const scopeSectionId = ref<number | null>(null);
const scopeUserIds = ref<number[]>([]);
const scopeEmpSearch = ref("");

// Captured at dispatch time — the dialog may be reset before the
// completion broadcast arrives.
const runningScope = ref<SaveScope>("all");
const runningMode = ref<"save" | "override">("save");

const sectionOptions = computed(() => {
  const map = new Map<number, { name: string; count: number }>();
  for (const e of employees.value) {
    if (e.section_id == null || e.id == null) continue;
    const cur = map.get(e.section_id);
    if (cur) cur.count++;
    else
      map.set(e.section_id, {
        name: e.section ?? `Section #${e.section_id}`,
        count: 1,
      });
  }
  return [...map.entries()]
    .map(([value, { name, count }]) => ({ value, title: `${name} (${count})` }))
    .sort((a, b) => a.title.localeCompare(b.title));
});

const scopeEmployeePool = computed(() => {
  if (scopeSectionId.value == null) return [];
  const q = scopeEmpSearch.value.trim().toLowerCase();
  return employees.value.filter(
    (e) =>
      e.id != null &&
      e.section_id === scopeSectionId.value &&
      (!q || e.full_name.toLowerCase().includes(q)),
  );
});

const allScopeUsersChecked = computed(
  () =>
    scopeEmployeePool.value.length > 0 &&
    scopeEmployeePool.value.every((e) => scopeUserIds.value.includes(e.id)),
);

function toggleScopeUser(id: number) {
  scopeUserIds.value = scopeUserIds.value.includes(id)
    ? scopeUserIds.value.filter((x) => x !== id)
    : [...scopeUserIds.value, id];
}

function toggleAllScopeUsers() {
  const poolIds = scopeEmployeePool.value.map((e) => e.id);
  scopeUserIds.value = allScopeUsersChecked.value
    ? scopeUserIds.value.filter((id) => !poolIds.includes(id))
    : Array.from(new Set([...scopeUserIds.value, ...poolIds]));
}

watch(scopeSectionId, () => {
  scopeUserIds.value = [];
  scopeEmpSearch.value = "";
});

const isScopeValid = computed(() => {
  if (saveScope.value === "section") return scopeSectionIds.value.length > 0;
  if (saveScope.value === "individual")
    return scopeSectionId.value != null && scopeUserIds.value.length > 0;
  return true;
});

const scopePayload = computed(() => {
  switch (saveScope.value) {
    case "section":
      return { scope: "section", section_ids: scopeSectionIds.value };
    case "individual":
      return {
        scope: "individual",
        section_id: scopeSectionId.value,
        user_ids: scopeUserIds.value,
      };
    default:
      return { scope: "all" };
  }
});

const scopeDescription = computed(() => {
  if (saveScope.value === "section") {
    const n = scopeSectionIds.value.length;
    return `${n} section${n === 1 ? "" : "s"}`;
  }
  if (saveScope.value === "individual") {
    const n = scopeUserIds.value.length;
    return `${n} selected employee${n === 1 ? "" : "s"}`;
  }
  return "all active JO employees";
});

// Cooldown only gates "All" saves
const cooldownBlocks = computed(
  () => cooldownActive.value && saveScope.value === "all",
);

function resetScope() {
  saveScope.value = "all";
  scopeSectionIds.value = [];
  scopeSectionId.value = null;
  scopeUserIds.value = [];
  scopeEmpSearch.value = "";
}

function openSaveDialog(scope: SaveScope) {
  resetScope();
  saveScope.value = scope;
  savingElapsedSecs.value = 0;
  confirmSaveOpen.value = true;
}

// ── Set Flexi state ─────────────────────────────────────────────────
const flexiModalOpen = ref(false);

function handleFlexiSaved(
  updated: Employee[],
  message: string,
  isError = false,
) {
  employees.value = updated;
  alertType.value = isError ? "error" : "success";
  alertMessage.value = message;
  alertVisible.value = true;
}

// ── Employee list filters (client-side) ──────────────────────────────
const filtersOpen = ref(false);
const filterDivisionIds = ref<number[]>([]);
const filterSectionIds = ref<number[]>([]);
const filterStatuses = ref<Employee["current_period_status"][]>([]);

const STATUS_FILTER_ITEMS = [
  { title: "Not Saved", value: "not_saved" },
  { title: "Saved", value: "saved" },
  { title: "Overridden", value: "overridden" },
];

const divisionFilterOptions = computed(() => {
  const map = new Map<number, { name: string; count: number }>();
  for (const e of employees.value) {
    if (e.division_id == null) continue;
    const cur = map.get(e.division_id);
    if (cur) cur.count++;
    else
      map.set(e.division_id, {
        name: e.division ?? `Division #${e.division_id}`,
        count: 1,
      });
  }
  return [...map.entries()]
    .map(([value, { name, count }]) => ({ value, title: `${name} (${count})` }))
    .sort((a, b) => a.title.localeCompare(b.title));
});

// Sections narrow to the selected division(s), if any
const sectionFilterOptions = computed(() => {
  const map = new Map<number, { name: string; count: number }>();
  for (const e of employees.value) {
    if (e.section_id == null) continue;
    if (
      filterDivisionIds.value.length &&
      (e.division_id == null ||
        !filterDivisionIds.value.includes(e.division_id))
    )
      continue;
    const cur = map.get(e.section_id);
    if (cur) cur.count++;
    else
      map.set(e.section_id, {
        name: e.section ?? `Section #${e.section_id}`,
        count: 1,
      });
  }
  return [...map.entries()]
    .map(([value, { name, count }]) => ({ value, title: `${name} (${count})` }))
    .sort((a, b) => a.title.localeCompare(b.title));
});

// Drop selected sections that no longer belong to the chosen divisions
watch(filterDivisionIds, () => {
  const valid = new Set(sectionFilterOptions.value.map((o) => o.value));
  filterSectionIds.value = filterSectionIds.value.filter((id) => valid.has(id));
});

const activeFilterCount = computed(
  () =>
    (filterDivisionIds.value.length ? 1 : 0) +
    (filterSectionIds.value.length ? 1 : 0) +
    (filterStatuses.value.length ? 1 : 0),
);

const filteredEmployees = computed(() =>
  employees.value.filter((e) => {
    if (
      filterDivisionIds.value.length &&
      (e.division_id == null ||
        !filterDivisionIds.value.includes(e.division_id))
    )
      return false;
    if (
      filterSectionIds.value.length &&
      (e.section_id == null || !filterSectionIds.value.includes(e.section_id))
    )
      return false;
    if (
      filterStatuses.value.length &&
      !filterStatuses.value.includes(e.current_period_status)
    )
      return false;
    return true;
  }),
);

function clearFilters() {
  filterDivisionIds.value = [];
  filterSectionIds.value = [];
  filterStatuses.value = [];
}

// ── Save DTR progress (live via Reverb broadcast) ────────────────────
const saveProgressDone = ref(0);
const saveProgressTotal = ref(0);

// ── Timeout fallback - Reverb can silently die ────────────────────
const STALE_TIMEOUT_MS = 30_000; // 30s of silence = assume stalled
const HARD_CAP_TIMEOUT_MS = 5 * 60_000; // 5 min absolute ceiling
let staleTimer: ReturnType<typeof setTimeout> | null = null;
let hardCapTimer: ReturnType<typeof setTimeout> | null = null;
const savingTimedOut = ref(false);

function clearSavingTimers() {
  if (staleTimer) clearTimeout(staleTimer);
  if (hardCapTimer) clearTimeout(hardCapTimer);
  staleTimer = null;
  hardCapTimer = null;
}

function armStaleTimer() {
  if (staleTimer) clearTimeout(staleTimer);
  staleTimer = setTimeout(() => {
    savingTimedOut.value = true;
    showAlert(
      "warning",
      "Lost contact with the DTR job — it may still be running in the background. " +
        "Refresh in a bit to confirm, or try again.",
    );
    finishSavingDtr();
  }, STALE_TIMEOUT_MS);
}

// Period selector inside Save DTR dialog — defaults to preceding month
function getDefaultSaveDtrPeriod() {
  const now = new Date();
  return {
    month: now.getMonth() === 0 ? 12 : now.getMonth(),
    year: now.getMonth() === 0 ? now.getFullYear() - 1 : now.getFullYear(),
  };
}

const defaultSaveDtrPeriod = getDefaultSaveDtrPeriod();
const saveDtrMonth = ref<number>(defaultSaveDtrPeriod.month);
const saveDtrYear = ref<number>(defaultSaveDtrPeriod.year);

// ── Period calendar preview (working days / holidays / suspensions) ──
const periodSummary = ref<PeriodSummary | null>(null);
const periodSummaryLoading = ref(false);

// Fetch the working days / holidays / suspensions preview whenever the
// Save DTR dialog is opened, and again whenever the month/year selectors
// inside the dialog change while it's open.
let summaryDebounce: ReturnType<typeof setTimeout> | null = null;
let summaryRequestSeq = 0;

function queuePeriodSummary() {
  if (summaryDebounce) clearTimeout(summaryDebounce);
  summaryDebounce = setTimeout(fetchPeriodSummary, 300);
}

watch(confirmSaveOpen, (open) => {
  if (open) queuePeriodSummary();
});

watch([saveDtrMonth, saveDtrYear, scopePayload], () => {
  if (confirmSaveOpen.value) queuePeriodSummary();
});

const isOverrideMode = computed(
  () => periodSummary.value?.already_saved === true,
);
const saveDialogIcon = computed(() => {
  if (!isMonthComplete.value) return "mdi-calendar-alert";
  return isOverrideMode.value
    ? "mdi-restore-alert"
    : "mdi-content-save-outline";
});
const saveDialogColor = computed(() => {
  if (savingDtr.value)
    return runningMode.value === "override" ? "warning" : "success";
  if (!isMonthComplete.value) return "error";
  return isOverrideMode.value ? "warning" : "success";
});
const saveDialogTitle = computed(() => {
  if (!isMonthComplete.value) return "Period Not Complete";
  return isOverrideMode.value ? "Override DTR" : "Save DTR";
});

const alertVisible = ref(false);
const alertMessage = ref("");
const alertType = ref<AlertType>("success");
const userStore = useUserStore();
const realtimeConnectionError = ref(false);
const { startTour } = useDtrTour();

/* ─────────────────────────────────────────
   COMPUTED
───────────────────────────────────────── */
const connectedDevices = computed(
  () => deviceStatus.value.filter((d) => d.status === "connected").length,
);
const disconnectedDevices = computed(
  () => deviceStatus.value.filter((d) => d.status !== "connected").length,
);

const modalWidth = computed(() => (dtrData.value ? "1150" : "520"));

const modalTitle = computed(() => {
  if (!selectedEmp.value) return "DTR";
  if (!dtrData.value) return `DTR — ${selectedEmp.value.full_name}`;
  return `DTR — ${selectedEmp.value.full_name} — ${dtrData.value.period_label}`;
});

const isMonthComplete = computed(() => {
  const lastDay = new Date(saveDtrYear.value, saveDtrMonth.value, 0); // day 0 = last day of prev month
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return lastDay < today;
});

const canSaveDtr = computed(
  () =>
    !savingDtr.value &&
    !cooldownBlocks.value &&
    isMonthComplete.value &&
    isScopeValid.value,
);

const cooldownLabel = computed(() => {
  const m = Math.floor(cooldownRemainingSecs.value / 60);
  const s = cooldownRemainingSecs.value % 60;
  return `Available again in ${m}:${String(s).padStart(2, "0")}`;
});

const saveDtrDisabledReason = computed(() => {
  if (savingDtr.value) return null;
  if (!isMonthComplete.value) {
    return `${saveDtrLabel.value} is not yet complete — DTR can only be saved after the month ends.`;
  }
  if (cooldownActive.value) {
    return `Save All DTRs is on cooldown. ${cooldownLabel.value}. Section and individual saves are still available.`;
  }
  return null;
});

const saveDtrLabel = computed(() => {
  const m = MONTH_ITEMS.find((x) => x.value === saveDtrMonth.value);
  return `${m?.title ?? ""} ${saveDtrYear.value}`;
});

const savingElapsedLabel = computed(() => {
  const s = savingElapsedSecs.value;
  if (s < 60) return `${s}s elapsed`;
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}m ${r}s elapsed`;
});

const saveProgressLabel = computed(() => {
  const verb = runningMode.value === "override" ? "Overriding" : "Saving";
  if (saveProgressTotal.value === 0) return `${verb}...`;
  return `${verb} DTR ${saveProgressDone.value} out of ${saveProgressTotal.value}`;
});

const saveProgressPercent = computed(() => {
  if (saveProgressTotal.value === 0) return 0;
  return Math.round((saveProgressDone.value / saveProgressTotal.value) * 100);
});

const attendanceRows = computed<AttendanceRow[]>(() => {
  if (!dtrData.value) return [];

  return Object.entries(dtrData.value.attendance)
    .map(([dateKey, data]) => {
      // dateKey is an ISO date string (e.g. "2026-12-20"), not a bare day
      // number — the backend keys attendance this way so a period spanning
      // two months/years (the December merged period) can't collide two
      // different days that happen to share the same day-of-month.
      const [y, m, d] = dateKey.split("-").map(Number);
      const date = new Date(y, m - 1, d);
      const dayOfWeek = date.getDay();

      return {
        ...data,
        day: data.date, // day-of-month, for display
        fullDate: dateKey, // real date — sort key / row key / grouping
        monthShort: MONTH_SHORT_NAMES[m - 1],
        dayName: DAY_NAMES[dayOfWeek],
        isWeekend: dayOfWeek === 0 || dayOfWeek === 6,
        isSaturday: dayOfWeek === 6,
        isSunday: dayOfWeek === 0,
        isFriday: dayOfWeek === 5,
      };
    })
    .sort((a, b) => a.fullDate.localeCompare(b.fullDate)); // ISO format sorts chronologically as a plain string
});

interface ContractBreakGroup {
  type: "contract-break";
  key: string;
  startDate: string;
  endDate: string;
  dayCount: number;
  label: string | null;
  resumption: string | null;
  isCustom: boolean | null;
}
type RowItem = { type: "day"; row: AttendanceRow } | ContractBreakGroup;

const groupedRows = computed<RowItem[]>(() => {
  const rows = attendanceRows.value;
  const result: RowItem[] = [];
  let i = 0;

  while (i < rows.length) {
    const row = rows[i];

    if (row.is_contract_break) {
      const groupRows: AttendanceRow[] = [row];
      let j = i + 1;
      while (
        j < rows.length &&
        rows[j].is_contract_break &&
        rows[j].contract_break_resumption === row.contract_break_resumption &&
        rows[j].contract_break_label === row.contract_break_label
      ) {
        groupRows.push(rows[j]);
        j++;
      }

      const first = groupRows[0];
      const last = groupRows[groupRows.length - 1];
      const weekdayCount = groupRows.filter(
        (r) => !r.isSaturday && !r.isSunday,
      ).length;
      result.push({
        type: "contract-break",
        key: `cb-${first.fullDate}`,
        startDate: first.fullDate,
        endDate: last.fullDate,
        dayCount: weekdayCount,
        label: first.contract_break_label,
        resumption: first.contract_break_resumption,
        isCustom: first.contract_break_is_custom,
      });
      i = j;
    } else {
      result.push({ type: "day", row });
      i++;
    }
  }

  return result;
});

function formatDateRange(startKey: string, endKey: string): string {
  const [sy, sm, sd] = startKey.split("-").map(Number);
  const [ey, em, ed] = endKey.split("-").map(Number);
  const startLabel = `${MONTH_SHORT_NAMES[sm - 1]} ${sd}`;

  if (startKey === endKey) return `${startLabel}, ${sy}`;

  const sameMonthYear = sm === em && sy === ey;
  const endLabel = sameMonthYear
    ? `${ed}`
    : `${MONTH_SHORT_NAMES[em - 1]} ${ed}`;
  return `${startLabel}–${endLabel}, ${ey}`;
}

const deviceChipColor = (status: DeviceStatus["status"]) =>
  ({
    connected: "success",
    disconnected: "warning",
    error: "error",
  })[status] ?? "default";

const deviceChipIcon = (status: DeviceStatus["status"]) =>
  ({
    connected: "mdi-check-circle-outline",
    disconnected: "mdi-alert-circle-outline",
    error: "mdi-close-circle-outline",
  })[status] ?? "mdi-help-circle-outline";

const theme = useTheme();

const chipColor = computed(() =>
  theme.global.current.value.dark ? "cyan-accent-2" : "cyan-darken-3",
);

/* ─────────────────────────────────────────
   HELPERS
───────────────────────────────────────── */
function showAlert(type: AlertType, message: string) {
  alertType.value = type;
  alertMessage.value = message;
  alertVisible.value = true;
}

function statusChipColor(status: Employee["current_period_status"]): string {
  return { not_saved: "default", saved: "success", overridden: "warning" }[
    status
  ];
}

function statusChipIcon(status: Employee["current_period_status"]): string {
  return {
    not_saved: "mdi-clock-outline",
    saved: "mdi-check-circle-outline",
    overridden: "mdi-restore-alert",
  }[status];
}

function statusChipLabel(status: Employee["current_period_status"]): string {
  return { not_saved: "Not Saved", saved: "Saved", overridden: "Overridden" }[
    status
  ];
}

function formatLastSavedDate(dateStr: string | null): string {
  if (!dateStr) return "";
  return new Date(dateStr).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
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

function initials(fullName: string): string {
  const [surname, rest] = fullName.split(", ");
  const first = rest?.trim().charAt(0) ?? "";
  return `${surname?.charAt(0) ?? ""}${first}`.toUpperCase();
}

function getRowClass(row: AttendanceRow): string {
  if (row.is_contract_break) return "dtr-row--contract-break";
  if (row.is_holiday) return "dtr-row--holiday";
  if (row.is_suspension) return "dtr-row--suspension";
  if (row.is_rest_day) return "dtr-row--fri-cmp";
  if (row.isSunday) return "dtr-row--sunday";
  if (row.isSaturday) return "dtr-row--saturday";
  if (row.is_wellness_leave) return "dtr-row--wellness";
  if (row.is_rpo_excused) return "dtr-row--rpo";
  if (
    halfCoveredByRpo(row, "am") &&
    halfCoveredByRpo(row, "pm") &&
    row.entry_count === 0
  ) {
    return "dtr-row--rpo";
  }
  if (row.is_absent) return "dtr-row--absent";
  if (row.is_half_day_absent) return "dtr-row--halfday";
  if (row.is_late_am || row.is_late_pm) return "dtr-row--late";
  if (row.total_undertime_minutes > 0) return "dtr-row--undertime";
  return "";
}

function halfCoveredByRpo(row: AttendanceRow, half: "am" | "pm"): boolean {
  return row.rpo_entries.some(
    (e) =>
      !e.day_type || e.day_type === "whole" || e.day_type === `half_${half}`,
  );
}

function halfHasPunch(row: AttendanceRow, half: "am" | "pm"): boolean {
  return half === "am"
    ? !!(row.in_am || row.out_am)
    : !!(row.in_pm || row.out_pm);
}

function rpoNumbersForHalf(row: AttendanceRow, half: "am" | "pm"): string {
  return (
    row.rpo_entries
      .filter(
        (e) =>
          !e.day_type ||
          e.day_type === "whole" ||
          e.day_type === `half_${half}`,
      )
      .map((e) => e.rpo_number)
      .filter(Boolean)
      .join(", ") || "—"
  );
}

function rpoChipSuffix(row: AttendanceRow): string {
  const am = halfCoveredByRpo(row, "am");
  const pm = halfCoveredByRpo(row, "pm");
  if (am && pm) return "";
  return am ? "½ Day (AM)" : "½ Day (PM)";
}

function rpoDayTypeLabel(t?: string): string {
  return t === "half_am"
    ? "Half day (AM)"
    : t === "half_pm"
      ? "Half day (PM)"
      : "Whole day";
}
/* ─────────────────────────────────────────
   API
───────────────────────────────────────── */
async function fetchData() {
  loading.value = true;
  try {
    const { data } = await axios.get("/api/dtr");
    employees.value = data.data.employees ?? [];
    deviceStatus.value = data.data.device_status ?? [];
    currentPeriod.value = data.data.current_period ?? null;

    // Re-sync the Save DTR period in case the dialog's selectors were
    // changed to a future/incomplete month and left that way
    const defaultPeriod = getDefaultSaveDtrPeriod();
    saveDtrMonth.value = defaultPeriod.month;
    saveDtrYear.value = defaultPeriod.year;
  } catch {
    showAlert("error", "Failed to load DTR data.");
  } finally {
    loading.value = false;
  }
}

async function fetchDtr() {
  if (!selectedEmp.value) return;
  modalLoading.value = true;
  dtrData.value = null;

  try {
    const { data } = await axios.get(
      `/api/dtr/${selectedEmp.value.id}/${selectedMonth.value}/${selectedYear.value}`,
    );
    dtrData.value = data;
  } catch {
    showAlert("error", "Failed to load DTR records.");
  } finally {
    modalLoading.value = false;
  }
}

async function fetchPeriodSummary() {
  const seq = ++summaryRequestSeq;

  if (!isScopeValid.value) {
    periodSummary.value = null;
    periodSummaryLoading.value = false;
    return;
  }

  periodSummaryLoading.value = true;
  try {
    const { data } = await axios.get(
      `/api/dtr/period-summary/${saveDtrMonth.value}/${saveDtrYear.value}`,
      { params: scopePayload.value },
    );
    if (seq !== summaryRequestSeq) return; // stale response
    periodSummary.value = {
      ...data.data,
      already_saved: data.already_saved,
      scope_total: data.scope_total,
      scope_saved: data.scope_saved,
      scope_unsaved: data.scope_unsaved,
    };
  } catch {
    if (seq === summaryRequestSeq) periodSummary.value = null;
  } finally {
    if (seq === summaryRequestSeq) periodSummaryLoading.value = false;
  }
}

// ── Save DTR for all JO employees (preceding month) ────────────────
function finishSavingDtr() {
  clearSavingTimers();
  if (savingTimer) clearInterval(savingTimer);
  savingTimer = null;
  savingDtr.value = false;
  confirmSaveOpen.value = false;
  savingElapsedSecs.value = 0;
  saveProgressDone.value = 0;
  saveProgressTotal.value = 0;
  periodSummary.value = null;
}

// Shared by saveDtr() and overrideDtr() — both queue a job for the same
// month/year payload and drive the same progress UI; only the target
// endpoint and the 422 fallback message differ.
async function runDtrJob(
  endpoint: string,
  incompleteMonthMessage: string,
  mode: "save" | "override",
) {
  if (savingDtr.value) return;
  savingDtr.value = true;
  savingTimedOut.value = false;
  savingElapsedSecs.value = 0;
  runningScope.value = saveScope.value;
  runningMode.value = mode;
  savingTimer = setInterval(() => {
    savingElapsedSecs.value++;
  }, 1000);

  saveProgressDone.value = 0;
  saveProgressTotal.value = 0;

  armStaleTimer();
  hardCapTimer = setTimeout(() => {
    savingTimedOut.value = true;
    showAlert(
      "warning",
      "DTR job is taking much longer than expected. It may still finish in the " +
        "background — check back shortly.",
    );
    finishSavingDtr();
  }, HARD_CAP_TIMEOUT_MS);

  try {
    await axios.post(endpoint, {
      month: saveDtrMonth.value,
      year: saveDtrYear.value,
      ...scopePayload.value,
    });
  } catch (err: any) {
    const status = err?.response?.status;
    const message = err?.response?.data?.message;

    if (status === 409) {
      showAlert(
        "warning",
        message ?? `DTR for ${saveDtrLabel.value} has already been saved.`,
      );
    } else if (status === 422) {
      showAlert("warning", message ?? incompleteMonthMessage);
    } else {
      showAlert("error", message ?? "Failed to process DTR. Please try again.");
    }
    finishSavingDtr();
  }
}

async function saveDtr() {
  await runDtrJob(
    "/api/dtr/save",
    `DTR for ${saveDtrLabel.value} is not yet complete.`,
    "save",
  );
}
async function overrideDtr() {
  confirmOverrideOpen.value = false;
  await runDtrJob(
    "/api/dtr/override",
    `DTR for ${saveDtrLabel.value} is not yet complete.`,
    "override",
  );
}

/* ─────────────────────────────────────────
   HANDLERS
───────────────────────────────────────── */
function openDtrModal(item: Employee) {
  selectedEmp.value = item;
  selectedMonth.value = new Date().getMonth() + 1;
  selectedYear.value = currentYear;
  dtrData.value = null;
  modalOpen.value = true;
}

function closeModal() {
  modalOpen.value = false;
  dtrData.value = null;
}

function cancelSaveDtr() {
  confirmSaveOpen.value = false;
  const defaultPeriod = getDefaultSaveDtrPeriod();
  saveDtrMonth.value = defaultPeriod.month;
  saveDtrYear.value = defaultPeriod.year;
  periodSummary.value = null;
  resetScope();
}

/* ─────────────────────────────────────────
   INIT
───────────────────────────────────────── */
onMounted(() => {
  fetchData();
  resumeCooldownIfAny();

  const userId = userStore.user?.id;
  if (!userId) return;

  realtime.subscribeToDtrProgress(
    userId,
    (payload) => {
      realtimeConnectionError.value = false;
      armStaleTimer(); // any event, including 'running', proves the channel is alive

      if (payload.status === "completed") {
        showAlert("success", payload.message);
        const wasAll = runningScope.value === "all";
        finishSavingDtr();
        resetScope();
        if (wasAll) startCooldown();
        fetchData(); // refresh DTR Status column
        return;
      }

      if (payload.status === "failed") {
        showAlert(
          "error",
          payload.message || "DTR save failed. Please try again.",
        );
        finishSavingDtr();
        return;
      }

      // status === 'running'
      saveProgressDone.value = payload.current;
      saveProgressTotal.value = payload.total;
    },
    () => {
      realtimeConnectionError.value = true;
    },
  );
});

onUnmounted(() => {
  if (cooldownTimer) clearInterval(cooldownTimer);
  if (summaryDebounce) clearTimeout(summaryDebounce);

  const userId = userStore.user?.id;
  if (!userId) return;

  realtime.leaveDtrProgress(userId);
});
</script>

<template>
  <div>
    <VContainer fluid class="pa-6">
      <!-- ── Page Header ── -->
      <div
        class="d-flex align-center justify-space-between flex-wrap gap-4 mb-2"
        data-tour="dtr-header"
      >
        <div>
          <h4 class="text-h5 font-weight-bold mb-1">Daily Time Record</h4>
          <p class="text-body-2 text-medium-emphasis mb-0">
            Monitor biometric device status and view employees with DTR access.
          </p>
        </div>

        <!-- ── Header action buttons ── -->
        <div class="d-flex align-center gap-2">
          <!-- Save DTR button — saves ALL JO employees' DTR for the preceding month -->
          <VMenu location="bottom end">
            <template #activator="{ props }">
              <VBtn
                v-bind="props"
                color="success"
                variant="tonal"
                prepend-icon="mdi-content-save-outline"
                append-icon="mdi-menu-down"
                :loading="savingDtr"
                :disabled="savingDtr"
                data-tour="save-dtr"
              >
                Save DTR
              </VBtn>
            </template>
            <VList density="compact" min-width="260">
              <VListItem
                prepend-icon="mdi-account-group-outline"
                title="All DTRs"
                :subtitle="
                  cooldownActive ? cooldownLabel : 'Every active JO employee'
                "
                :disabled="cooldownActive"
                @click="openSaveDialog('all')"
              />
              <VListItem
                prepend-icon="mdi-sitemap-outline"
                title="By Section"
                subtitle="One or more sections"
                @click="openSaveDialog('section')"
              />
              <VListItem
                prepend-icon="mdi-account-check-outline"
                title="Individual"
                subtitle="Selected employees in a section"
                @click="openSaveDialog('individual')"
              />
            </VList>
          </VMenu>

          <!-- Filter Options -->
          <VBtn
            variant="tonal"
            :color="activeFilterCount ? 'primary' : 'default'"
            prepend-icon="mdi-filter-variant"
            :append-icon="filtersOpen ? 'mdi-chevron-up' : 'mdi-chevron-down'"
            @click="filtersOpen = !filtersOpen"
          >
            Filters
            <VBadge
              v-if="activeFilterCount"
              :content="activeFilterCount"
              color="primary"
              inline
              class="ms-2"
            />
          </VBtn>

          <!-- Set Flexi button — mark/unmark employees on the flexi schedule -->
          <VBtn
            variant="tonal"
            color="primary"
            prepend-icon="mdi-account-clock-outline"
            data-tour="set-flexi"
            @click="flexiModalOpen = true"
          >
            Set Flexi
          </VBtn>

          <VTooltip location="bottom">
            <template #activator="{ props }">
              <VBtn
                v-bind="props"
                icon="mdi-refresh"
                variant="text"
                density="comfortable"
                :loading="loading"
                @click="fetchData"
              />
            </template>
            <span>Refresh</span>
          </VTooltip>
          <!-- <VTooltip location="bottom">
            <template #activator="{ props }">
              <VBtn
                v-bind="props"
                icon="mdi-help-circle-outline"
                variant="text"
                density="comfortable"
                @click="startTour"
              >
              </VBtn>
            </template>
            <span>Take a tour</span>
          </VTooltip> -->
        </div>
      </div>

      <!-- ── Standing reminder: calendar setup must precede DTR save ── -->
      <VAlert
        v-if="saveDtrDisabledReason"
        type="warning"
        variant="tonal"
        icon="mdi-clock-alert-outline"
        density="comfortable"
        class="mb-3 mt-4"
      >
        {{ saveDtrDisabledReason }}
      </VAlert>

      <VAlert
        type="info"
        variant="tonal"
        icon="mdi-calendar-alert-outline"
        density="comfortable"
        class="mb-3 mt-4"
        closable
        data-tour="calendar-reminder"
      >
        <strong>Reminder:</strong> Before saving DTR summaries, ensure all
        <strong>holidays</strong>, <strong>suspensions</strong>,
        <strong>contract breaks</strong> and
        <strong>standard week exemptions</strong> for the period are set in the
        <strong>Calendar</strong> module. DTR summaries cannot be re-saved
        without going through Override, so missing calendar entries will require
        an override to correct. A <strong>3-minute cooldown</strong> applies
        after saving <strong>All DTRs</strong>; section and individual saves are
        not affected.
      </VAlert>

      <!-- ── Summary Cards ── -->
      <VRow class="mb-5 mt-2" data-tour="stats-cards">
        <VCol cols="12" sm="4">
          <VCard variant="tonal" color="primary" rounded="lg">
            <VCardText class="d-flex align-center gap-4">
              <VIcon icon="mdi-account-group-outline" size="36" />
              <div>
                <div class="text-h5 font-weight-bold">
                  {{ employees.length }}
                </div>
                <div class="text-body-2">Total Employees</div>
              </div>
            </VCardText>
          </VCard>
        </VCol>
        <VCol cols="12" sm="4">
          <VCard variant="tonal" color="success" rounded="lg">
            <VCardText class="d-flex align-center gap-4">
              <VIcon icon="mdi-lan-check" size="36" />
              <div>
                <div class="text-h5 font-weight-bold">
                  {{ connectedDevices }}
                </div>
                <div class="text-body-2">Devices Online</div>
              </div>
            </VCardText>
          </VCard>
        </VCol>
        <VCol cols="12" sm="4">
          <VCard variant="tonal" color="warning" rounded="lg">
            <VCardText class="d-flex align-center gap-4">
              <VIcon icon="mdi-lan-disconnect" size="36" />
              <div>
                <div class="text-h5 font-weight-bold">
                  {{ disconnectedDevices }}
                </div>
                <div class="text-body-2">Devices Offline</div>
              </div>
            </VCardText>
          </VCard>
        </VCol>
      </VRow>

      <!-- ── Device Status ── -->
      <p
        class="text-caption text-medium-emphasis font-weight-medium text-uppercase mb-3"
      >
        Biometric Devices
      </p>
      <div class="d-flex flex-wrap gap-2 mb-6" data-tour="biometric-devices">
        <VTooltip
          v-for="device in deviceStatus"
          :key="device.ip"
          location="top"
          content-class="device-pill-tooltip"
        >
          <template #activator="{ props }">
            <!-- Connected: quiet/neutral pill with a small status dot -->
            <VChip
              v-if="device.status === 'connected'"
              v-bind="props"
              color="default"
              variant="outlined"
              label
              class="device-pill"
            >
              <span class="device-dot device-dot--success" />
              {{ device.floor }}
            </VChip>

            <!-- Disconnected/error: bold, colored, icon — meant to stand out -->
            <VChip
              v-else
              v-bind="props"
              :color="deviceChipColor(device.status)"
              variant="tonal"
              label
              class="device-pill device-pill--problem"
            >
              <VIcon start :icon="deviceChipIcon(device.status)" size="16" />
              {{ device.floor }}
            </VChip>
          </template>
          <div class="font-weight-medium">{{ device.floor }}</div>
          <div>{{ device.message }}</div>
        </VTooltip>
      </div>

      <VExpandTransition>
        <VCard
          v-show="filtersOpen"
          variant="outlined"
          rounded="lg"
          class="mb-4"
        >
          <VCardText>
            <VRow dense align="center">
              <VCol cols="12" md="4">
                <VAutocomplete
                  v-model="filterDivisionIds"
                  :items="divisionFilterOptions"
                  label="Division"
                  multiple
                  chips
                  closable-chips
                  clearable
                  variant="outlined"
                  density="compact"
                  prepend-inner-icon="mdi-domain"
                  hide-details
                />
              </VCol>
              <VCol cols="12" md="4">
                <VAutocomplete
                  v-model="filterSectionIds"
                  :items="sectionFilterOptions"
                  label="Section"
                  multiple
                  chips
                  closable-chips
                  clearable
                  variant="outlined"
                  density="compact"
                  prepend-inner-icon="mdi-sitemap-outline"
                  hide-details
                />
              </VCol>
              <VCol cols="12" md="3">
                <VSelect
                  v-model="filterStatuses"
                  :items="STATUS_FILTER_ITEMS"
                  label="DTR Status"
                  multiple
                  chips
                  closable-chips
                  clearable
                  variant="outlined"
                  density="compact"
                  prepend-inner-icon="mdi-clipboard-check-outline"
                  hide-details
                />
              </VCol>
              <VCol cols="12" md="1" class="d-flex justify-end">
                <VBtn
                  variant="text"
                  size="small"
                  :disabled="!activeFilterCount"
                  @click="clearFilters"
                >
                  Clear
                </VBtn>
              </VCol>
            </VRow>
            <p class="text-caption text-medium-emphasis mt-3 mb-0">
              Showing {{ filteredEmployees.length }} of {{ employees.length }}
              employees
            </p>
          </VCardText>
        </VCard>
      </VExpandTransition>

      <!-- ── Employee Table ── -->
      <BaseTable
        search-data-tour="employee-search"
        :title="
          currentPeriod
            ? `JO Employees DTR — ${currentPeriod.label}`
            : 'JO Employees DTR'
        "
        :headers="TABLE_HEADERS"
        :items="filteredEmployees"
        :loading="loading"
        :items-per-page="10"
        searchable
      >
        <template #item.full_name="{ item }">
          <div class="d-flex align-center gap-3 py-1">
            <VAvatar size="32" :color="avatarColor(item.id)" variant="tonal">
              <span class="text-caption font-weight-bold">
                {{ initials(item.full_name) }}
              </span>
            </VAvatar>
            <span>{{ item.full_name }}</span>
            <VChip
              v-if="item.is_flexi"
              size="x-small"
              color="info"
              variant="tonal"
              label
            >
              Flexi
            </VChip>
          </div>
        </template>
        <template #item.position="{ item }">
          <span :class="{ 'text-medium-emphasis': !item.position }">{{
            item.position ?? "—"
          }}</span>
        </template>
        <template #item.division="{ item }">
          <span :class="{ 'text-medium-emphasis': !item.division }">{{
            item.division ?? "—"
          }}</span>
        </template>
        <template #item.section="{ item }">
          <span :class="{ 'text-medium-emphasis': !item.section }">{{
            item.section ?? "—"
          }}</span>
        </template>
        <template #item.current_period_status="{ item }">
          <VTooltip location="top">
            <template #activator="{ props }">
              <VChip
                v-bind="props"
                :color="statusChipColor(item.current_period_status)"
                size="small"
                variant="tonal"
                label
                :data-tour="
                  item.id === employees[0]?.id ? 'dtr-status-column' : undefined
                "
              >
                <VIcon
                  start
                  size="14"
                  :icon="statusChipIcon(item.current_period_status)"
                />
                {{ statusChipLabel(item.current_period_status) }}
              </VChip>
            </template>
            <span v-if="item.last_saved">
              Last saved: {{ item.last_saved.label }} on
              {{ formatLastSavedDate(item.last_saved.date) }}
            </span>
            <span v-else>Never saved</span>
          </VTooltip>
        </template>
        <template #item.actions="{ item }">
          <VTooltip location="top">
            <template #activator="{ props }">
              <VBtn
                v-bind="props"
                icon="mdi-calendar-clock"
                size="small"
                variant="text"
                color="primary"
                :data-tour="
                  item.id === employees[0]?.id ? 'dtr-actions' : undefined
                "
                @click="openDtrModal(item)"
              />
            </template>
            <span>View DTR</span>
          </VTooltip>
        </template>
      </BaseTable>
    </VContainer>

    <!-- ── DTR Modal ── -->
    <BaseModal
      v-model="modalOpen"
      :title="modalTitle"
      :width="modalWidth"
      :loading="modalLoading"
      :confirm-text="dtrData ? 'Reload' : 'View DTR'"
      cancel-text="Close"
      @confirm="fetchDtr"
      @cancel="closeModal"
    >
      <VRow dense>
        <!-- ── Employee info strip ── -->
        <VCol cols="12">
          <VCard variant="tonal" color="default" rounded="lg">
            <VCardText class="d-flex flex-wrap gap-6 py-3">
              <div>
                <div class="text-caption text-medium-emphasis">Position</div>
                <div class="text-body-2 font-weight-medium">
                  {{ selectedEmp?.position ?? "—" }}
                </div>
              </div>
              <div>
                <div class="text-caption text-medium-emphasis">Division</div>
                <div class="text-body-2 font-weight-medium">
                  {{ selectedEmp?.division ?? "—" }}
                </div>
              </div>
              <div>
                <div class="text-caption text-medium-emphasis">Section</div>
                <div class="text-body-2 font-weight-medium">
                  {{ selectedEmp?.section ?? "—" }}
                </div>
              </div>
            </VCardText>
          </VCard>
        </VCol>

        <!-- ── Period selectors ── -->
        <VCol cols="12" class="mt-3">
          <p
            class="text-caption text-medium-emphasis font-weight-medium text-uppercase mb-0"
          >
            Select Period
          </p>
          <VDivider class="mt-1 mb-3" />
        </VCol>
        <VCol cols="12" sm="8">
          <VSelect
            v-model="selectedMonth"
            label="Month"
            :items="MONTH_ITEMS"
            item-title="title"
            item-value="value"
            variant="outlined"
            density="compact"
            prepend-inner-icon="mdi-calendar-month-outline"
            hide-details
          />
        </VCol>
        <VCol cols="12" sm="4">
          <VSelect
            v-model="selectedYear"
            label="Year"
            :items="YEAR_ITEMS"
            variant="outlined"
            density="compact"
            prepend-inner-icon="mdi-calendar-outline"
            hide-details
          />
        </VCol>

        <!-- ── DTR results ── -->
        <template v-if="dtrData">
          <!-- ── Monthly Summary ── -->
          <VCol cols="12" class="mt-4">
            <p
              class="text-caption text-medium-emphasis font-weight-medium text-uppercase mb-0"
            >
              Period Summary — {{ dtrData.period_label }}
            </p>
            <VDivider class="mt-1 mb-3" />
          </VCol>

          <VCol cols="6" sm="3">
            <VCard variant="tonal" color="primary" rounded="lg">
              <VCardText class="pa-3 text-center">
                <div class="text-h6 font-weight-bold">
                  {{ dtrData.total_rendered_hours }}h
                </div>
                <div class="text-caption">Hours Rendered</div>
              </VCardText>
            </VCard>
          </VCol>
          <VCol cols="6" sm="3">
            <VCard variant="tonal" color="error" rounded="lg">
              <VCardText class="pa-3 text-center">
                <div class="text-h6 font-weight-bold">
                  {{ dtrData.total_absent_days }}
                </div>
                <div class="text-caption">Absent Days</div>
              </VCardText>
            </VCard>
          </VCol>
          <VCol cols="6" sm="3">
            <VCard variant="tonal" color="warning" rounded="lg">
              <VCardText class="pa-3 text-center">
                <div class="text-h6 font-weight-bold">
                  {{ dtrData.total_late_minutes }}m
                </div>
                <div class="text-caption">Total Late Minutes</div>
              </VCardText>
            </VCard>
          </VCol>
          <VCol cols="6" sm="3">
            <VCard variant="tonal" color="info" rounded="lg">
              <VCardText class="pa-3 text-center">
                <div class="text-h6 font-weight-bold">
                  {{ dtrData.total_undertime_minutes }}m
                </div>
                <div class="text-caption">Total Undertime Minutes</div>
              </VCardText>
            </VCard>
          </VCol>

          <!-- ── Working days breakdown ── -->
          <VCol cols="12">
            <div class="d-flex gap-4 flex-wrap">
              <div class="text-caption text-medium-emphasis">
                Working Days:
                <strong class="text-high-emphasis">{{
                  dtrData.regdays
                }}</strong>
              </div>
              <div class="text-caption text-medium-emphasis">
                Weekends:
                <strong class="text-high-emphasis">{{
                  dtrData.weekends
                }}</strong>
              </div>
              <div class="text-caption text-medium-emphasis">
                Holidays:
                <strong class="text-purple">{{
                  dtrData.total_holidays
                }}</strong>
              </div>
              <div class="text-caption text-medium-emphasis">
                Suspensions:
                <strong class="text-teal">{{
                  dtrData.total_suspensions
                }}</strong>
              </div>
              <div
                v-if="dtrData.total_rpo_excused_days > 0"
                class="text-caption text-medium-emphasis"
              >
                RPO:
                <strong class="text-indigo">{{
                  dtrData.total_rpo_excused_days
                }}</strong>
              </div>
              <div
                v-if="dtrData.total_wellness_excused_days > 0"
                class="text-caption text-medium-emphasis"
              >
                Wellness Leave:
                <strong class="text-pink">{{
                  dtrData.total_wellness_excused_days
                }}</strong>
              </div>
              <div class="text-caption text-medium-emphasis">
                Late Hours:
                <strong class="text-warning"
                  >{{ dtrData.total_late_hours }}h</strong
                >
              </div>
              <div class="text-caption text-medium-emphasis">
                Undertime Hours:
                <strong class="text-info"
                  >{{ dtrData.total_undertime_hours }}h</strong
                >
              </div>
            </div>
          </VCol>

          <!-- ── December/January carried-over breakdown ── -->
          <!-- Only meaningful for a merged January period — the combined
               totals above are unaffected either way; this just shows
               how much of them came from each calendar month. -->
          <VCol
            v-if="dtrData.period_type === 'dec_second_half_merged'"
            cols="12"
          >
            <VCard variant="tonal" color="default" rounded="lg" class="mt-2">
              <VCardText class="pa-3">
                <p
                  class="text-caption text-medium-emphasis font-weight-medium text-uppercase mb-2"
                >
                  December / January Breakdown
                </p>
                <VRow dense>
                  <VCol cols="6">
                    <div class="text-caption text-medium-emphasis mb-1">
                      December (carried over)
                    </div>
                    <div class="text-body-2">
                      Absent:
                      <strong>{{ dtrData.carried_over_absent_days }}</strong> ·
                      Late:
                      <strong>{{ dtrData.carried_over_late_minutes }}m</strong>
                      · Undertime:
                      <strong
                        >{{ dtrData.carried_over_undertime_minutes }}m</strong
                      >
                    </div>
                  </VCol>
                  <VCol cols="6">
                    <div class="text-caption text-medium-emphasis mb-1">
                      January
                    </div>
                    <div class="text-body-2">
                      Absent:
                      <strong>{{ dtrData.current_period_absent_days }}</strong>
                      · Late:
                      <strong
                        >{{ dtrData.current_period_late_minutes }}m</strong
                      >
                      · Undertime:
                      <strong
                        >{{ dtrData.current_period_undertime_minutes }}m</strong
                      >
                    </div>
                  </VCol>
                </VRow>
              </VCardText>
            </VCard>
          </VCol>

          <!-- ── Attendance Table ── -->
          <VCol cols="12" class="mt-2">
            <p
              class="text-caption text-medium-emphasis font-weight-medium text-uppercase mb-0"
            >
              Attendance Record
            </p>
            <VDivider class="mt-1 mb-2" />

            <!-- Legend -->
            <div class="d-flex flex-wrap gap-3 mb-3">
              <div class="d-flex align-center gap-1">
                <div class="dtr-legend dtr-legend--absent" />
                <span class="text-caption">Absent</span>
              </div>
              <div class="d-flex align-center gap-1">
                <div class="dtr-legend dtr-legend--halfday" />
                <span class="text-caption">Half Day</span>
              </div>
              <div class="d-flex align-center gap-1">
                <div class="dtr-legend dtr-legend--late" />
                <span class="text-caption">Late</span>
              </div>
              <div class="d-flex align-center gap-1">
                <div class="dtr-legend dtr-legend--undertime" />
                <span class="text-caption">Undertime</span>
              </div>
              <div class="d-flex align-center gap-1">
                <div class="dtr-legend dtr-legend--holiday" />
                <span class="text-caption">Holiday</span>
              </div>
              <div class="d-flex align-center gap-1">
                <div class="dtr-legend dtr-legend--suspension" />
                <span class="text-caption">Suspension</span>
              </div>
              <div class="d-flex align-center gap-1">
                <div class="dtr-legend dtr-legend--pass-slip" />
                <span class="text-caption">Pass Slip</span>
              </div>
              <div class="d-flex align-center gap-1">
                <div class="dtr-legend dtr-legend--rpo" />
                <span class="text-caption">RPO (Official Travel)</span>
              </div>
              <div class="d-flex align-center gap-1">
                <div class="dtr-legend dtr-legend--wellness" />
                <span class="text-caption">Wellness Leave</span>
              </div>
              <div class="d-flex align-center gap-1">
                <div class="dtr-legend dtr-legend--fri-cmp" />
                <span class="text-caption">Compressed Rest (Fri)</span>
              </div>
              <div class="d-flex align-center gap-1">
                <div class="dtr-legend dtr-legend--contract-break" />
                <span class="text-caption">Contract Break</span>
              </div>
              <div class="d-flex align-center gap-1">
                <div class="dtr-legend dtr-legend--weekend" />
                <span class="text-caption">Weekend</span>
              </div>
            </div>
            <!-- Compressed week absence note -->
            <div class="d-flex align-center gap-1 mt-1">
              <VIcon size="14" color="info">mdi-information-outline</VIcon>
              <span class="text-caption text-medium-emphasis">
                <strong>Compressed Week Absence:</strong> 1 absent day + 120
                mins added to late
              </span>
            </div>

            <!-- Scrollable table -->
            <div class="dtr-table-wrapper">
              <table class="dtr-table">
                <thead>
                  <tr>
                    <th class="col-day">Day</th>
                    <th class="col-time">In AM</th>
                    <th class="col-time">Out AM</th>
                    <th class="col-time">In PM</th>
                    <th class="col-time">Out PM</th>
                    <th class="col-hours">Hours</th>
                    <th class="col-status">Status</th>
                  </tr>
                </thead>
                <tbody>
                  <template
                    v-for="item in groupedRows"
                    :key="item.type === 'day' ? item.row.fullDate : item.key"
                  >
                    <!-- ── Merged Contract Break block ── -->
                    <tr
                      v-if="item.type === 'contract-break'"
                      class="dtr-row--contract-break"
                    >
                      <td class="col-day">
                        <span class="font-weight-medium">{{
                          formatDateRange(item.startDate, item.endDate)
                        }}</span>
                      </td>
                      <td
                        colspan="5"
                        class="text-center text-caption text-disabled"
                      >
                        Contract Break
                        <span v-if="item.label" class="d-block text-caption">{{
                          item.label
                        }}</span>
                        <span
                          v-if="item.resumption"
                          class="d-block text-caption text-medium-emphasis"
                        >
                          {{ item.dayCount }} day{{
                            item.dayCount === 1 ? "" : "s"
                          }}
                          · Resumes {{ item.resumption }}
                        </span>
                      </td>
                      <td class="col-status">
                        <VChip
                          color="brown"
                          size="x-small"
                          variant="tonal"
                          label
                        >
                          {{
                            item.isCustom ? "Custom Break" : "Contract Break"
                          }}
                        </VChip>
                      </td>
                    </tr>

                    <!-- ── Regular day row ── -->
                    <tr v-else :class="getRowClass(item.row)">
                      <!-- Day + weekday name -->
                      <td class="col-day">
                        <span class="font-weight-medium">{{
                          item.row.day
                        }}</span>
                        <span
                          v-if="
                            dtrData?.period_type === 'dec_second_half_merged'
                          "
                          class="text-caption text-medium-emphasis"
                        >
                          {{ item.row.monthShort }}
                        </span>
                        <span class="text-caption text-medium-emphasis ms-1">{{
                          item.row.dayName
                        }}</span>
                      </td>

                      <!-- ── Holiday ── -->
                      <template v-if="item.row.is_holiday">
                        <td class="col-time text-caption">
                          {{ item.row.in_am || "—" }}
                        </td>
                        <td class="col-time text-caption">
                          {{ item.row.out_am || "—" }}
                        </td>
                        <td class="col-time text-caption">
                          {{ item.row.in_pm || "—" }}
                        </td>
                        <td class="col-time text-caption">
                          {{ item.row.out_pm || "—" }}
                        </td>
                        <td class="col-hours text-caption">
                          {{
                            item.row.total_hours
                              ? `${item.row.total_hours}h`
                              : "—"
                          }}
                        </td>
                        <td class="col-status">
                          <VChip
                            :color="
                              item.row.holiday_type === 'regular'
                                ? 'purple'
                                : 'deep-purple'
                            "
                            size="x-small"
                            variant="tonal"
                            label
                          >
                            {{
                              item.row.holiday_type === "regular"
                                ? "Regular Holiday"
                                : "Special Holiday"
                            }}
                            <span v-if="item.row.holiday_label" class="ms-1"
                              >— {{ item.row.holiday_label }}</span
                            >
                          </VChip>
                        </td>
                      </template>

                      <!-- ── Suspension ── -->
                      <template v-else-if="item.row.is_suspension">
                        <td class="col-time text-caption">
                          {{ item.row.in_am || "—" }}
                        </td>
                        <td class="col-time text-caption">
                          {{ item.row.out_am || "—" }}
                        </td>
                        <td class="col-time text-caption">
                          {{ item.row.in_pm || "—" }}
                        </td>
                        <td class="col-time text-caption">
                          {{ item.row.out_pm || "—" }}
                        </td>
                        <td class="col-hours text-caption">
                          {{
                            item.row.total_hours
                              ? `${item.row.total_hours}h`
                              : "—"
                          }}
                        </td>
                        <td class="col-status">
                          <VChip
                            color="teal"
                            size="x-small"
                            variant="tonal"
                            label
                          >
                            Suspension
                            <span v-if="item.row.suspension_label" class="ms-1"
                              >— {{ item.row.suspension_label }}</span
                            >
                          </VChip>
                        </td>
                      </template>

                      <!-- ── Sunday ── -->
                      <template v-else-if="item.row.isSunday">
                        <td
                          colspan="5"
                          class="text-center text-caption text-disabled"
                        >
                          Happy Weekend 🎉
                        </td>
                        <td />
                      </template>

                      <!-- ── Saturday ── -->
                      <template v-else-if="item.row.isSaturday">
                        <td
                          colspan="5"
                          class="text-center text-caption text-disabled"
                        >
                          Happy Weekend 🎉
                        </td>
                        <td />
                      </template>

                      <!-- ── Compressed-week Rest Day (Fri by default, or per rest-day rule) ── -->
                      <template v-else-if="item.row.is_rest_day">
                        <td
                          colspan="5"
                          class="text-center text-caption text-disabled"
                        >
                          Rest Day
                          <span class="text-caption">(Compressed Week)</span>
                        </td>
                        <td class="col-status">
                          <VChip
                            color="purple"
                            size="x-small"
                            variant="tonal"
                            label
                          >
                            Compressed Rest
                          </VChip>
                        </td>
                      </template>

                      <!-- ── Regular weekday ── -->
                      <template v-else>
                        <template v-if="item.row.is_absent">
                          <td
                            colspan="5"
                            class="text-center text-caption text-disabled"
                          >
                            No Data Entry
                          </td>
                        </template>
                        <template
                          v-else-if="
                            halfCoveredByRpo(item.row, 'am') &&
                            halfCoveredByRpo(item.row, 'pm') &&
                            item.row.entry_count === 0
                          "
                        >
                          <td
                            colspan="5"
                            class="text-center text-caption text-disabled"
                          >
                            RPO No.
                            <span class="font-weight-medium">{{
                              rpoNumbersForHalf(item.row, "am")
                            }}</span>
                          </td>
                        </template>
                        <template
                          v-else-if="
                            item.row.is_wellness_leave &&
                            item.row.entry_count === 0
                          "
                        >
                          <td
                            colspan="5"
                            class="text-center text-caption text-disabled"
                          >
                            Wellness Leave
                          </td>
                        </template>
                        <template v-else>
                          <!-- AM half -->
                          <td
                            v-if="
                              halfCoveredByRpo(item.row, 'am') &&
                              !halfHasPunch(item.row, 'am')
                            "
                            colspan="2"
                            class="text-center text-caption text-indigo dtr-cell--rpo"
                          >
                            RPO No.
                            <span class="font-weight-medium">{{
                              rpoNumbersForHalf(item.row, "am")
                            }}</span>
                            (AM)
                          </td>
                          <template v-else>
                            <td
                              class="col-time text-caption"
                              :class="{ 'text-warning': item.row.is_late_am }"
                            >
                              {{ item.row.in_am || "—" }}
                            </td>
                            <td
                              class="col-time text-caption"
                              :class="{
                                'text-info': item.row.undertime_minutes_am > 0,
                              }"
                            >
                              {{ item.row.out_am || "—" }}
                            </td>
                          </template>

                          <!-- PM half -->
                          <td
                            v-if="
                              halfCoveredByRpo(item.row, 'pm') &&
                              !halfHasPunch(item.row, 'pm')
                            "
                            colspan="2"
                            class="text-center text-caption text-indigo dtr-cell--rpo"
                          >
                            RPO No.
                            <span class="font-weight-medium">{{
                              rpoNumbersForHalf(item.row, "pm")
                            }}</span>
                            (PM)
                          </td>
                          <template v-else>
                            <td
                              class="col-time text-caption"
                              :class="{ 'text-warning': item.row.is_late_pm }"
                            >
                              {{ item.row.in_pm || "—" }}
                            </td>
                            <td
                              class="col-time text-caption"
                              :class="{
                                'text-info': item.row.undertime_minutes_pm > 0,
                              }"
                            >
                              {{ item.row.out_pm || "—" }}
                            </td>
                          </template>

                          <td class="col-hours text-caption font-weight-medium">
                            {{
                              item.row.total_hours
                                ? `${item.row.total_hours}h`
                                : "—"
                            }}
                          </td>
                        </template>
                        <td class="col-status">
                          <div class="d-flex flex-wrap gap-1">
                            <VChip
                              v-if="item.row.is_absent"
                              color="error"
                              size="x-small"
                              variant="tonal"
                              label
                            >
                              Absent
                            </VChip>
                            <VChip
                              v-if="item.row.is_half_day_absent"
                              color="warning"
                              size="x-small"
                              variant="tonal"
                              label
                            >
                              ½ Day
                            </VChip>
                            <VChip
                              v-if="item.row.total_late_minutes > 0"
                              color="warning"
                              size="x-small"
                              variant="tonal"
                              label
                            >
                              {{ item.row.is_absent_penalty ? "+ " : "" }}Late
                              {{ item.row.total_late_minutes }}m
                            </VChip>
                            <VChip
                              v-if="item.row.total_undertime_minutes > 0"
                              color="info"
                              size="x-small"
                              variant="tonal"
                              label
                            >
                              UT {{ item.row.total_undertime_minutes }}m
                            </VChip>
                            <VTooltip
                              v-if="item.row.has_missing_punches"
                              location="top"
                            >
                              <template #activator="{ props }">
                                <VChip
                                  v-bind="props"
                                  color="orange"
                                  size="x-small"
                                  variant="tonal"
                                  label
                                >
                                  <VIcon start size="12"
                                    >mdi-alert-outline</VIcon
                                  >
                                  Missing punch
                                </VChip>
                              </template>
                              <span>
                                Missing:
                                {{
                                  item.row.missing_punch_slots
                                    .map((s) => SLOT_LABELS[s])
                                    .join(", ")
                                }}
                              </span>
                            </VTooltip>
                            <VChip
                              v-if="
                                !item.row.is_absent &&
                                !item.row.is_half_day_absent &&
                                item.row.entry_count >= 4
                              "
                              color="success"
                              size="x-small"
                              variant="tonal"
                              label
                            >
                              Present
                            </VChip>
                            <VTooltip
                              v-if="item.row.is_wellness_leave"
                              location="top"
                              max-width="300"
                              content-class="pass-slip-tooltip"
                            >
                              <template #activator="{ props }">
                                <VChip
                                  v-bind="props"
                                  color="pink"
                                  size="x-small"
                                  variant="tonal"
                                  label
                                >
                                  <VIcon start size="12">mdi-heart-pulse</VIcon>
                                  Wellness Leave
                                </VChip>
                              </template>
                              <template v-if="item.row.wellness_entry">
                                <div>
                                  {{ item.row.wellness_entry.date_from_label }}
                                  <template
                                    v-if="
                                      item.row.wellness_entry.date_from !==
                                      item.row.wellness_entry.date_to
                                    "
                                  >
                                    –
                                    {{ item.row.wellness_entry.date_to_label }}
                                  </template>
                                </div>
                                <div class="text-caption">
                                  {{ item.row.wellness_entry.days }} working
                                  day{{
                                    item.row.wellness_entry.days === 1
                                      ? ""
                                      : "s"
                                  }}
                                </div>
                              </template>
                              <div
                                v-if="item.row.is_wellness_excused"
                                class="text-caption mt-1"
                              >
                                Excused — no absence, late or undertime
                              </div>
                            </VTooltip>
                            <VTooltip
                              v-if="item.row.has_rpo"
                              location="top"
                              max-width="300"
                              content-class="pass-slip-tooltip"
                            >
                              <template #activator="{ props }">
                                <VChip
                                  v-bind="props"
                                  color="indigo"
                                  size="x-small"
                                  variant="tonal"
                                  label
                                >
                                  <VIcon start size="12">mdi-airplane</VIcon>
                                  RPO<template v-if="rpoChipSuffix(item.row)">
                                    {{ rpoChipSuffix(item.row) }}</template
                                  >
                                </VChip>
                              </template>
                              <div
                                v-for="rpo in item.row.rpo_entries"
                                :key="rpo.id"
                                class="mb-1"
                              >
                                <div class="text-caption">
                                  {{ rpoDayTypeLabel(rpo.day_type) }}
                                </div>
                                <div>
                                  {{ rpo.date_from_label }}
                                  <template
                                    v-if="rpo.date_from !== rpo.date_to"
                                  >
                                    – {{ rpo.date_to_label }}
                                  </template>
                                </div>
                                <div v-if="rpo.remarks">{{ rpo.remarks }}</div>
                              </div>
                              <div
                                v-if="item.row.is_rpo_excused"
                                class="text-caption mt-1"
                              >
                                Excused — removed from absences
                              </div>
                            </VTooltip>

                            <VTooltip
                              v-if="item.row.has_pass_slip"
                              location="top"
                              max-width="280"
                              content-class="pass-slip-tooltip"
                            >
                              <template #activator="{ props }">
                                <VChip
                                  v-bind="props"
                                  :color="chipColor"
                                  size="x-small"
                                  variant="tonal"
                                  label
                                >
                                  <VIcon start size="12"
                                    >mdi-badge-account-horizontal-outline</VIcon
                                  >
                                  Pass Slip
                                </VChip>
                              </template>
                              <div
                                v-for="ps in item.row.pass_slips"
                                :key="ps.id"
                                class="mb-1"
                              >
                                <div class="font-weight-medium">
                                  {{ ps.label }}
                                </div>
                                <div>
                                  Request Out: {{ ps.request_time_out }} →
                                  Actual In: {{ ps.actual_time ?? "—" }}
                                </div>
                                <div v-if="ps.minutes > 0">
                                  Minutes: {{ ps.minutes }}m
                                </div>
                                <div v-if="ps.nature_business">
                                  {{ ps.nature_business }}
                                </div>
                              </div>
                            </VTooltip>

                            <VChip
                              v-if="item.row.schedule_type"
                              :color="
                                item.row.schedule_type === 'compressed'
                                  ? 'purple'
                                  : 'primary'
                              "
                              size="x-small"
                              variant="tonal"
                              label
                            >
                              {{
                                item.row.schedule_type === "compressed"
                                  ? "CMP"
                                  : "STD"
                              }}
                            </VChip>
                          </div>
                        </td>
                      </template>
                    </tr>
                  </template>
                </tbody>
              </table>
            </div>
          </VCol>
        </template>
        <!-- ── End DTR results ── -->
      </VRow>
    </BaseModal>

    <!-- ── Save DTR Confirmation Dialog ── -->
    <VDialog
      v-model="confirmSaveOpen"
      :max-width="saveScope === 'individual' ? 560 : 480"
      persistent
    >
      <VCard
        rounded="lg"
        :class="
          !isMonthComplete
            ? 'dtr-save-dialog--incomplete'
            : isOverrideMode
              ? 'dtr-save-dialog--override'
              : 'dtr-save-dialog--save'
        "
      >
        <VCardText class="pa-6">
          <!-- ── Idle state: form ── -->
          <template v-if="!savingDtr">
            <div class="d-flex align-center gap-3 mb-4">
              <VIcon
                :icon="saveDialogIcon"
                :color="saveDialogColor"
                size="28"
              />
              <span class="text-h6 font-weight-bold">{{
                saveDialogTitle
              }}</span>
            </div>
            <p class="text-body-2 mb-3">
              This will
              <strong v-if="isOverrideMode"
                >overwrite the previously saved</strong
              >
              <template v-else>save</template>
              DTR summary totals for
              <strong>{{ scopeDescription }}</strong> for:
            </p>

            <!-- ── Period selectors ── -->
            <VRow dense class="mb-3">
              <VCol cols="7">
                <VSelect
                  v-model="saveDtrMonth"
                  label="Month"
                  :items="MONTH_ITEMS"
                  item-title="title"
                  item-value="value"
                  variant="outlined"
                  density="compact"
                  prepend-inner-icon="mdi-calendar-month-outline"
                  hide-details
                />
              </VCol>
              <VCol cols="5">
                <VSelect
                  v-model="saveDtrYear"
                  label="Year"
                  :items="YEAR_ITEMS"
                  variant="outlined"
                  density="compact"
                  prepend-inner-icon="mdi-calendar-outline"
                  hide-details
                />
              </VCol>
            </VRow>
            <!-- ── Scope selector ── -->
            <VBtnToggle
              v-model="saveScope"
              mandatory
              divided
              density="compact"
              color="success"
              variant="outlined"
              class="mb-3 d-flex"
            >
              <VBtn value="all" class="flex-grow-1" :disabled="cooldownActive"
                >All</VBtn
              >
              <VBtn value="section" class="flex-grow-1">By Section</VBtn>
              <VBtn value="individual" class="flex-grow-1">Individual</VBtn>
            </VBtnToggle>

            <!-- By Section: multi-select -->
            <VAutocomplete
              v-if="saveScope === 'section'"
              v-model="scopeSectionIds"
              :items="sectionOptions"
              label="Sections"
              multiple
              chips
              closable-chips
              variant="outlined"
              density="compact"
              prepend-inner-icon="mdi-sitemap-outline"
              hide-details
              class="mb-3"
            />

            <!-- Individual: one section → pick employees -->
            <template v-else-if="saveScope === 'individual'">
              <VAutocomplete
                v-model="scopeSectionId"
                :items="sectionOptions"
                label="Section"
                variant="outlined"
                density="compact"
                prepend-inner-icon="mdi-sitemap-outline"
                hide-details
                class="mb-3"
              />
              <template v-if="scopeSectionId != null">
                <VTextField
                  v-model="scopeEmpSearch"
                  placeholder="Search employee..."
                  prepend-inner-icon="mdi-magnify"
                  variant="outlined"
                  density="compact"
                  clearable
                  hide-details
                  class="mb-2"
                  @click:clear="scopeEmpSearch = ''"
                />
                <div class="d-flex align-center justify-space-between mb-1">
                  <span class="text-caption font-weight-medium">
                    {{ scopeUserIds.length }} selected of
                    {{ scopeEmployeePool.length }}
                  </span>
                  <VBtn
                    variant="text"
                    size="small"
                    density="compact"
                    @click="toggleAllScopeUsers"
                  >
                    {{ allScopeUsersChecked ? "Clear all" : "Select all" }}
                  </VBtn>
                </div>
                <div class="scope-emp-list mb-3">
                  <div
                    v-for="emp in scopeEmployeePool"
                    :key="emp.id"
                    class="d-flex align-center py-1 px-1 assign-row"
                    @click="toggleScopeUser(emp.id)"
                  >
                    <VCheckbox
                      :model-value="scopeUserIds.includes(emp.id)"
                      density="compact"
                      hide-details
                      readonly
                    />
                    <div class="flex-grow-1 text-truncate">
                      <span class="text-body-2">{{ emp.full_name }}</span>
                      <span class="text-caption text-medium-emphasis ms-2">{{
                        emp.position ?? ""
                      }}</span>
                    </div>
                  </div>
                  <p
                    v-if="!scopeEmployeePool.length"
                    class="text-caption text-medium-emphasis text-center py-4"
                  >
                    No employees match.
                  </p>
                </div>
              </template>
            </template>
            <p
              class="text-body-1 font-weight-bold mb-3"
              :class="
                !isMonthComplete
                  ? 'text-error'
                  : isOverrideMode
                    ? 'text-warning'
                    : 'text-success'
              "
            >
              {{ saveDtrLabel }}
            </p>

            <!-- ── Calendar preview: working days / holidays / suspensions ── -->
            <div class="d-flex flex-wrap gap-2 mb-3">
              <VProgressCircular
                v-if="periodSummaryLoading"
                indeterminate
                size="18"
                width="2"
                color="success"
              />
              <template v-else-if="periodSummary">
                <VChip
                  size="small"
                  color="success"
                  variant="tonal"
                  prepend-icon="mdi-briefcase-check-outline"
                >
                  {{ periodSummary.regdays }} Working Days
                </VChip>
                <VChip
                  size="small"
                  color="warning"
                  variant="tonal"
                  prepend-icon="mdi-calendar-star"
                >
                  {{ periodSummary.total_holidays }} Holiday{{
                    periodSummary.total_holidays === 1 ? "" : "s"
                  }}
                </VChip>
                <VChip
                  size="small"
                  color="error"
                  variant="tonal"
                  prepend-icon="mdi-calendar-remove-outline"
                >
                  {{ periodSummary.total_suspensions }} Suspension{{
                    periodSummary.total_suspensions === 1 ? "" : "s"
                  }}
                </VChip>
                <VChip
                  v-if="periodSummary.scope_total"
                  size="small"
                  color="info"
                  variant="tonal"
                  prepend-icon="mdi-account-multiple-check-outline"
                >
                  {{ periodSummary.scope_saved }} /
                  {{ periodSummary.scope_total }} saved
                </VChip>
              </template>
            </div>

            <!-- ── Already-saved warning: switches the flow to override ── -->
            <VAlert
              v-if="periodSummary?.already_saved"
              type="warning"
              variant="tonal"
              density="compact"
              class="mb-3"
              icon="mdi-alert-circle-outline"
            >
              DTR for {{ saveDtrLabel }} has already been saved. Do you want to
              override the existing data?
            </VAlert>

            <VAlert
              v-else-if="periodSummary && periodSummary.scope_saved > 0"
              type="info"
              variant="tonal"
              density="compact"
              class="mb-3"
              icon="mdi-information-outline"
            >
              {{ periodSummary.scope_saved }} of
              {{ periodSummary.scope_total }} employees in this scope already
              have a saved DTR for {{ saveDtrLabel }}.
              <strong>Save</strong> processes only the
              {{ periodSummary.scope_unsaved }} unsaved;
              <strong>Override</strong> recomputes the saved ones.
            </VAlert>

            <VAlert
              v-if="!isMonthComplete"
              type="error"
              variant="tonal"
              density="compact"
              class="mb-3"
              icon="mdi-calendar-alert"
            >
              {{ saveDtrLabel }} is not yet complete. DTR can only be saved
              after the month has fully ended.
            </VAlert>

            <p class="text-caption text-medium-emphasis">
              This action cannot be undone.
            </p>
          </template>

          <!-- ── Saving state: real progress screen (polled from backend) ── -->
          <template v-else>
            <div class="d-flex flex-column align-center text-center py-6">
              <VAlert
                v-if="realtimeConnectionError"
                type="warning"
                density="compact"
                variant="tonal"
                class="mb-4"
                style="max-width: 320px"
              >
                Live progress connection lost. The save is still running in the
                background — refresh after it completes to confirm.
              </VAlert>

              <VProgressCircular
                :model-value="saveProgressPercent"
                size="72"
                width="5"
                :color="saveDialogColor"
                class="mb-4"
              >
                <span class="text-caption font-weight-bold"
                  >{{ saveProgressPercent }}%</span
                >
              </VProgressCircular>

              <p class="text-body-1 font-weight-medium mb-1">
                {{ saveProgressLabel }}
              </p>

              <VProgressLinear
                :model-value="saveProgressPercent"
                :color="saveDialogColor"
                height="6"
                rounded
                class="mb-3"
                style="max-width: 280px"
              />

              <p class="text-caption text-medium-emphasis mb-0">
                {{ saveDtrLabel }} — {{ savingElapsedLabel }}
              </p>
              <p class="text-caption text-medium-emphasis mt-1">
                Please don't close this window.
              </p>
            </div>
          </template>
        </VCardText>
        <VCardActions v-if="!savingDtr" class="pa-4 pt-0 gap-2 justify-end">
          <VBtn variant="text" @click="cancelSaveDtr">Cancel</VBtn>
          <VBtn
            v-if="periodSummary && periodSummary.scope_saved > 0"
            color="warning"
            variant="tonal"
            prepend-icon="mdi-restore-alert"
            :disabled="!canSaveDtr || periodSummaryLoading"
            @click="confirmOverrideOpen = true"
          >
            Override ({{ periodSummary.scope_saved }})
          </VBtn>
          <VBtn
            v-if="!periodSummary || periodSummary.scope_unsaved > 0"
            color="success"
            variant="tonal"
            prepend-icon="mdi-content-save-outline"
            :disabled="!canSaveDtr || periodSummaryLoading || !periodSummary"
            @click="saveDtr"
          >
            Save<template v-if="periodSummary">
              ({{ periodSummary.scope_unsaved }})</template
            >
          </VBtn>
        </VCardActions>
      </VCard>
    </VDialog>

    <!-- ── Override confirmation: second, explicit "are you sure" step ── -->
    <VDialog v-model="confirmOverrideOpen" max-width="400">
      <VCard rounded="lg">
        <VCardText class="pa-6">
          <div class="d-flex align-center gap-3 mb-4">
            <VIcon icon="mdi-alert-circle-outline" color="warning" size="28" />
            <span class="text-h6 font-weight-bold">Confirm Override</span>
          </div>
          <p class="text-body-2">
            Are you sure you want to override the existing DTR for
            <strong>{{ saveDtrLabel }}</strong
            >? This will overwrite the previously saved data for
            <strong>{{ periodSummary?.scope_saved ?? 0 }}</strong> employee(s)
            in {{ scopeDescription }} and cannot be undone.
          </p>
        </VCardText>
        <VCardActions class="pa-4 pt-0 gap-2 justify-end">
          <VBtn variant="text" @click="confirmOverrideOpen = false"
            >Cancel</VBtn
          >
          <VBtn
            color="warning"
            variant="tonal"
            prepend-icon="mdi-restore-alert"
            @click="overrideDtr"
            :disabled="!canSaveDtr"
          >
            Yes, Override
          </VBtn>
        </VCardActions>
      </VCard>
    </VDialog>

    <!-- ── Set Flexi Modal ── -->
    <SetFlexiModal
      v-model="flexiModalOpen"
      :employees="employees"
      @saved="handleFlexiSaved"
    />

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
/* ── DTR Table ─────────────────────────────────── */
.dtr-table-wrapper {
  max-height: 600px;
  overflow-y: auto;
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  border-radius: 8px;
}

.dtr-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.8125rem;
}

.dtr-table thead {
  position: sticky;
  top: 0;
  z-index: 1;
  background: rgb(var(--v-theme-surface));
}

.scope-emp-list {
  max-height: 280px;
  overflow-y: auto;
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  border-radius: 8px;
  padding: 4px;
}
.assign-row {
  border-radius: 8px;
  cursor: pointer;
  transition: background-color 0.15s ease;
}
.assign-row:hover {
  background-color: rgba(var(--v-theme-on-surface), 0.04);
}

.dtr-table th {
  padding: 8px 12px;
  text-align: left;
  font-size: 0.7rem;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: rgba(var(--v-theme-on-surface), 0.6);
  border-bottom: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  white-space: nowrap;
}

.dtr-table td {
  padding: 7px 12px;
  border-bottom: 1px solid
    rgba(var(--v-border-color), calc(var(--v-border-opacity) * 0.5));
  white-space: nowrap;
}

.dtr-table tbody tr:last-child td {
  border-bottom: none;
}

/* Column widths */
.col-day {
  width: 80px;
}
.col-time {
  width: 90px;
}
.col-hours {
  width: 70px;
}
.col-status {
  width: 240px;
}

/* ── Row highlight states ───────────────────────── */
.dtr-row--holiday {
  background: rgba(var(--v-theme-purple), 0.08);
}
.dtr-row--suspension {
  background: rgba(var(--v-theme-teal), 0.08);
}
.dtr-row--sunday {
  background: rgba(var(--v-theme-on-surface), 0.035);
  color: rgba(var(--v-theme-on-surface), 0.38);
}
.dtr-row--saturday {
  background: rgba(var(--v-theme-on-surface), 0.02);
}
.dtr-row--absent {
  background: rgba(var(--v-theme-error), 0.08);
}
.dtr-row--halfday {
  background: rgba(var(--v-theme-warning), 0.08);
}
.dtr-row--late {
  background: rgba(var(--v-theme-warning), 0.04);
}
.dtr-row--undertime {
  background: rgba(var(--v-theme-info), 0.06);
}
.dtr-row--fri-cmp {
  background: rgba(128, 0, 128, 0.05);
  color: rgba(var(--v-theme-on-surface), 0.45);
}
.dtr-row--contract-break {
  background: rgba(var(--v-theme-brown, 121, 85, 72), 0.06);
  color: rgba(var(--v-theme-on-surface), 0.5);
}

/* ── Legend dots ────────────────────────────────── */
.dtr-legend {
  width: 10px;
  height: 10px;
  border-radius: 3px;
  flex-shrink: 0;
}

.dtr-legend--absent {
  background: rgba(var(--v-theme-error), 0.5);
}
.dtr-legend--halfday {
  background: rgba(var(--v-theme-warning), 0.5);
}
.dtr-legend--late {
  background: rgba(var(--v-theme-warning), 0.3);
}
.dtr-legend--undertime {
  background: rgba(var(--v-theme-info), 0.4);
}
.dtr-legend--holiday {
  background: rgba(128, 0, 128, 0.4);
}
.dtr-legend--suspension {
  background: rgba(0, 128, 128, 0.4);
}
.dtr-legend--weekend {
  background: rgba(var(--v-theme-on-surface), 0.15);
}
.dtr-legend--fri-cmp {
  background: rgba(128, 0, 128, 0.25);
}
.dtr-legend--pass-slip {
  background: rgba(var(--v-theme-info), 0.4);
}
.dtr-legend--contract-break {
  background: rgba(var(--v-theme-brown, 121, 85, 72), 0.4);
}

/* ── Pass slip ────────────────────────────────── */
.pass-slip-tooltip {
  font-size: 0.8rem;
  line-height: 1.4;
  padding: 10px 12px;
  text-align: left;
  white-space: normal;
}

/* ── Save/Override dialog mode accent ───────────── */
.dtr-save-dialog--override {
  border-top: 3px solid rgb(var(--v-theme-warning));
}
.dtr-save-dialog--save {
  border-top: 3px solid rgb(var(--v-theme-success));
}
.dtr-save-dialog--incomplete {
  border-top: 3px solid rgb(var(--v-theme-error));
}

/* ── Biometric device pills ─────────────────────── */
.device-pill {
  font-weight: 500;
  padding-inline: 10px;
  cursor: default;
}

.device-pill--problem {
  font-weight: 600;
}

.device-dot {
  display: inline-block;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  margin-right: 7px;
  background: rgb(var(--v-theme-success));
  flex-shrink: 0;
}

.device-pill-tooltip {
  font-size: 0.8rem;
  line-height: 1.4;
  padding: 8px 12px;
  text-align: left;
  white-space: normal;
}
.dtr-row--rpo {
  background: rgba(63, 81, 181, 0.08);
}
.dtr-legend--rpo {
  background: rgba(63, 81, 181, 0.4);
}
.dtr-cell--rpo {
  background: rgba(63, 81, 181, 0.08);
}
.dtr-row--wellness {
  background: rgba(216, 27, 96, 0.14);
}
.dtr-legend--wellness {
  background: rgba(216, 27, 96, 0.4);
}
</style>
