<template>
  <div>
    <div class="text-body-2 text-medium-emphasis mb-3">
      Day off in compressed (CMP) weeks is <strong>Friday</strong> unless set here.
      Plot it per week — click the day off in each CMP week; click it again to reset.
    </div>

    <VCard variant="tonal" color="deep-purple" rounded="lg" flat class="pa-4 mb-4">
      <VBtnToggle v-model="scope" mandatory density="compact" color="deep-purple" variant="outlined" divided class="mb-3">
        <VBtn value="section" size="small" prepend-icon="mdi-account-group-outline">Whole section</VBtn>
        <VBtn value="individual" size="small" prepend-icon="mdi-account-outline">Selected employees</VBtn>
      </VBtnToggle>

      <VAutocomplete
        v-if="scope === 'individual'"
        v-model="empIds"
        :items="employees"
        item-title="name"
        item-value="emp_id"
        label="Employee(s) in this section"
        density="compact"
        variant="outlined"
        bg-color="surface"
        :loading="loadingEmployees"
        multiple
        chips
        closable-chips
        hide-details
        class="mb-2"
      >
        <template #item="{ props: itemProps, item }">
          <VListItem v-bind="itemProps" :subtitle="item.raw.position" />
        </template>
      </VAutocomplete>

      <div v-if="scope === 'individual' && empIds.length > 1" class="text-caption text-medium-emphasis mb-2">
        {{ empIds.length }} employees selected — calendar shows the section's days; your clicks apply to all of them.
      </div>

      <RestDayCalendarPicker
        v-if="scope === 'section' || empIds.length"
        v-model:year="viewYear"
        v-model:month="viewMonth"
        v-model:pending="pending"
        :assigned="assigned"
        :inherited="inherited"
        :default-label="scope === 'section' ? 'Default (Friday)' : 'Section day / Friday'"
        :busy="loading"
      />
      <div v-else class="text-caption text-medium-emphasis py-6 text-center">
        Select employee(s) to plot their day offs.
      </div>

      <div class="d-flex align-center mt-3 gap-2">
        <span class="text-caption text-medium-emphasis">
          Saved DTRs need <strong>Override</strong> to pick up changes.
        </span>
        <VSpacer />
        <VBtn v-if="pendingCount" variant="text" size="small" @click="pending = {}">Discard</VBtn>
        <VBtn color="deep-purple" :loading="saving" :disabled="!canSave" prepend-icon="mdi-content-save-outline" @click="save">
          Save changes{{ pendingCount ? ` (${pendingCount} wk)` : '' }}
        </VBtn>
      </div>
    </VCard>

    <!-- ── Employees with their own day off this month ─────────────── -->
    <div class="text-body-2 font-weight-medium mb-2">
      Employees with their own day off — {{ monthLabel }}
      <span class="text-caption text-medium-emphasis">(everyone else follows the section)</span>
    </div>

    <div v-if="!loading && !overrides.length" class="text-caption text-medium-emphasis py-2">None.</div>

    <div v-for="o in overrides" :key="o.emp_id" class="rdp-override" @click="selectEmployee(o.emp_id)">
      <span class="rdp-override-name">{{ o.emp_name }}</span>
      <VChip v-for="w in o.weeks" :key="w.week_start" size="x-small" color="deep-purple" variant="tonal">
        Wk {{ shortDate(w.week_start) }} · {{ w.rest_day_label?.slice(0, 3) }}
      </VChip>
    </div>
  </div>
</template>

<script setup lang="ts">
import RestDayCalendarPicker from '@/components/payroll/RestDayCalendarPicker.vue'
import axios from '@axios'
import { computed, ref, watch } from 'vue'

interface IndividualWeek {
  id:             number
  emp_id:         number
  emp_name:       string
  week_start:     string
  rest_day:       number
  rest_day_label: string | null
}

interface EmployeeOption { emp_id: number; name: string; position: string }

const props = defineProps<{ sectionId: number }>()
const emit = defineEmits<{
  (e: 'changed'): void
  (e: 'notify', message: string, color?: 'success' | 'error'): void
}>()

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

const today     = new Date()
const viewYear  = ref(today.getFullYear())
const viewMonth = ref(today.getMonth() + 1)

const scope   = ref<'section' | 'individual'>('section')
const empIds  = ref<number[]>([])
const pending = ref<Record<string, number | null>>({})

