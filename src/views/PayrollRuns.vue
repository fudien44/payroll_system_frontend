<script setup lang="ts">
import BaseAlert from "@/components/base/BaseAlert.vue";
import BaseModal from "@/components/base/BaseModal.vue";
import BaseTable from "@/components/base/BaseTable.vue";
import EmployeeLookupDialog from "@/components/payroll/EmployeeLookupDialog.vue";
import axios from "@axios";
import { useRouter } from "vue-router";

/* ─────────────────────────────────────────
   TYPES
───────────────────────────────────────── */
interface Division {
  id: number;
  office: string;
  description: string;
}

interface Section {
  id: number;
  office: number; // FK to division id
  shortcode: string;
  station: string;
}

interface PayrollRun {
  id: number;
  payroll_no: string;
  period_month: number;
  period_year: number;
  division_id: number;
  division_name: string;
  section_name: string | null; // NEW: backend already returns this, type was just missing it
  section_names?: string[]; // array form of section_name (index endpoint)
  fund_cluster: string;
  charging_labels?: string[];
  saa_no: string | null;
  ors_no: string | null;
  dv_no: string | null;
  jev_no: string | null;
  status: "draft" | "finalized";
  employee_count: number;
  total_net_pay: number;
  created_at: string;
  updated_at: string;
}

type AlertType = "success" | "error" | "warning" | "info";
interface Signatory {
  id: number;
  name: string;
  position: string;
  role: "approved_by" | "certified_by";
}

type DocType = "payroll_sheet" | "ors" | "dv";

interface RosterRunRef {
  id: number;
  payroll_no: string;
  status: "draft" | "finalized";
}

interface RosterSection {
  section_id: number;
  section_name: string;
  employees: {
    emp_id: number;
    name: string;
    position: string;
    runs: RosterRunRef[];
  }[];
}

/* ─────────────────────────────────────────
   CONSTANTS
───────────────────────────────────────── */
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
  { title: "Payroll / Period", key: "payroll_no", sortable: true },
  { title: "Section / Division", key: "division_name", sortable: true },
  { title: "Fund Cluster", key: "fund_cluster", sortable: false },
  {
    title: "Employees",
    key: "employee_count",
    sortable: true,
    align: "center" as const,
  },
  {
    title: "Net Pay",
    key: "netPayDisp",
    sortable: false,
    align: "end" as const,
  },
  {
    title: "Actions",
    key: "actions",
    sortable: false,
    align: "center" as const,
  },
];

const BLANK_FORM = () => ({
  period_month: new Date().getMonth() + 1,
  period_year: new Date().getFullYear(),
  division_id: null as number | null,
  section_ids: [] as number[],
  fund_clusters: {} as Record<number, string>,
  saa_no: "",
  ors_no: "",
  dv_no: "",
  jev_no: "",
});

const CURRENT_YEAR = new Date().getFullYear();
const YEAR_OPTIONS = Array.from({ length: 5 }, (_, i) => CURRENT_YEAR - 2 + i);
const MONTH_OPTIONS = MONTH_NAMES.map((name, i) => ({
  title: name,
  value: i + 1,
}));

/* ─────────────────────────────────────────
   STATE
───────────────────────────────────────── */
const router = useRouter();
const runs = ref<PayrollRun[]>([]);
const divisions = ref<Division[]>([]);
const sections = ref<Section[]>([]);
const sectionsLoading = ref(false);
const loading = ref(false);
const modalOpen = ref(false);
const modalLoading = ref(false);
const form = ref(BLANK_FORM());
const formErrors = ref<Record<string, string>>({});
const filterStatus = ref<"All" | "draft" | "finalized">("All");

const alertVisible = ref(false);
const alertMessage = ref("");
const alertType = ref<AlertType>("success");

/* ── Employee lookup + create-run roster preview ── */
const lookupOpen = ref(false);
const roster = ref<RosterSection[]>([]);
const rosterLoading = ref(false);
const rosterError = ref("");
let rosterRequestId = 0;

const confirmDeleteDialog = ref(false);
const deleteTarget = ref<PayrollRun | null>(null);
const deleteLoading = ref(false);

/* ── Document Generation ── */
const docDialog    = ref(false)
const docType      = ref<DocType>('payroll_sheet')
const docTarget    = ref<Record<string, any> | null>(null)
const docLoading   = ref(false)
const orsLoading   = ref(false)
const dvLoading    = ref(false)
const sigsLoading  = ref(false)
const payrollSheetLoading = ref(false)
const excelLoading = ref(false)
const approvedBySig       = ref<Signatory | null>(null)
const certifiedBySlots    = ref<(Signatory | null)[]>([])
const selectablePool      = ref<Signatory[]>([])
const slot1Locked         = ref(false)
const selectedCertifiedBy = ref<(number | null)[]>([])
const approvedByPool      = ref<Signatory[]>([])
const selectedApprovedBy  = ref<number | null>(null)

/* ─────────────────────────────────────────
   COMPUTED
───────────────────────────────────────── */
const filteredItems = computed(() =>
  runs.value
    .filter(
      (r) => filterStatus.value === "All" || r.status === filterStatus.value,
    )
    .map((r) => ({
      ...r,
      period: `${MONTH_NAMES[r.period_month - 1]} ${r.period_year}`,
      netPayDisp: fmt(r.total_net_pay),
      chargingText: (r.charging_labels ?? []).join(", "),
      fundClusterList: (r.charging_labels?.length
        ? r.charging_labels
        : [r.fund_cluster]
      ).filter(Boolean),
    })),
);

const totalDraft = computed(
  () => runs.value.filter((r) => r.status === "draft").length,
);
const totalFinalized = computed(
  () => runs.value.filter((r) => r.status === "finalized").length,
);

const divisionOptions = computed(() =>
  divisions.value.map((d) => ({ title: d.description, value: d.id })),
);

const sectionOptions = computed(() =>
  sections.value.map((s) => ({ title: s.station, value: s.id })),
);

const selectedSections = computed(() =>
  form.value.section_ids
    .map((id) => sections.value.find((s) => s.id === id))
    .filter((s): s is Section => !!s),
);

