<script setup lang="ts">
import axios from "@axios";
import {
  parseGovIdFile,
  type GovAgency,
  type GovIdFileSummary,
} from "@/utils/govIdImport";

type Status = "new" | "conflict" | "choice" | "same" | "unmatched" | "invalid";

interface PreviewRow {
  key: number;
  status: Status;
  agency: GovAgency;
  file_name: string;
  engas_no: string | null;
  source: string;
  number: string;
  emp_id?: number;
  emp_name?: string;
  current?: string | null;
  method?: "engas" | "name" | "fuzzy";
  options?: string[];
}

const model = defineModel<boolean>({ default: false });
const emit = defineEmits<{ (e: "imported"): void }>();

const AGENCY_LABEL: Record<GovAgency, string> = {
  sss: "SSS",
  pagibig: "Pag-IBIG",
  philhealth: "PhilHealth",
  tin: "TIN",
};

const STATUS_META: Record<Status, { label: string; color: string; hint: string }> = {
  new: { label: "New", color: "success", hint: "Blank in HRMIS — will be filled." },
  conflict: { label: "Different", color: "warning", hint: "HRMIS has a different number. Tick only the ones the file has right." },
  choice: { label: "Needs choice", color: "error", hint: "The files have 2+ numbers for the same person. Pick one or skip." },
  same: { label: "Same", color: "default", hint: "Already in HRMIS — nothing to do." },
  unmatched: { label: "Not matched", color: "secondary", hint: "No JO employee found by ENGAS No. or name. Fix in HRMIS by hand if needed." },
  invalid: { label: "Invalid", color: "error", hint: "Wrong number of digits in the file — check the source sheet." },
};
const STATUS_ORDER: Status[] = ["new", "conflict", "choice", "same", "unmatched", "invalid"];

const step = ref<1 | 2 | 3>(1);
const files = ref<File[]>([]);
const parsing = ref(false);
const summaries = ref<GovIdFileSummary[]>([]);
const includeAgencies = ref<GovAgency[]>(["sss", "pagibig", "philhealth", "tin"]);
const previewLoading = ref(false);
const preview = ref<PreviewRow[]>([]);
const tab = ref<Status>("new");
const selected = ref<number[]>([]); // keys of rows to apply (new / conflict)
const choices = ref<Record<string, number | null>>({}); // "empId|agency" -> chosen row key
const applying = ref(false);
const result = ref<{ updated: number; fields: Record<GovAgency, number>; skipped: string[] } | null>(null);
const error = ref("");

const foundAgencies = computed(() => {
  const set = new Set<GovAgency>();
  summaries.value.forEach((s) => (Object.keys(s.totals) as GovAgency[]).forEach((a) => set.add(a)));
  return [...set];
});

const rowsToSend = computed(() =>
  summaries.value.flatMap((s) => s.rows).filter((r) => includeAgencies.value.includes(r.agency)),
);

const counts = computed(() => {
  const c = Object.fromEntries(STATUS_ORDER.map((s) => [s, 0])) as Record<Status, number>;
  preview.value.forEach((r) => c[r.status]++);
  return c;
});

const tabRows = computed(() => preview.value.filter((r) => r.status === tab.value));

/* "Needs choice" rows grouped per employee + agency */
const choiceGroups = computed(() => {
  const groups: Record<string, PreviewRow[]> = {};
  preview.value
    .filter((r) => r.status === "choice")
    .forEach((r) => (groups[`${r.emp_id}|${r.agency}`] ??= []).push(r));
  return Object.entries(groups).map(([key, rows]) => ({ key, rows }));
});

const itemsToApply = computed(() => {
  const keys = new Set(selected.value);
  Object.values(choices.value).forEach((k) => k !== null && keys.add(k));
  return preview.value
    .filter((r) => keys.has(r.key) && r.emp_id)
    .map((r) => ({ emp_id: r.emp_id!, agency: r.agency, number: r.number }));
});

const applyEmployeeCount = computed(() => new Set(itemsToApply.value.map((i) => i.emp_id)).size);