const sectionWeeks = ref<Record<string, number>>({})
const individuals  = ref<IndividualWeek[]>([])
const employees    = ref<EmployeeOption[]>([])

const loading          = ref(false)
const loadingEmployees = ref(false)
const saving           = ref(false)

const monthLabel   = computed(() => `${MONTH_NAMES[viewMonth.value - 1]} ${viewYear.value}`)
const pendingCount = computed(() => Object.keys(pending.value).length)
const canSave      = computed(() => pendingCount.value > 0 && (scope.value === 'section' || empIds.value.length > 0))

// Saved day offs for whoever is being edited
const assigned = computed<Record<string, number>>(() => {
  if (scope.value === 'section') return sectionWeeks.value
  if (empIds.value.length !== 1) return {}
  const out: Record<string, number> = {}
  for (const r of individuals.value) if (r.emp_id === empIds.value[0]) out[r.week_start] = r.rest_day
  return out
})

// Fallback when a week has nothing set: section → Friday; employee → section's day → Friday
function inherited(monday: string): number {
  return scope.value === 'section' ? 5 : (sectionWeeks.value[monday] ?? 5)
}

const overrides = computed(() => {
  const byEmp = new Map<number, { emp_id: number; emp_name: string; weeks: IndividualWeek[] }>()
  for (const r of individuals.value) {
    const entry = byEmp.get(r.emp_id) ?? { emp_id: r.emp_id, emp_name: r.emp_name, weeks: [] }
    entry.weeks.push(r)
    byEmp.set(r.emp_id, entry)
  }
  return [...byEmp.values()].sort((a, b) => a.emp_name.localeCompare(b.emp_name))
})

function shortDate(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(y, m - 1, d).toLocaleDateString('en-PH', { month: 'short', day: 'numeric' })
}

function selectEmployee(empId: number) {
  scope.value  = 'individual'
  empIds.value = [empId]
}

/* ── Data ──────────────────────────────────────────────────────── */
let seq = 0
async function fetchWeeks() {
  const mySeq = ++seq
  loading.value = true
  try {
    const { data } = await axios.get('/api/calendar/rest-days', {
      params: { section_id: props.sectionId, year: viewYear.value, month: viewMonth.value },
    })
    if (mySeq !== seq) return
    sectionWeeks.value = data.data?.section_weeks ?? {}
    individuals.value  = data.data?.individuals ?? []
  } catch {
    emit('notify', 'Failed to load day offs.', 'error')
  } finally {
    if (mySeq === seq) loading.value = false
  }
}

async function fetchEmployees() {
  loadingEmployees.value = true
  try {
    const { data } = await axios.get('/api/calendar/rest-days/employees-picker', { params: { section_id: props.sectionId } })
    employees.value = data.data ?? []
  } finally {
    loadingEmployees.value = false
  }
}

async function save() {
  saving.value = true
  try {
    const weeks = Object.entries(pending.value).map(([week_start, rest_day]) => ({ week_start, rest_day }))
    const payload = scope.value === 'section'
      ? { scope: 'section', section_id: props.sectionId, weeks }
      : { scope: 'individual', emp_ids: empIds.value, weeks }

    const { data } = await axios.post('/api/calendar/rest-days', payload)
    emit('notify', data.message ?? 'Saved.', 'success')
    pending.value = {}
    await fetchWeeks()
    emit('changed')
  } catch (e: any) {
    const errors = e?.response?.data?.errors
    const msg    = errors ? Object.values(errors).flat()[0] : e?.response?.data?.message
    emit('notify', (msg as string) ?? 'Failed to save day offs.', 'error')
  } finally {
    saving.value = false
  }
}

// Unsaved edits belong to one subject — drop them when switching who's being edited
watch([scope, empIds], () => { pending.value = {} })

watch([viewYear, viewMonth], fetchWeeks)

watch(() => props.sectionId, id => {
  if (!id) return
  scope.value   = 'section'
  empIds.value  = []
  pending.value = {}
  fetchWeeks()
  fetchEmployees()
}, { immediate: true })
</script>

<style scoped>
.rdp-override {
  display: flex; align-items: center; flex-wrap: wrap; gap: 6px;
  padding: 6px 10px; border-radius: 8px; cursor: pointer;
  border: 1px solid rgba(var(--v-theme-on-surface), .08); margin-bottom: 6px;
}
.rdp-override:hover { border-color: #7e57c2; }
.rdp-override-name { font-size: 13px; font-weight: 500; min-width: 180px; }
</style>