// When division changes, reset section and reload sections list
watch(
  () => form.value.division_id,
  async (divId) => {
    form.value.section_ids = [];
    sections.value = [];
    if (!divId) return;
    sectionsLoading.value = true;
    try {
      const { data } = await axios.get(`/api/divisions/${divId}/sections`);
      sections.value = data.data ?? [];
    } catch {
      showAlert("error", "Failed to load sections.");
    } finally {
      sectionsLoading.value = false;
    }
  },
);

watch(
  () => form.value.section_ids,
  (ids) => {
    const next: Record<number, string> = {};
    for (const id of ids) {
      next[id] = form.value.fund_clusters[id] ?? "";
    }
    form.value.fund_clusters = next;
  },
);

// Roster preview: who is in the selected sections, and are they already in a run this period?
async function fetchRoster() {
  const { division_id, section_ids, period_month, period_year } = form.value;
  const id = ++rosterRequestId;
  rosterError.value = "";
  if (!modalOpen.value || !division_id || !section_ids.length) {
    roster.value = [];
    rosterLoading.value = false;
    return;
  }
  rosterLoading.value = true;
  try {
    const { data } = await axios.get("/api/payroll-run/lookup/section-roster", {
      params: {
        division_id,
        section_ids,
        month: period_month,
        year: period_year,
      },
    });
    if (id !== rosterRequestId) return; // stale
    roster.value = data.data ?? [];
  } catch {
    if (id !== rosterRequestId) return;
    roster.value = [];
    rosterError.value = "Failed to load employees for the selected sections.";
  } finally {
    if (id === rosterRequestId) rosterLoading.value = false;
  }
}

let rosterDebounce: ReturnType<typeof setTimeout> | undefined;
watch(
  () => [
    form.value.section_ids.join(","),
    form.value.period_month,
    form.value.period_year,
  ],
  () => {
    clearTimeout(rosterDebounce);
    rosterDebounce = setTimeout(fetchRoster, 300);
  },
);
onBeforeUnmount(() => clearTimeout(rosterDebounce));

const rosterTotal = computed(() =>
  roster.value.reduce((n, s) => n + s.employees.length, 0),
);
const rosterInOtherRuns = computed(() =>
  roster.value.reduce(
    (n, s) => n + s.employees.filter((e) => e.runs.length).length,
    0,
  ),
);

watch(
  () => form.value.fund_clusters,
  (val) => {
    form.value.saa_no = Object.values(val)
      .map((v) => v.trim())
      .filter(Boolean)
      .join(", ");
  },
  { deep: true },
);

const docTypeLabel = computed(() => {
  if (docType.value === "payroll_sheet") return "Payroll Sheet";
  if (docType.value === "ors") return "Obligation Request & Status (ORS)";
  return "Disbursement Voucher (DV)";
});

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

function avatarColor(id: number | null): string {
  return AVATAR_COLORS[(id ?? 0) % AVATAR_COLORS.length];
}

const certifiedOptions = computed(() =>
  selectablePool.value.map((s) => ({
    title: s.name,
    subtitle: s.position,
    value: s.id as number | null,
    vacant: false,
  })),
);

const approvedByOptions = computed(() => [
  {
    title: "Vacant / No Approving Authority",
    subtitle: "Leave blank on the document",
    value: null as number | null,
    vacant: true,
  },
  ...approvedByPool.value.map((s) => ({
    title: s.name,
    subtitle: s.position,
    value: s.id as number | null,
    vacant: false,
  })),
]);

const certifiedSlotLabels = computed(() => {
  if (docType.value === "ors")
    return ["Certified by - Division Head", "Certified by - Budget Officer"];
  if (docType.value === "dv")
    return ["Certified by - Division Head", "Certified by - Accountant Head"];
  return [
    "Certified by - Division Head",
    "Certified by - Accountant Head",
    "Certified by - Cashier Head",
  ];
});

const approvedByLabel = computed(() =>
  docType.value === "dv" ? "Approved by" : "Approved By",
);

const docGenerateLoading = computed(() => {
  if (docType.value === "ors") return orsLoading.value;
  if (docType.value === "dv") return dvLoading.value;
  if (docType.value === "payroll_sheet") return payrollSheetLoading.value;
  return docLoading.value;
});

const docPeriodLabel = computed(() => {
  if (!docTarget.value) return "";
  return `${MONTH_NAMES[docTarget.value.period_month - 1]} ${docTarget.value.period_year}`;
});

/* ─────────────────────────────────────────
   HELPERS
───────────────────────────────────────── */
const fmt = (v: number) =>
  new Intl.NumberFormat("en-PH", {
    style: "currency",
    currency: "PHP",
    minimumFractionDigits: 2,
  }).format(v ?? 0);

function showAlert(type: AlertType, message: string) {
  alertType.value = type;
  alertMessage.value = message;
  alertVisible.value = true;
}

function validate(): boolean {
  const errs: Record<string, string> = {};
  if (!form.value.period_month) errs.period_month = "Period month is required.";
  if (!form.value.period_year) errs.period_year = "Period year is required.";
  if (!form.value.division_id) errs.division_id = "Division is required.";
  if (!form.value.section_ids.length)
    errs.section_ids = "Select at least one section.";
  const missingFundCluster = form.value.section_ids.some(
    (id) => !form.value.fund_clusters[id]?.trim(),
  );
  if (form.value.section_ids.length && missingFundCluster)
    errs.fund_clusters = "Enter a fund cluster for every selected section.";
  formErrors.value = errs;
  return Object.keys(errs).length === 0;
}

/* ─────────────────────────────────────────
   API
───────────────────────────────────────── */
async function fetchRuns() {
  loading.value = true;
  try {
    const { data } = await axios.get("/api/payroll-run");
    runs.value = data.data ?? [];
  } catch {
    showAlert("error", "Failed to load payroll runs.");
  } finally {
    loading.value = false;
  }
}

