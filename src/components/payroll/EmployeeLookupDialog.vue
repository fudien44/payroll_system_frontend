<script setup lang="ts">
import axios from "@axios";
import { useRouter } from "vue-router";

interface RunRef {
  id: number;
  payroll_no: string;
  status: "draft" | "finalized";
}

interface LookupEmployee {
  emp_id: number;
  name: string;
  position: string;
  division_id: number | null;
  division_name: string | null;
  section_id: number | null;
  section_name: string | null;
  runs: RunRef[];
}

const model = defineModel<boolean>({ default: false });

const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];
const MONTH_OPTIONS = MONTH_NAMES.map((title, i) => ({ title, value: i + 1 }));
const CURRENT_YEAR = new Date().getFullYear();
const YEAR_OPTIONS = Array.from({ length: 5 }, (_, i) => CURRENT_YEAR - 2 + i);

const router = useRouter();
const query = ref("");
const month = ref(new Date().getMonth() + 1);
const year = ref(CURRENT_YEAR);
const results = ref<LookupEmployee[]>([]);
const loading = ref(false);
const searched = ref(false);
const error = ref("");

let debounce: ReturnType<typeof setTimeout> | undefined;
let requestId = 0;

const periodLabel = computed(() => `${MONTH_NAMES[month.value - 1]} ${year.value}`);

async function search() {
  const q = query.value.trim();
  if (q.length < 2) {
    results.value = [];
    searched.value = false;
    return;
  }
  const id = ++requestId;
  loading.value = true;
  error.value = "";
  try {
    const { data } = await axios.get("/api/payroll-run/lookup/employees", {
      params: { q, month: month.value, year: year.value },
    });
    if (id !== requestId) return; // stale response
    results.value = data.data ?? [];
    searched.value = true;
  } catch {
    if (id !== requestId) return;
    error.value = "Failed to search employees.";
  } finally {
    if (id === requestId) loading.value = false;
  }
}

watch(query, () => {
  clearTimeout(debounce);
  debounce = setTimeout(search, 350);
});
watch([month, year], () => search());

watch(model, (open) => {
  if (!open) return;
  query.value = "";
  results.value = [];
  searched.value = false;
  error.value = "";
});

onBeforeUnmount(() => clearTimeout(debounce));

function openRun(run: RunRef) {
  model.value = false;
  router.push({ name: "payroll-run-detail", params: { id: run.id } });
}
</script>

<template>
  <VDialog v-model="model" max-width="640" scrollable>
    <VCard rounded="lg">
      <VCardTitle class="d-flex align-center gap-3 pa-5 pb-3">
        <VAvatar color="primary" variant="tonal" size="40" rounded="lg">
          <VIcon icon="mdi-account-search-outline" size="20" />
        </VAvatar>
        <div>
          <div class="text-body-1 font-weight-medium">Find Employee</div>
          <div class="text-caption text-medium-emphasis">
            Check an employee's section/division and payroll runs for a period
          </div>
        </div>
        <VSpacer />
        <VBtn icon variant="text" size="small" @click="model = false">
          <VIcon>mdi-close</VIcon>
        </VBtn>
      </VCardTitle>

      <div class="px-5 pb-3">
        <VRow dense>
          <VCol cols="12" sm="6">
            <VTextField
              v-model="query"
              label="Search name"
              placeholder="e.g. Dela Cruz Juan"
              variant="outlined"
              density="compact"
              prepend-inner-icon="mdi-magnify"
              autofocus
              clearable
              hide-details
              :loading="loading"
            />
          </VCol>
          <VCol cols="7" sm="3">
            <VSelect
              v-model="month"
              :items="MONTH_OPTIONS"
              label="Month"
              variant="outlined"
              density="compact"
              hide-details
            />
          </VCol>
          <VCol cols="5" sm="3">
            <VSelect
              v-model="year"
              :items="YEAR_OPTIONS"
              label="Year"
              variant="outlined"
              density="compact"
              hide-details
            />
          </VCol>
        </VRow>
      </div>

      <VDivider />

      <VCardText class="pa-0" style="min-height: 220px; max-height: 460px">
        <VAlert
          v-if="error"
          type="error"
          variant="tonal"
          density="compact"
          class="ma-4 text-body-2"
        >
          {{ error }}
        </VAlert>

        <div
          v-else-if="!searched"
          class="text-center text-body-2 text-medium-emphasis pa-10"
        >
          Type at least 2 letters of the employee's name.
        </div>

        <div
          v-else-if="!results.length"
          class="text-center text-body-2 text-medium-emphasis pa-10"
        >
          No active JO employee matches "{{ query }}".
        </div>

        <VList v-else density="compact" class="py-0">
          <template v-for="(emp, i) in results" :key="emp.emp_id">
            <VDivider v-if="i > 0" />
            <VListItem class="py-3">
              <div class="d-flex justify-space-between align-start flex-wrap gap-2">
                <div>
                  <div class="text-body-2 font-weight-medium">{{ emp.name }}</div>
                  <div class="text-caption text-medium-emphasis">{{ emp.position }}</div>
                  <div class="d-flex align-center gap-1 text-body-2 mt-1">
                    <VIcon icon="mdi-domain" size="14" class="text-medium-emphasis" />
                    {{ emp.section_name ?? "No section" }}
                  </div>
                  <div class="d-flex align-center gap-1 text-caption text-medium-emphasis">
                    <VIcon icon="mdi-subdirectory-arrow-right" size="11" />
                    {{ emp.division_name ?? "No division" }}
                  </div>
                </div>

                <div class="d-flex flex-column align-end gap-1">
                  <template v-if="emp.runs.length">
                    <VChip
                      v-for="run in emp.runs"
                      :key="run.id"
                      :color="run.status === 'finalized' ? 'success' : 'warning'"
                      size="small"
                      variant="tonal"
                      label
                      style="cursor: pointer"
                      @click="openRun(run)"
                    >
                      {{ run.payroll_no }} · {{ run.status === "finalized" ? "Finalized" : "Draft" }}
                    </VChip>
                    <VChip
                      v-if="emp.runs.length > 1"
                      color="error"
                      size="x-small"
                      variant="flat"
                      label
                    >
                      In {{ emp.runs.length }} runs
                    </VChip>
                  </template>
                  <VChip v-else size="small" variant="outlined" label>
                    Not in any run · {{ periodLabel }}
                  </VChip>
                </div>
              </div>
            </VListItem>
          </template>
        </VList>
      </VCardText>

      <VDivider v-if="results.length >= 25" />
      <div
        v-if="results.length >= 25"
        class="text-caption text-medium-emphasis px-5 py-2"
      >
        Showing the first 25 matches. Type more of the name to narrow it down.
      </div>
    </VCard>
  </VDialog>
</template>
