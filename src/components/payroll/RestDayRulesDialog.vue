<template>
  <VDialog
    :model-value="modelValue"
    max-width="860"
    scrollable
    @update:model-value="emit('update:modelValue', $event)"
  >
    <VCard rounded="lg">
      <!-- ── Header ───────────────────────────────────────────────────── -->
      <VCardText class="pa-6 pb-3">
        <div class="d-flex align-center gap-3">
          <VAvatar color="deep-purple" variant="tonal" size="44" rounded="lg">
            <VIcon icon="mdi-calendar-weekend-outline" size="22" />
          </VAvatar>
          <div class="flex-grow-1 min-w-0">
            <div class="text-body-1 font-weight-medium">Compressed Week Rest Days</div>
            <div class="text-caption text-medium-emphasis">
              Default is Friday. Set a different rest day per section, then override per employee.
              Applies only to compressed (CMP) weeks — 7:00 AM–6:00 PM on the other four weekdays.
            </div>
          </div>
          <VBtn icon variant="text" size="small" @click="emit('update:modelValue', false)">
            <VIcon>mdi-close</VIcon>
          </VBtn>
        </div>

        <VTabs v-model="tab" color="deep-purple" density="compact" class="mt-4">
          <VTab value="section" prepend-icon="mdi-account-group-outline">
            Sections
            <VChip size="x-small" class="ml-2" variant="tonal">{{ sectionRules.length }}</VChip>
          </VTab>
          <VTab value="individual" prepend-icon="mdi-account-outline">
            Individuals
            <VChip size="x-small" class="ml-2" variant="tonal">{{ individualRules.length }}</VChip>
          </VTab>
        </VTabs>
      </VCardText>

      <VDivider />

      <VCardText class="pa-6" style="max-height: 70vh;">
        <!-- ── Add / update form ─────────────────────────────────────── -->
        <VCard variant="tonal" color="deep-purple" rounded="lg" flat class="pa-4 mb-5">
          <div class="text-body-2 font-weight-medium mb-3">
            {{ tab === 'section' ? 'Set section rest day' : 'Set employee rest day' }}
          </div>

          <VRow dense>
            <template v-if="tab === 'section'">
              <VCol cols="12" md="6">
                <VAutocomplete
                  v-model="form.divisionId"
                  :items="divisions"
                  item-title="description"
                  item-value="id"
                  label="Division"
                  density="compact"
                  variant="outlined"
                  bg-color="surface"
                  :loading="loadingDivisions"
                  hide-details
                  @update:model-value="onDivisionChange"
                />
              </VCol>
              <VCol cols="12" md="6">
                <VAutocomplete
                  v-model="form.sectionId"
                  :items="sections"
                  item-title="station"
                  item-value="id"
                  label="Section"
                  density="compact"
                  variant="outlined"
                  bg-color="surface"
                  :loading="loadingSections"
                  :disabled="!form.divisionId"
                  hide-details
                />
              </VCol>
            </template>

            <template v-else>
              <VCol cols="12">
                <VAutocomplete
                  v-model="form.empIds"
                  v-model:search="employeeSearch"
                  :items="employeeOptions"
                  item-title="name"
                  item-value="emp_id"
                  label="Employee(s) — type at least 2 letters of the name"
                  density="compact"
                  variant="outlined"
                  bg-color="surface"
                  :loading="loadingEmployees"
                  multiple
                  chips
                  closable-chips
                  no-filter
                  hide-details
                  :no-data-text="employeeSearch && employeeSearch.length >= 2 ? 'No active JO employee found' : 'Type a name to search'"
                >
                  <template #item="{ props: itemProps, item }">
                    <VListItem v-bind="itemProps" :subtitle="`${item.raw.section_name ?? '—'} · ${item.raw.position}`" />
                  </template>
                </VAutocomplete>
              </VCol>
            </template>

            <VCol cols="12" md="4">
              <VSelect
                v-model="form.restDay"
                :items="restDayItems"
                label="Rest day"
                density="compact"
                variant="outlined"
                bg-color="surface"
                hide-details
              />
            </VCol>
            <VCol cols="12" md="4">
              <VTextField
                v-model="form.effectiveFrom"
                type="date"
                label="Effective from"
                density="compact"
                variant="outlined"
                bg-color="surface"
                :hint="effectiveHint"
                persistent-hint
              />
            </VCol>
            <VCol cols="12" md="4">
              <VTextField
                v-model="form.remarks"
                label="Remarks (optional)"
                density="compact"
                variant="outlined"
                bg-color="surface"
                hide-details
              />
            </VCol>
          </VRow>

          <div class="d-flex align-center mt-3">
            <span class="text-caption text-medium-emphasis">
              Saved DTRs are not changed automatically — use <strong>Override</strong> in DTR for affected periods.
            </span>
            <VSpacer />
            <VBtn color="deep-purple" :loading="saving" :disabled="!canSave" prepend-icon="mdi-content-save-outline" @click="save">
              Save
            </VBtn>
          </div>
        </VCard>

        <!-- ── Rules list ───────────────────────────────────────────── -->
        <VTextField
          v-model="listSearch"
          :placeholder="tab === 'section' ? 'Search section or division' : 'Search employee or section'"
          density="compact"
          variant="outlined"
          prepend-inner-icon="mdi-magnify"
          hide-details
          clearable
          class="mb-3"
        />

        <VProgressLinear v-if="loading" indeterminate color="deep-purple" height="2" class="mb-2" />

        <VTable density="compact" class="rd-table">
          <thead>
            <tr>
              <th>{{ tab === 'section' ? 'Section' : 'Employee' }}</th>
              <th>Rest day</th>
              <th>Effective from</th>
              <th>Remarks</th>
              <th style="width: 48px;" />
            </tr>
          </thead>
          <tbody>
            <tr v-for="r in visibleRules" :key="r.id" :class="{ 'text-disabled': !r.is_current && !r.is_upcoming }">
              <td>
                <div class="font-weight-medium">{{ tab === 'section' ? r.section_name : r.emp_name }}</div>
                <div class="text-caption text-medium-emphasis">
                  {{ tab === 'section' ? (r.division_name ?? '—') : (r.section_name ?? '—') }}
                </div>
              </td>
              <td>
                <VChip size="small" :color="r.rest_day ? 'deep-purple' : 'grey'" variant="tonal">
                  {{ r.rest_day_label }}
                </VChip>
              </td>
              <td>
                {{ r.effective_from }}
                <VChip v-if="r.is_current" size="x-small" color="success" variant="tonal" class="ml-1">current</VChip>
                <VChip v-else-if="r.is_upcoming" size="x-small" color="info" variant="tonal" class="ml-1">upcoming</VChip>
                <VChip v-else size="x-small" variant="tonal" class="ml-1">past</VChip>
              </td>
              <td class="text-caption">{{ r.remarks ?? '' }}</td>
              <td>
                <VBtn icon size="x-small" variant="text" color="error" :loading="deletingId === r.id" @click="remove(r)">
                  <VIcon size="16">mdi-delete-outline</VIcon>
                  <VTooltip activator="parent" location="top">Delete (for mistakes only)</VTooltip>
                </VBtn>
              </td>
            </tr>
            <tr v-if="!loading && !visibleRules.length">
              <td colspan="5" class="text-center text-medium-emphasis py-6">
                {{ tab === 'section' ? 'No section rules — everyone rests on Friday.' : 'No individual overrides.' }}
              </td>
            </tr>
          </tbody>
        </VTable>
      </VCardText>
    </VCard>
  </VDialog>