async function fetchDivisions() {
  try {
    const { data } = await axios.get("/api/divisions");
    divisions.value = data.data ?? [];
  } catch {
    showAlert("error", "Failed to load divisions.");
  }
}
async function fetchSignatories(type: DocType, divisionId: number) {
  sigsLoading.value = true;
  try {
    const { data } = await axios.get("/api/signatories", {
      params: { division_id: divisionId, doc_type: type },
    });
    const payload = data.data;
    approvedBySig.value = payload.approved_by ?? null;
    selectedApprovedBy.value = approvedBySig.value?.id ?? null;
    approvedByPool.value = payload.approved_by_pool ?? [];
    certifiedBySlots.value = payload.certified_by;
    selectablePool.value = payload.selectable_pool;
    slot1Locked.value = payload.slot1_locked;
    selectedCertifiedBy.value = certifiedBySlots.value.map(
      (s: Signatory | null) => s?.id ?? null,
    );
  } catch {
    showAlert("error", "Failed to load signatories.");
  } finally {
    sigsLoading.value = false;
  }
}

function openDocDialog(type: DocType, item: Record<string, any>) {
  docType.value = type;
  docTarget.value = item;
  docDialog.value = true;
  fetchSignatories(type, item.division_id);
}

async function generateORSFromBackend() {
  if (!docTarget.value) return;
  orsLoading.value = true;
  try {
    const response = await axios.post(
      `/api/payroll-run/${docTarget.value.id}/generate-ors`,
      { certified_by: selectedCertifiedBy.value },
      { responseType: "blob" },
    );
    const filename = `ORS-${docTarget.value.payroll_no}.pdf`;
    const file = new File([response.data], filename, {
      type: "application/pdf",
    });
    const url = URL.createObjectURL(file);
    const tab = window.open(url, "_blank");
    if (!tab)
      showAlert("warning", "Popup blocked. Please allow popups and try again.");
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch {
    showAlert("error", "Failed to generate ORS.");
  } finally {
    orsLoading.value = false;
  }
}
async function generatePayrollSheetFromBackend() {
  if (!docTarget.value) return;
  payrollSheetLoading.value = true;
  try {
    const response = await axios.post(
      `/api/payroll-run/${docTarget.value.id}/generate-payroll-sheet`,
      {
        certified_by: selectedCertifiedBy.value,
        approved_by: selectedApprovedBy.value,
      },
      { responseType: "blob" },
    );
    const filename = `PAYROLL-${docTarget.value.payroll_no}.pdf`;
    const file = new File([response.data], filename, {
      type: "application/pdf",
    });
    const url = URL.createObjectURL(file);
    const tab = window.open(url, "_blank");
    if (!tab)
      showAlert("warning", "Popup blocked. Please allow popups and try again.");
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch {
    showAlert("error", "Failed to generate Payroll Sheet.");
  } finally {
    payrollSheetLoading.value = false;
  }
}
async function generateDVFromBackend() {
  if (!docTarget.value) return;
  dvLoading.value = true;
  try {
    const response = await axios.post(
      `/api/payroll-run/${docTarget.value.id}/generate-dv`,
      {
        certified_by: selectedCertifiedBy.value,
        approved_by: selectedApprovedBy.value,
      },
      { responseType: "blob" },
    );
    const filename = `DV-${docTarget.value.payroll_no}.pdf`;
    const file = new File([response.data], filename, {
      type: "application/pdf",
    });
    const url = URL.createObjectURL(file);
    const tab = window.open(url, "_blank");
    if (!tab)
      showAlert("warning", "Popup blocked. Please allow popups and try again.");
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch {
    showAlert("error", "Failed to generate DV.");
  } finally {
    dvLoading.value = false;
  }
}

async function generateDocument() {
  if (!docTarget.value) return;
  if (docType.value === "ors") {
    await generateORSFromBackend();
    docDialog.value = false;
    return;
  }
  if (docType.value === "dv") {
    await generateDVFromBackend();
    docDialog.value = false;
    return;
  }

  if (docType.value === "payroll_sheet") {
    await generatePayrollSheetFromBackend();
    docDialog.value = false;
    return;
  }
}
async function generateExcelDocument() {
  if (!docTarget.value) return
  excelLoading.value = true
  try {
    const endpointMap = {
      payroll_sheet: 'generate-payroll-sheet-excel',
      ors: 'generate-ors-excel',
      dv: 'generate-dv-excel',
    }
    const prefixMap = { payroll_sheet: 'PAYROLL', ors: 'ORS', dv: 'DV' }
    const response = await axios.post(
      `/api/payroll-run/${docTarget.value.id}/${endpointMap[docType.value]}`,
      { certified_by: selectedCertifiedBy.value, approved_by: selectedApprovedBy.value },
      { responseType: 'blob' }
    )
    const filename = `${prefixMap[docType.value]}-${docTarget.value.payroll_no}.xlsx`
    const file = new File([response.data], filename, {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    })
    const url = URL.createObjectURL(file)
    const a = document.createElement('a')
    a.href = url
    a.download = filename
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 60_000)
  } catch {
    showAlert('error', 'Failed to export Excel.')
  } finally {
    excelLoading.value = false
  }
}
const dtrNotSavedDialog  = ref(false)
const dtrNotSavedMessage = ref('')
const dtrNotSavedPeriod  = ref('')
async function handleCreate() {
  if (!validate()) return;
  modalLoading.value = true;
  try {
    const { data } = await axios.post("/api/payroll-run", form.value);
    if (!data.success) throw new Error(data.message ?? "Failed to create.");
    showAlert("success", `Payroll run created: ${data.data.payroll_no}`);
    modalOpen.value = false;
    router.push({ name: "payroll-run-detail", params: { id: data.data.id } });
  } catch (err: any) {
    const resData = err.response?.data;
    if (resData?.dtr_not_saved) {
      modalOpen.value = false;
      dtrNotSavedMessage.value = resData.message;
      dtrNotSavedPeriod.value = `${MONTH_NAMES[form.value.period_month - 1]} ${form.value.period_year}`;
      dtrNotSavedDialog.value = true;
      return;
    }
    if (err.response?.data?.errors) {
      formErrors.value = Object.fromEntries(
        Object.entries(err.response.data.errors).map(([k, v]) => [
          k,
          (v as string[])[0],
        ]),
      );
    }
    showAlert("error", resData?.message ?? err.message ?? "Failed to create.");
  } finally {
    modalLoading.value = false;
  }
}

async function executeDelete() {
  if (!deleteTarget.value) return;
  deleteLoading.value = true;
  try {
    const { data } = await axios.post(
      `/api/payroll-run/delete/${deleteTarget.value.id}`,
    );
    if (!data.success) throw new Error(data.message ?? "Failed to delete.");
    runs.value = runs.value.filter((r) => r.id !== deleteTarget.value!.id);
    showAlert("success", "Payroll run deleted.");
    confirmDeleteDialog.value = false;
  } catch (err: any) {
    showAlert(
      "error",
      err.response?.data?.message ?? err.message ?? "Failed to delete.",
    );
  } finally {
    deleteLoading.value = false;
  }
}

/* ─────────────────────────────────────────
   HANDLERS
───────────────────────────────────────── */
function openCreate() {
  form.value = BLANK_FORM();
  formErrors.value = {};
  roster.value = [];
  rosterError.value = "";
  modalOpen.value = true;
}

function openDetail(item: Record<string, any>) {
  router.push({ name: "payroll-run-detail", params: { id: item.id } });
}

function openDeleteConfirm(item: Record<string, any>) {
  const run = runs.value.find((r) => r.id === item.id);
  if (!run) return;
  if (run.status === "finalized") {
    showAlert("warning", "Finalized payroll runs cannot be deleted.");
    return;
  }
  deleteTarget.value = run;
  confirmDeleteDialog.value = true;
}

/* ─────────────────────────────────────────
   INIT
───────────────────────────────────────── */
onMounted(() => {
  fetchRuns();
  fetchDivisions();
});
</script>

<template>
  <div>
    <VContainer fluid class="pa-6">
      <!-- ── Page Header ── -->
      <div
        class="d-flex align-center justify-space-between flex-wrap gap-4 mb-2"
      >
        <div>
          <h4 class="text-h5 font-weight-bold mb-1">Payroll Runs</h4>
          <p class="text-body-2 text-medium-emphasis mb-0">
            Create and manage monthly payroll runs per division. Generate
            official payroll documents from finalized runs.
          </p>
        </div>
        <div class="d-flex align-center gap-2">
          <VBtn
            color="primary"
            variant="outlined"
            prepend-icon="mdi-account-search-outline"
            @click="lookupOpen = true"
          >
            Find Employee
          </VBtn>
          <VBtn color="primary" prepend-icon="mdi-plus" @click="openCreate">
            New Payroll Run
          </VBtn>
        </div>
      </div>

      <!-- ── Summary Cards ── -->
      <VRow class="mb-5 mt-2" dense>
        <VCol cols="12" sm="4">
          <VCard variant="tonal" color="primary" rounded="lg" flat>
            <VCardText class="d-flex align-center gap-3 py-4">
              <VAvatar color="primary" variant="tonal" size="44" rounded="lg">
                <VIcon icon="mdi-file-document-multiple-outline" size="22" />
              </VAvatar>
              <div>
                <div class="text-h5 font-weight-bold">{{ runs.length }}</div>
                <div class="text-body-2 text-medium-emphasis">Total Runs</div>
              </div>
            </VCardText>
          </VCard>
        </VCol>

        <VCol cols="12" sm="4">
          <VCard variant="tonal" color="warning" rounded="lg" flat>
            <VCardText class="d-flex align-center gap-3 py-4">
              <VAvatar color="warning" variant="tonal" size="44" rounded="lg">
                <VIcon icon="mdi-pencil-outline" size="22" />
              </VAvatar>
              <div>
                <div class="text-h5 font-weight-bold">{{ totalDraft }}</div>
                <div class="text-body-2 text-medium-emphasis">Draft</div>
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
                <div class="text-h5 font-weight-bold">{{ totalFinalized }}</div>
                <div class="text-body-2 text-medium-emphasis">Finalized</div>
              </div>
            </VCardText>
          </VCard>
        </VCol>
      </VRow>

      <!-- ── Filter Pills ── -->
      <div class="d-flex gap-2 mb-3 flex-wrap">
        <VChip
          v-for="opt in [
            { label: 'All', value: 'All' },
            { label: 'Draft', value: 'draft' },
            { label: 'Finalized', value: 'finalized' },
          ]"
          :key="opt.value"
          :color="
            filterStatus === opt.value
              ? opt.value === 'finalized'
                ? 'success'
                : opt.value === 'draft'
                  ? 'warning'
                  : 'primary'
              : undefined
          "
          :variant="filterStatus === opt.value ? 'tonal' : 'outlined'"
          size="small"
          label
          style="cursor: pointer"
          @click="filterStatus = opt.value as typeof filterStatus"
        >
          {{ opt.label }}
        </VChip>
      </div>

      <!-- ── Table ── -->
      <BaseTable
        title="Payroll Runs"
        :headers="TABLE_HEADERS"
        :items="filteredItems"
        :loading="loading"
        :items-per-page="10"
        searchable
        :filter-keys="['payroll_no','period','division_name','section_name','fund_cluster','chargingText','status']"
        @edit="openDetail"
        @delete="openDeleteConfirm"
      >
        <!-- Payroll No + Period + Status -->
        <template #item.payroll_no="{ item }">
          <div class="py-2" style="white-space: nowrap">
            <div class="d-flex align-center gap-2">
              <span class="text-body-2 font-weight-medium font-monospace">{{
                item.payroll_no
              }}</span>
              <VChip
                :color="item.status === 'finalized' ? 'success' : 'warning'"
                size="x-small"
                variant="tonal"
                label
              >
                <VIcon
                  start
                  :icon="
                    item.status === 'finalized'
                      ? 'mdi-check-circle-outline'
                      : 'mdi-pencil-outline'
                  "
                  size="12"
                />
                {{ item.status === "finalized" ? "Finalized" : "Draft" }}
              </VChip>
            </div>
            <div class="d-flex align-center gap-1 text-caption text-medium-emphasis mt-1">
              <VIcon icon="mdi-calendar-month-outline" size="13" />
              {{ item.period }}
            </div>
          </div>
        </template>

        <!-- Section / Division -->
        <template #item.division_name="{ item }">
          <div class="d-flex align-center gap-2">
            <VIcon icon="mdi-domain" size="15" class="text-medium-emphasis" />
            <div style="min-width: 0">
              <div
                v-if="item.section_names?.length"
                class="d-flex align-center gap-2 flex-nowrap"
              >
                <span class="text-body-2 text-truncate" style="max-width: 260px">
                  {{ item.section_names[0] }}
                  <VTooltip activator="parent" location="top" max-width="420">
                    {{ item.section_names[0] }}
                  </VTooltip>
                </span>
                <VChip
                  v-if="item.section_names.length > 1"
                  size="x-small"
                  variant="tonal"
                  color="primary"
                  label
                  class="flex-shrink-0"
                >
                  +{{ item.section_names.length - 1 }} more
                  <VTooltip activator="parent" location="top" max-width="420">
                    <div
                      v-for="name in item.section_names"
                      :key="name"
                      class="text-caption"
                    >
                      • {{ name }}
                    </div>
                  </VTooltip>
                </VChip>
              </div>
              <div
                v-else-if="item.section_name"
                class="text-body-2 text-truncate"
                style="max-width: 300px"
              >
                {{ item.section_name }}
                <VTooltip activator="parent" location="top" max-width="420">
                  {{ item.section_name }}
                </VTooltip>
              </div>
              <div
                class="d-flex align-center gap-1 text-caption text-medium-emphasis text-truncate"
                style="max-width: 300px"
                :class="{ 'text-body-2': !item.section_name && !item.section_names?.length }"
              >
                <VIcon
                  v-if="item.section_name || item.section_names?.length"
                  icon="mdi-subdirectory-arrow-right"
                  size="11"
                />
                {{ item.division_name }}
              </div>
            </div>
          </div>
        </template>

        <!-- Fund Cluster: first chip + "+N" -->
        <template #item.fund_cluster="{ item }">
          <div class="d-flex align-center gap-1 flex-nowrap">
            <VChip
              size="x-small"
              variant="tonal"
              label
              class="text-truncate"
              style="max-width: 170px"
            >
              {{ item.fundClusterList[0] || "—" }}
            </VChip>
            <VChip
              v-if="item.fundClusterList.length > 1"
              size="x-small"
              variant="tonal"
              color="primary"
              label
              class="flex-shrink-0"
            >
              +{{ item.fundClusterList.length - 1 }}
              <VTooltip activator="parent" location="top" max-width="360">
                <div
                  v-for="fc in item.fundClusterList"
                  :key="fc"
                  class="text-caption"
                >
                  • {{ fc }}
                </div>
              </VTooltip>
            </VChip>
          </div>
        </template>

        <!-- Employee count -->
        <template #item.employee_count="{ item }">
          <VChip color="primary" size="small" variant="tonal" label>
            {{ item.employee_count }}
          </VChip>
        </template>

        <!-- Actions -->
        <template #item.actions="{ item }">
          <div class="d-flex align-center justify-center gap-1">
            <VBtn
              icon
              size="small"
              variant="text"
              color="primary"
              @click.stop="openDetail(item)"
            >
              <VIcon size="18">mdi-eye-outline</VIcon>
              <VTooltip activator="parent" location="top"
                >View Details</VTooltip
              >
            </VBtn>
            <VMenu v-if="item.status === 'finalized'">
              <template #activator="{ props }">
                <VBtn
                  icon
                  size="small"
                  variant="text"
                  color="indigo"
                  v-bind="props"
                  @click.stop
                >
                  <VIcon size="18">mdi-file-pdf-box</VIcon>
                  <VTooltip activator="parent" location="top"
                    >Generate Documents</VTooltip
                  >
                </VBtn>
              </template>
              <VList density="compact">
                <VListItem
                  v-if="item.employee_count > 1"
                  @click="openDocDialog('payroll_sheet', item)"
                >
                  <template #prepend
                    ><VIcon size="16" class="mr-2"
                      >mdi-file-table-outline</VIcon
                    ></template
                  >
                  <VListItemTitle class="text-body-2"
                    >Payroll Sheet</VListItemTitle
                  >
                </VListItem>
                <VListItem @click="openDocDialog('ors', item)">
                  <template #prepend
                    ><VIcon size="16" class="mr-2"
                      >mdi-file-document-outline</VIcon
                    ></template
                  >
                  <VListItemTitle class="text-body-2"
                    >Obligation Request & Status</VListItemTitle
                  >
                </VListItem>
                <VListItem @click="openDocDialog('dv', item)">
                  <template #prepend
                    ><VIcon size="16" class="mr-2"
                      >mdi-receipt-text-outline</VIcon
                    ></template
                  >
                  <VListItemTitle class="text-body-2"
                    >Disbursement Voucher</VListItemTitle
                  >
                </VListItem>
              </VList>
            </VMenu>
            <VBtn
              v-if="item.status === 'draft'"
              icon
              size="small"
              variant="text"
              color="error"
              @click.stop="openDeleteConfirm(item)"
            >
              <VIcon size="18">mdi-delete-outline</VIcon>
              <VTooltip activator="parent" location="top">Delete</VTooltip>
            </VBtn>
          </div>
        </template>
      </BaseTable>
    </VContainer>

    <!-- ── Create Modal ── -->
    <BaseModal
      v-model="modalOpen"
      title="New Payroll Run"
      width="620"
      :persistent="true"
      :loading="modalLoading"
      confirm-text="Create Payroll Run"
      cancel-text="Cancel"
      @confirm="handleCreate"
      @cancel="modalOpen = false"
    >
      <VRow dense>
        <!-- Info -->
        <VCol cols="12">
          <VAlert
            type="info"
            variant="tonal"
            density="compact"
            icon="mdi-information-outline"
            class="mb-2"
          >
            A payroll run covers <strong>one division</strong> for
            <strong>one month</strong>, and can span
            <strong>one or more sections</strong> within that division. You can
            add more details (SAA No., ORS No., etc.) after creation.
          </VAlert>
        </VCol>

        <!-- Period -->
        <VCol cols="12" class="mt-1">
          <p
            class="text-caption text-medium-emphasis font-weight-medium text-uppercase mb-0"
          >
            Period Covered
          </p>
          <VDivider class="mt-1 mb-3" />
        </VCol>

        <VCol cols="12" sm="6">
          <VSelect
            v-model="form.period_month"
            label="Month"
            :items="MONTH_OPTIONS"
            item-title="title"
            item-value="value"
            variant="outlined"
            density="compact"
            prepend-inner-icon="mdi-calendar-month-outline"
            :error-messages="formErrors.period_month"
          />
        </VCol>

        <VCol cols="12" sm="6">
          <VSelect
            v-model="form.period_year"
            label="Year"
            :items="YEAR_OPTIONS"
            variant="outlined"
            density="compact"
            prepend-inner-icon="mdi-calendar-outline"
            :error-messages="formErrors.period_year"
          />
        </VCol>

        <!-- Division -->
        <VCol cols="12" class="mt-2">
          <p
            class="text-caption text-medium-emphasis font-weight-medium text-uppercase mb-0"
          >
            Division
          </p>
          <VDivider class="mt-1 mb-3" />
        </VCol>

        <VCol cols="12">
          <VSelect
            v-model="form.division_id"
            label="Division"
            :items="divisionOptions"
            item-title="title"
            item-value="value"
            variant="outlined"
            density="compact"
            prepend-inner-icon="mdi-domain"
            :error-messages="formErrors.division_id"
            hint="Employees will be grouped by Division → Section inside the run."
            persistent-hint
          />
        </VCol>

        <VCol cols="12">
          <VSelect
            v-model="form.section_ids"
            label="Sections"
            :items="sectionOptions"
            item-title="title"
            item-value="value"
            variant="outlined"
            density="compact"
            prepend-inner-icon="mdi-account-group-outline"
            multiple
            chips
            closable-chips
            :loading="sectionsLoading"
            :disabled="!form.division_id || sectionsLoading"
            :error-messages="formErrors.section_ids"
            hint="Select one or more sections for this payroll run."
            persistent-hint
            :no-data-text="
              form.division_id
                ? 'No sections found for this division.'
                : 'Select a division first.'
            "
          />
        </VCol>

        <!-- Roster preview -->
        <VCol v-if="form.section_ids.length" cols="12" class="mt-2">
          <VCard variant="outlined" rounded="lg">
            <div class="d-flex align-center flex-wrap gap-2 px-4 py-2">
              <VIcon icon="mdi-account-multiple-outline" size="18" class="text-medium-emphasis" />
              <span class="text-body-2 font-weight-medium">
                Employees in selected sections
              </span>
              <VProgressCircular v-if="rosterLoading" indeterminate size="14" width="2" />
              <VSpacer />
              <template v-if="!rosterLoading && !rosterError">
                <VChip size="x-small" color="primary" variant="tonal" label>
                  {{ rosterTotal }} employee{{ rosterTotal === 1 ? "" : "s" }}
                </VChip>
                <VChip
                  v-if="rosterInOtherRuns"
                  size="x-small"
                  color="warning"
                  variant="tonal"
                  label
                >
                  {{ rosterInOtherRuns }} already in a run
                </VChip>
              </template>
            </div>

            <VDivider />

            <VAlert
              v-if="rosterError"
              type="error"
              variant="tonal"
              density="compact"
              class="ma-3 text-body-2"
            >
              {{ rosterError }}
            </VAlert>

            <VExpansionPanels
              v-else-if="roster.length"
              variant="accordion"
              flat
              multiple
              style="max-height: 280px; overflow-y: auto"
            >
              <VExpansionPanel v-for="sec in roster" :key="sec.section_id">
                <VExpansionPanelTitle class="py-2" style="min-height: 40px">
                  <div class="d-flex align-center gap-2 w-100 pr-2">
                    <span class="text-body-2 text-truncate">{{ sec.section_name }}</span>
                    <VSpacer />
                    <VChip size="x-small" variant="tonal" label class="flex-shrink-0">
                      {{ sec.employees.length }}
                    </VChip>
                    <VChip
                      v-if="sec.employees.some((e) => e.runs.length)"
                      size="x-small"
                      color="warning"
                      variant="tonal"
                      label
                      class="flex-shrink-0"
                    >
                      {{ sec.employees.filter((e) => e.runs.length).length }} in run
                    </VChip>
                  </div>
                </VExpansionPanelTitle>
                <VExpansionPanelText>
                  <div
                    v-if="!sec.employees.length"
                    class="text-caption text-medium-emphasis py-1"
                  >
                    No active JO employees in this section.
                  </div>
                  <div
                    v-for="emp in sec.employees"
                    :key="emp.emp_id"
                    class="d-flex align-center justify-space-between gap-2 py-1"
                  >
                    <div style="min-width: 0">
                      <div class="text-body-2 text-truncate">{{ emp.name }}</div>
                      <div class="text-caption text-medium-emphasis text-truncate">
                        {{ emp.position }}
                      </div>
                    </div>
                    <div class="d-flex flex-wrap justify-end gap-1 flex-shrink-0">
                      <VChip
                        v-for="run in emp.runs"
                        :key="run.id"
                        :color="run.status === 'finalized' ? 'success' : 'warning'"
                        size="x-small"
                        variant="tonal"
                        label
                      >
                        {{ run.payroll_no }} · {{ run.status === "finalized" ? "Finalized" : "Draft" }}
                      </VChip>
                    </div>
                  </div>
                </VExpansionPanelText>
              </VExpansionPanel>
            </VExpansionPanels>

            <div
              v-else-if="!rosterLoading"
              class="text-caption text-medium-emphasis px-4 py-3"
            >
              No employees found.
            </div>
          </VCard>
        </VCol>

        <!-- Fund Cluster per Section -->
        <VCol cols="12" class="mt-3">
          <p
            class="text-caption text-medium-emphasis font-weight-medium text-uppercase mb-0"
          >
            Budget Information
          </p>
          <VDivider class="mt-1 mb-3" />
        </VCol>

        <VCol v-for="sec in selectedSections" :key="sec.id" cols="12">
          <VTextField
            v-model="form.fund_clusters[sec.id]"
            :label="`Fund Cluster — ${sec.station}`"
            variant="outlined"
            density="compact"
            prepend-inner-icon="mdi-bank-outline"
            hint="e.g. 01, 02, 03"
            persistent-hint
          />
        </VCol>

        <VCol cols="12" v-if="!selectedSections.length">
          <p class="text-caption text-medium-emphasis">
            Select at least one section above to enter its fund cluster.
          </p>
        </VCol>

        <VCol cols="12" v-if="formErrors.fund_clusters">
          <VAlert
            type="error"
            variant="tonal"
            density="compact"
            class="text-body-2"
          >
            {{ formErrors.fund_clusters }}
          </VAlert>
        </VCol>

        <!-- Optional reference numbers -->
        <VCol cols="12" class="mt-3">
          <p
            class="text-caption text-medium-emphasis font-weight-medium text-uppercase mb-0"
          >
            Reference Numbers
            <span class="text-lowercase font-weight-regular"
              >(optional — can be filled later)</span
            >
          </p>
          <VDivider class="mt-1 mb-3" />
        </VCol>

        <VCol cols="12" sm="6">
          <VTextField
            v-model="form.saa_no"
            label="SAA No."
            variant="outlined"
            density="compact"
            prepend-inner-icon="mdi-pound"
            hint="Mirrors Fund Cluster(s)"
            persistent-hint
            readonly
          />
        </VCol>

        <VCol cols="12" sm="6">
          <VTextField
            v-model="form.ors_no"
            label="ORS/BURS No."
            variant="outlined"
            density="compact"
            prepend-inner-icon="mdi-pound"
            hint="Obligation Request & Status"
            persistent-hint
          />
        </VCol>

        <VCol cols="12" sm="6">
          <VTextField
            v-model="form.dv_no"
            label="DV No."
            variant="outlined"
            density="compact"
            prepend-inner-icon="mdi-pound"
            hint="Disbursement Voucher number"
            persistent-hint
          />
        </VCol>

        <VCol cols="12" sm="6">
          <VTextField
            v-model="form.jev_no"
            label="JEV No."
            variant="outlined"
            density="compact"
            prepend-inner-icon="mdi-pound"
            hint="Journal Entry Voucher number"
            persistent-hint
          />
        </VCol>
      </VRow>
    </BaseModal>

    <!-- ── Employee Lookup ── -->
    <EmployeeLookupDialog v-model="lookupOpen" />

    <!-- ── Delete Confirmation ── -->
    <VDialog v-model="confirmDeleteDialog" max-width="420" persistent>
      <VCard rounded="lg">
        <VCardText class="pa-6">
          <div class="d-flex align-center gap-3 mb-4">
            <VAvatar color="error" variant="tonal" size="44" rounded="lg">
              <VIcon icon="mdi-delete-outline" size="22" />
            </VAvatar>
            <div>
              <div class="text-body-1 font-weight-medium">
                Delete Payroll Run?
              </div>
              <div class="text-caption text-medium-emphasis">
                This action cannot be undone.
              </div>
            </div>
          </div>
          <p class="text-body-2 text-medium-emphasis mb-0">
            You are about to delete payroll run
            <strong class="text-high-emphasis">{{
              deleteTarget?.payroll_no
            }}</strong>
            for
            <strong class="text-high-emphasis">{{
              deleteTarget?.division_name
            }}</strong>
            —
            {{ deleteTarget ? MONTH_NAMES[deleteTarget.period_month - 1] : "" }}
            {{ deleteTarget?.period_year }}. All associated data will be
            permanently removed.
          </p>
        </VCardText>
        <VDivider />
        <VCardActions class="justify-end pa-4 gap-2">
          <VBtn
            variant="text"
            :disabled="deleteLoading"
            @click="confirmDeleteDialog = false"
            >Cancel</VBtn
          >
          <VBtn
            color="error"
            variant="tonal"
            :loading="deleteLoading"
            @click="executeDelete"
          >
            <VIcon start size="16">mdi-delete-outline</VIcon>
            Yes, Delete
          </VBtn>
        </VCardActions>
      </VCard>
    </VDialog>
    <!-- ── Document Generation Dialog ── -->
    <VDialog v-model="docDialog" max-width="500" persistent>
      <VCard rounded="lg">
        <VCardText class="pa-6">
          <div class="d-flex align-center gap-3 mb-4">
            <VAvatar
              :color="
                docType === 'payroll_sheet'
                  ? 'primary'
                  : docType === 'ors'
                    ? 'indigo'
                    : 'deep-purple'
              "
              variant="tonal"
              size="44"
              rounded="lg"
            >
              <VIcon
                :icon="
                  docType === 'payroll_sheet'
                    ? 'mdi-file-table-outline'
                    : docType === 'ors'
                      ? 'mdi-file-document-outline'
                      : 'mdi-receipt-text-outline'
                "
                size="22"
              />
            </VAvatar>
            <div>
              <div class="text-body-1 font-weight-medium">
                Generate {{ docTypeLabel }}
              </div>
              <div class="text-caption text-medium-emphasis">
                {{ docTarget?.payroll_no }} — {{ docPeriodLabel }}
              </div>
            </div>
          </div>

          <VSkeletonLoader
            v-if="sigsLoading"
            type="list-item-two-line, list-item-two-line"
          />

          <template v-else>
            <template v-if="docType !== 'ors'">
              <p
                class="text-caption text-medium-emphasis font-weight-medium text-uppercase mb-1"
              >
                {{ approvedByLabel }}
              </p>
              <VAutocomplete
                v-model="selectedApprovedBy"
                :items="approvedByOptions"
                item-title="title"
                item-value="value"
                variant="outlined"
                density="compact"
                prepend-inner-icon="mdi-account-check-outline"
                hide-details
                clearable
                class="mb-2"
              >
                <template #selection="{ item }">
                  <div class="d-flex align-center gap-2 py-1">
                    <VAvatar
                      v-if="!item.raw.vacant"
                      :color="avatarColor(item.raw.value)"
                      variant="tonal"
                      size="24"
                    >
                      <span style="font-size: 10px; font-weight: 600">{{
                        initials(item.raw.title)
                      }}</span>
                    </VAvatar>
                    <VAvatar v-else color="default" variant="tonal" size="24">
                      <VIcon size="14">mdi-account-off-outline</VIcon>
                    </VAvatar>
                    <div>
                      <span class="text-body-2 font-weight-medium">{{
                        item.raw.title
                      }}</span>
                      <span
                        v-if="item.raw.subtitle"
                        class="text-caption text-medium-emphasis ml-2"
                        >{{ item.raw.subtitle }}</span
                      >
                    </div>
                  </div>
                </template>
                <template #item="{ item, props }">
                  <VListItem v-bind="props" :title="undefined" class="py-2">
                    <template #prepend>
                      <VAvatar
                        v-if="!item.raw.vacant"
                        :color="avatarColor(item.raw.value)"
                        variant="tonal"
                        size="36"
                        class="mr-3"
                      >
                        <span style="font-size: 12px; font-weight: 600">{{
                          initials(item.raw.title)
                        }}</span>
                      </VAvatar>
                      <VAvatar
                        v-else
                        color="default"
                        variant="tonal"
                        size="36"
                        class="mr-3"
                      >
                        <VIcon size="18">mdi-account-off-outline</VIcon>
                      </VAvatar>
                    </template>
                    <VListItemTitle class="text-body-2 font-weight-medium">{{
                      item.raw.title
                    }}</VListItemTitle>
                    <VListItemSubtitle
                      v-if="item.raw.subtitle"
                      class="text-caption"
                      >{{ item.raw.subtitle }}</VListItemSubtitle
                    >
                  </VListItem>
                </template>
              </VAutocomplete>
              <VAlert
                v-if="selectedApprovedBy === null"
                type="warning"
                variant="tonal"
                density="compact"
                icon="mdi-account-off-outline"
                class="mb-4 text-body-2"
              >
                No Approving Authority selected — the document will generate
                with a blank signature line.
              </VAlert>
              <div v-else class="mb-4" />
            </template>

            <p
              class="text-caption text-medium-emphasis font-weight-medium text-uppercase mb-2"
            >
              Certified By
            </p>

            <div class="d-flex flex-column gap-3">
              <div
                v-for="(label, i) in certifiedSlotLabels"
                :key="i"
                class="d-flex flex-column gap-1"
              >
                <span class="text-caption text-medium-emphasis">{{
                  label
                }}</span>
                <VAutocomplete
                  v-model="selectedCertifiedBy[i]"
                  :items="certifiedOptions"
                  item-title="title"
                  item-value="value"
                  variant="outlined"
                  density="compact"
                  prepend-inner-icon="mdi-account-multiple-check-outline"
                  placeholder="Select signatory..."
                  hide-details
                  clearable
                >
                  <template #selection="{ item }">
                    <div class="d-flex align-center gap-2 py-1">
                      <VAvatar
                        :color="avatarColor(item.raw.value)"
                        variant="tonal"
                        size="24"
                      >
                        <span style="font-size: 10px; font-weight: 600">{{
                          initials(item.raw.title)
                        }}</span>
                      </VAvatar>
                      <div>
                        <span class="text-body-2 font-weight-medium">{{
                          item.raw.title
                        }}</span>
                        <span class="text-caption text-medium-emphasis ml-2">{{
                          item.raw.subtitle
                        }}</span>
                      </div>
                    </div>
                  </template>
                  <template #item="{ item, props }">
                    <VListItem v-bind="props" :title="undefined" class="py-2">
                      <template #prepend>
                        <VAvatar
                          :color="avatarColor(item.raw.value)"
                          variant="tonal"
                          size="36"
                          class="mr-3"
                        >
                          <span style="font-size: 12px; font-weight: 600">{{
                            initials(item.raw.title)
                          }}</span>
                        </VAvatar>
                      </template>
                      <VListItemTitle class="text-body-2 font-weight-medium">{{
                        item.raw.title
                      }}</VListItemTitle>
                      <VListItemSubtitle class="text-caption">{{
                        item.raw.subtitle
                      }}</VListItemSubtitle>
                    </VListItem>
                  </template>
                </VAutocomplete>
              </div>
            </div>
          </template>
        </VCardText>

        <VDivider />
       <VCardActions class="justify-end pa-4 gap-2">
        <VBtn variant="text" :disabled="docGenerateLoading || excelLoading" @click="docDialog = false">Cancel</VBtn>
        <VBtn
          color="success" variant="tonal" prepend-icon="mdi-file-excel-box"
          :loading="excelLoading" :disabled="docGenerateLoading"
          @click="generateExcelDocument"
        >
          Export Excel
        </VBtn>
        <VBtn
          :color="docType === 'payroll_sheet' ? 'primary' : docType === 'ors' ? 'indigo' : 'deep-purple'"
          variant="tonal" prepend-icon="mdi-file-pdf-box" :loading="docGenerateLoading" :disabled="excelLoading"
          @click="generateDocument"
        >
          Generate PDF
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
    <!-- ── DTR Not Saved Dialog ── -->
    <VDialog v-model="dtrNotSavedDialog" max-width="460" persistent>
      <VCard rounded="lg">
        <VCardText class="pa-6">
          <div class="d-flex align-center gap-3 mb-4">
            <VAvatar color="warning" variant="tonal" size="44" rounded="lg">
              <VIcon icon="mdi-calendar-alert-outline" size="22" />
            </VAvatar>
            <div>
              <div class="text-body-1 font-weight-medium">
                DTR Not Yet Saved
              </div>
              <div class="text-caption text-medium-emphasis">
                {{ dtrNotSavedPeriod }}
              </div>
            </div>
          </div>
          <VAlert
            type="warning"
            variant="tonal"
            density="compact"
            icon="mdi-alert-outline"
            class="mb-4 text-body-2"
          >
            {{ dtrNotSavedMessage }}
          </VAlert>
          <p class="text-body-2 text-medium-emphasis mb-0">
            Go to the <strong class="text-high-emphasis">DTR module</strong> and
            click <strong class="text-high-emphasis">Save DTR</strong> for
            <strong class="text-high-emphasis">{{ dtrNotSavedPeriod }}</strong>
            first, then come back to create this payroll run.
          </p>
        </VCardText>
        <VDivider />
        <VCardActions class="justify-end pa-4 gap-2">
          <VBtn variant="text" @click="dtrNotSavedDialog = false">Cancel</VBtn>
          <VBtn
            color="warning"
            variant="tonal"
            prepend-icon="mdi-clock-outline"
            @click="
              dtrNotSavedDialog = false;
              router.push('/dtr');
            "
          >
            Go to DTR Module
          </VBtn>
        </VCardActions>
      </VCard>
    </VDialog>
  </div>
</template>