const HEADERS = computed(() => {
  const h = [
    { title: "Employee", key: "emp_name" },
    { title: "ID", key: "agency" },
    { title: "Number in file", key: "number" },
  ];
  if (tab.value === "conflict") h.push({ title: "In HRMIS now", key: "current" });
  if (tab.value === "unmatched" || tab.value === "invalid")
    h.splice(0, 1, { title: "Name in file", key: "file_name" });
  h.push({ title: "Matched by", key: "method" }, { title: "Source", key: "source" });
  return h;
});

function reset() {
  step.value = 1;
  files.value = [];
  summaries.value = [];
  preview.value = [];
  selected.value = [];
  choices.value = {};
  result.value = null;
  error.value = "";
  tab.value = "new";
}

watch(model, (open) => open && reset());

async function onFiles(list: File[] | File | null) {
  const arr = Array.isArray(list) ? list : list ? [list] : [];
  summaries.value = [];
  error.value = "";
  if (!arr.length) return;
  parsing.value = true;
  try {
    summaries.value = await Promise.all(arr.map(parseGovIdFile));
    if (!summaries.value.some((s) => s.rows.length))
      error.value =
        "No SSS / Pag-IBIG / PhilHealth / TIN columns found. The sheet needs a header row with the number column and a NAME (or LAST NAME / FIRST NAME, or ENGAS NO.) column.";
  } catch {
    error.value = "Couldn't read the file. Save it as .xlsx and try again.";
  } finally {
    parsing.value = false;
  }
}

async function loadPreview() {
  previewLoading.value = true;
  error.value = "";
  try {
    const { data } = await axios.post("/api/gov-ids/import/preview", {
      rows: rowsToSend.value.map((r) => ({
        agency: r.agency,
        number: r.number,
        engas_no: r.engas_no ?? null,
        name: r.name ?? null,
        last_name: r.last_name ?? null,
        first_name: r.first_name ?? null,
        file: r.file,
        sheet: r.sheet,
        row: r.row,
      })),
    });
    preview.value = (data.data ?? []).map((r: Omit<PreviewRow, "key">, i: number) => ({ ...r, key: i }));
    // Defaults: fill blanks matched by ENGAS No. or exact name; leave fuzzy + conflicts for review.
    selected.value = preview.value
      .filter((r) => r.status === "new" && r.method !== "fuzzy")
      .map((r) => r.key);
    choices.value = Object.fromEntries(choiceGroups.value.map((g) => [g.key, null]));
    tab.value = STATUS_ORDER.find((s) => counts.value[s] > 0) ?? "new";
    step.value = 2;
  } catch (err: any) {
    error.value = err.response?.data?.message ?? "Failed to preview the import.";
  } finally {
    previewLoading.value = false;
  }
}

async function apply() {
  if (!itemsToApply.value.length) return;
  applying.value = true;
  error.value = "";
  try {
    const { data } = await axios.post("/api/gov-ids/import/apply", { items: itemsToApply.value });
    result.value = data.data;
    step.value = 3;
    emit("imported");
  } catch (err: any) {
    error.value = err.response?.data?.message ?? "Import failed. Nothing was saved for the failed request.";
  } finally {
    applying.value = false;
  }
}

const selectable = (r: PreviewRow) => r.status === "new" || r.status === "conflict";
</script>