</template>

<script setup lang="ts">
import { type DivisionOption, type SectionOption, toISODate, usePayrollCalendar } from '@/composable/usePayrollCalendar'
import axios from '@axios'
import { computed, reactive, ref, watch } from 'vue'

interface RestDayRule {
  id:             number
  scope:          'section' | 'individual'
  section_id:     number | null
  section_name:   string | null
  division_name:  string | null
  emp_id:         number | null
  emp_name:       string | null
  rest_day:       number | null
  rest_day_label: string
  effective_from: string
  remarks:        string | null
  is_current:     boolean
  is_upcoming:    boolean
}

interface EmployeeOption {
  emp_id:        number
  name:          string
  position:      string
  division_name: string | null
  section_name:  string | null
}

const props = defineProps<{ modelValue: boolean }>()
const emit = defineEmits<{
  (e: 'update:modelValue', v: boolean): void
  (e: 'changed'): void
  (e: 'notify', message: string, color?: 'success' | 'error'): void
}>()

const { fetchDivisionOptions, fetchSectionOptions } = usePayrollCalendar()

const DAY_NAMES = ['', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday']

const tab        = ref<'section' | 'individual'>('section')
const loading    = ref(false)
const saving     = ref(false)
const deletingId = ref<number | null>(null)
const listSearch = ref('')

const sectionRules    = ref<RestDayRule[]>([])
const individualRules = ref<RestDayRule[]>([])

const divisions        = ref<DivisionOption[]>([])
const sections         = ref<SectionOption[]>([])
const loadingDivisions = ref(false)
const loadingSections  = ref(false)

const employeeOptions  = ref<EmployeeOption[]>([])
const employeeSearch   = ref('')
const loadingEmployees = ref(false)
const pickedEmployees  = new Map<number, EmployeeOption>() // keep chips' labels when search changes

const form = reactive({
  divisionId:    null as number | null,
  sectionId:     null as number | null,
  empIds:        [] as number[],
  restDay:       4 as number, // 0 = follow section default (individuals only)
  effectiveFrom: toISODate(new Date()),
  remarks:       '',
})

const restDayItems = computed(() => {
  const days = [1, 2, 3, 4, 5].map(d => ({ title: d === 5 ? 'Friday (default)' : DAY_NAMES[d], value: d }))
  return tab.value === 'individual'
    ? [...days, { title: 'Follow section default', value: 0 }]
    : days
})

// The backend applies a rule from the Monday of the chosen week.
const effectiveHint = computed(() => {
  if (!form.effectiveFrom) return ''
  const d   = new Date(`${form.effectiveFrom}T00:00:00`)
  const dow = d.getDay()
  d.setDate(d.getDate() + (dow === 0 ? -6 : 1 - dow))
  return `Applies from week of Mon ${toISODate(d)}`
})

const canSave = computed(() => {
  if (!form.effectiveFrom) return false
  if (tab.value === 'section') return !!form.sectionId && form.restDay >= 1
  return form.empIds.length > 0
})

const visibleRules = computed(() => {
  const list = tab.value === 'section' ? sectionRules.value : individualRules.value
  const q    = (listSearch.value ?? '').trim().toLowerCase()
  if (!q) return list
  return list.filter(r =>
    [r.section_name, r.division_name, r.emp_name].some(v => (v ?? '').toLowerCase().includes(q)),
  )
})

/* ── Loading ───────────────────────────────────────────────────── */
async function fetchRules() {
  loading.value = true
  try {
    const { data } = await axios.get('/api/calendar/rest-days')
    sectionRules.value    = data.data?.sections ?? []
    individualRules.value = data.data?.individuals ?? []
  } catch {
    emit('notify', 'Failed to load rest-day rules.', 'error')
  } finally {
    loading.value = false
  }
}

async function ensureDivisions() {
  if (divisions.value.length) return
  loadingDivisions.value = true
  divisions.value = await fetchDivisionOptions()
  loadingDivisions.value = false
}

async function onDivisionChange(divisionId: number | null) {
  form.sectionId = null
  sections.value = []
  if (!divisionId) return
  loadingSections.value = true
  sections.value = await fetchSectionOptions(divisionId)
  loadingSections.value = false
}

let searchTimer: ReturnType<typeof setTimeout> | null = null
let searchSeq = 0

watch(employeeSearch, q => {
  if (searchTimer) clearTimeout(searchTimer)
  const term = (q ?? '').trim()
  if (term.length < 2) return
  searchTimer = setTimeout(async () => {
    const seq = ++searchSeq
    loadingEmployees.value = true
    try {
      const { data } = await axios.get('/api/calendar/rest-days/employees-picker', { params: { search: term } })
      if (seq !== searchSeq) return // stale response
      const results: EmployeeOption[] = data.data ?? []
      // keep already-picked employees in the item list so their chips still render
      const picked = form.empIds.map(id => pickedEmployees.get(id)).filter(Boolean) as EmployeeOption[]
      const ids    = new Set(results.map(e => e.emp_id))
      employeeOptions.value = [...results, ...picked.filter(p => !ids.has(p.emp_id))]
    } finally {
      if (seq === searchSeq) loadingEmployees.value = false
    }
  }, 300)
})

watch(() => form.empIds, ids => {
  for (const id of ids) {
    const opt = employeeOptions.value.find(e => e.emp_id === id)
    if (opt) pickedEmployees.set(id, opt)
  }
})

/* ── Mutations ─────────────────────────────────────────────────── */
async function save() {
  saving.value = true
  try {
    const payload = tab.value === 'section'
      ? { scope: 'section', section_id: form.sectionId, rest_day: form.restDay, effective_from: form.effectiveFrom, remarks: form.remarks || null }
      : { scope: 'individual', emp_ids: form.empIds, rest_day: form.restDay || null, effective_from: form.effectiveFrom, remarks: form.remarks || null }

    const { data } = await axios.post('/api/calendar/rest-days', payload)
    emit('notify', data.message ?? 'Saved.', 'success')
    form.empIds  = []
    form.remarks = ''
    await fetchRules()
    emit('changed')
  } catch (e: any) {
    const errors = e?.response?.data?.errors
    const msg    = errors ? Object.values(errors).flat()[0] : e?.response?.data?.message
    emit('notify', (msg as string) ?? 'Failed to save rest day.', 'error')
  } finally {
    saving.value = false
  }
}

async function remove(rule: RestDayRule) {
  deletingId.value = rule.id
  try {
    const { data } = await axios.post(`/api/calendar/rest-days/delete/${rule.id}`)
    emit('notify', data.message ?? 'Deleted.', 'success')
    await fetchRules()
    emit('changed')
  } catch {
    emit('notify', 'Failed to delete rule.', 'error')
  } finally {
    deletingId.value = null
  }
}

watch(tab, t => {
  listSearch.value = ''
  if (t === 'section' && form.restDay === 0) form.restDay = 4
})

watch(() => props.modelValue, open => {
  if (!open) return
  fetchRules()
  ensureDivisions()
}, { immediate: true })
</script>

<style scoped>
.rd-table th { white-space: nowrap; }
.rd-table td { vertical-align: middle; padding-top: 6px !important; padding-bottom: 6px !important; }
</style>