<template>
  <VDialog v-model="model" max-width="980" persistent scrollable>
    <VCard rounded="lg">
      <VCardTitle class="d-flex align-center gap-3 pa-5 pb-3">
        <VAvatar color="primary" variant="tonal" size="40" rounded="lg">
          <VIcon icon="mdi-card-account-details-outline" size="20" />
        </VAvatar>
        <div>
          <div class="text-body-1 font-weight-medium">Import Government IDs</div>
          <div class="text-caption text-medium-emphasis">
            SSS · Pag-IBIG · PhilHealth · TIN from your remittance spreadsheets → HRMIS
          </div>
        </div>
        <VSpacer />
        <VBtn icon variant="text" size="small" :disabled="applying" @click="model = false">
          <VIcon>mdi-close</VIcon>
        </VBtn>
      </VCardTitle>
      <VDivider />

      <VCardText class="pa-5" style="min-height: 360px">
        <VAlert v-if="error" type="error" variant="tonal" density="compact" class="mb-4 text-body-2">
          {{ error }}
        </VAlert>

        <!-- ── Step 1: files ── -->
        <template v-if="step === 1">
          <VFileInput
            v-model="files"
            label="Choose .xlsx files"
            accept=".xlsx,.xls"
            multiple
            chips
            variant="outlined"
            density="compact"
            prepend-icon=""
            prepend-inner-icon="mdi-file-excel-outline"
            :loading="parsing"
            hint="All sheets are read. People repeated across monthly sheets are counted once. Files stay on your computer — only the extracted names and numbers are sent."
            persistent-hint
            @update:model-value="onFiles"
          />

          <div v-if="summaries.length" class="mt-5 d-flex flex-column gap-3">
            <VCard v-for="s in summaries" :key="s.file" variant="outlined" rounded="lg">
              <VCardText class="py-3">
                <div class="d-flex align-center flex-wrap gap-2">
                  <VIcon icon="mdi-file-excel-outline" size="18" color="success" />
                  <span class="text-body-2 font-weight-medium">{{ s.file }}</span>
                  <VSpacer />
                  <VChip
                    v-for="(n, a) in s.totals"
                    :key="a"
                    size="small"
                    variant="tonal"
                    color="primary"
                    label
                  >
                    {{ AGENCY_LABEL[a as GovAgency] }}: {{ n }}
                  </VChip>
                  <VChip v-if="!s.rows.length" size="small" variant="tonal" color="error" label>
                    Nothing found
                  </VChip>
                </div>
                <div v-if="s.sheets.length" class="text-caption text-medium-emphasis mt-1">
                  From {{ s.sheets.length }} sheet{{ s.sheets.length === 1 ? "" : "s" }}:
                  {{ s.sheets.map((x) => x.sheet.trim()).join(", ") }}
                </div>
              </VCardText>
            </VCard>

            <div v-if="foundAgencies.length" class="d-flex align-center flex-wrap gap-4">
              <span class="text-body-2 text-medium-emphasis">Import:</span>
              <VCheckbox
                v-for="a in foundAgencies"
                :key="a"
                v-model="includeAgencies"
                :value="a"
                :label="AGENCY_LABEL[a]"
                density="compact"
                hide-details
              />
            </div>
          </div>
        </template>

        <!-- ── Step 2: preview ── -->
        <template v-else-if="step === 2">
          <VTabs v-model="tab" density="compact" class="mb-2">
            <VTab v-for="s in STATUS_ORDER" :key="s" :value="s" :disabled="!counts[s]">
              {{ STATUS_META[s].label }}
              <VChip size="x-small" class="ml-2" :color="STATUS_META[s].color" variant="tonal">
                {{ counts[s] }}
              </VChip>
            </VTab>
          </VTabs>
          <p class="text-caption text-medium-emphasis mb-3">{{ STATUS_META[tab].hint }}</p>

          <!-- Needs choice: one card per employee + ID -->
          <div v-if="tab === 'choice'" class="d-flex flex-column gap-2">
            <VCard v-for="g in choiceGroups" :key="g.key" variant="outlined" rounded="lg">
              <VCardText class="py-2">
                <div class="text-body-2 font-weight-medium">
                  {{ g.rows[0].emp_name }} · {{ AGENCY_LABEL[g.rows[0].agency] }}
                  <span v-if="g.rows[0].current" class="text-caption text-medium-emphasis">
                    (HRMIS now: {{ g.rows[0].current }})
                  </span>
                </div>
                <VRadioGroup v-model="choices[g.key]" inline density="compact" hide-details>
                  <VRadio v-for="r in g.rows" :key="r.key" :value="r.key">
                    <template #label>
                      <span class="font-monospace text-body-2">{{ r.number }}</span>
                      <span class="text-caption text-medium-emphasis ml-1">({{ r.source }})</span>
                    </template>
                  </VRadio>
                  <VRadio :value="null" label="Skip" />
                </VRadioGroup>
              </VCardText>
            </VCard>
          </div>

          <VDataTable
            v-else
            v-model="selected"
            :headers="HEADERS"
            :items="tabRows"
            item-value="key"
            :show-select="tab === 'new' || tab === 'conflict'"
            :item-selectable="selectable"
            :items-per-page="25"
            density="compact"
            class="text-no-wrap"
          >
            <template #item.emp_name="{ item }">
              <div class="text-body-2">{{ item.emp_name }}</div>
              <div
                v-if="item.method === 'fuzzy'"
                class="text-caption text-warning"
              >
                File: {{ item.file_name }}
              </div>
            </template>
            <template #item.agency="{ item }">
              <VChip size="x-small" variant="tonal" label>{{ AGENCY_LABEL[item.agency] }}</VChip>
            </template>
            <template #item.number="{ item }">
              <span class="font-monospace">{{ item.number }}</span>
            </template>
            <template #item.current="{ item }">
              <span class="font-monospace text-medium-emphasis">{{ item.current }}</span>
            </template>
            <template #item.method="{ item }">
              <VChip
                v-if="item.method"
                size="x-small"
                :color="item.method === 'fuzzy' ? 'warning' : item.method === 'engas' ? 'primary' : undefined"
                variant="tonal"
                label
              >
                {{ item.method === "engas" ? "ENGAS No." : item.method === "name" ? "Name" : "Similar name — check" }}
              </VChip>
              <span v-else class="text-medium-emphasis">—</span>
            </template>
            <template #item.source="{ item }">
              <span class="text-caption text-medium-emphasis">{{ item.source }}</span>
            </template>
          </VDataTable>
        </template>

        <!-- ── Step 3: done ── -->
        <template v-else-if="result">
          <div class="text-center py-6">
            <VAvatar color="success" variant="tonal" size="56" class="mb-3">
              <VIcon icon="mdi-check" size="30" />
            </VAvatar>
            <div class="text-h6 mb-1">Updated {{ result.updated }} employee{{ result.updated === 1 ? "" : "s" }}</div>
            <div class="d-flex justify-center flex-wrap gap-2 mb-4">
              <VChip
                v-for="(n, a) in result.fields"
                v-show="n > 0"
                :key="a"
                size="small"
                variant="tonal"
                color="success"
                label
              >
                {{ AGENCY_LABEL[a as GovAgency] }}: {{ n }}
              </VChip>
            </div>
            <VAlert
              v-if="result.skipped.length"
              type="warning"
              variant="tonal"
              density="compact"
              class="text-left text-body-2"
            >
              Skipped {{ result.skipped.length }}: {{ result.skipped.join("; ") }}
            </VAlert>
          </div>
        </template>
      </VCardText>

      <VDivider />
      <VCardActions class="pa-4 gap-2">
        <span v-if="step === 2" class="text-body-2 text-medium-emphasis">
          {{ itemsToApply.length }} number{{ itemsToApply.length === 1 ? "" : "s" }} for
          {{ applyEmployeeCount }} employee{{ applyEmployeeCount === 1 ? "" : "s" }} selected
        </span>
        <VSpacer />
        <template v-if="step === 1">
          <VBtn variant="text" @click="model = false">Cancel</VBtn>
          <VBtn
            color="primary"
            variant="tonal"
            :disabled="!rowsToSend.length || parsing"
            :loading="previewLoading"
            @click="loadPreview"
          >
            Preview matches ({{ rowsToSend.length }})
          </VBtn>
        </template>
        <template v-else-if="step === 2">
          <VBtn variant="text" :disabled="applying" @click="step = 1">Back</VBtn>
          <VBtn
            color="primary"
            :disabled="!itemsToApply.length"
            :loading="applying"
            prepend-icon="mdi-database-import-outline"
            @click="apply"
          >
            Save to HRMIS
          </VBtn>
        </template>
        <VBtn v-else color="primary" variant="tonal" @click="model = false">Done</VBtn>
      </VCardActions>
    </VCard>
  </VDialog>
</template>
