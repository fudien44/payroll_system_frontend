<template>
  <div class="rdc">
    <!-- ── Month navigation ─────────────────────────────────────────── -->
    <div class="rdc-nav">
      <VBtn icon="mdi-chevron-left" size="x-small" variant="text" @click="shiftMonth(-1)" />
      <span class="text-body-2 font-weight-medium">{{ monthLabel }}</span>
      <VBtn icon="mdi-chevron-right" size="x-small" variant="text" @click="shiftMonth(1)" />
      <VSpacer />
      <VProgressCircular v-if="loading || busy" indeterminate size="14" width="2" color="deep-purple" />
    </div>

    <!-- ── Grid: week label + Mon–Sun ───────────────────────────────── -->
    <div class="rdc-grid">
      <div class="rdc-head" />
      <div v-for="d in HEAD" :key="d" class="rdc-head">{{ d }}</div>

      <template v-for="week in weeks" :key="week.monday">
        <div class="rdc-week" :class="week.isCompressed ? 'rdc-week--cmp' : 'rdc-week--std'">
          {{ week.isCompressed ? 'CMP' : 'STD' }}
          <span v-if="week.monday in pending" class="rdc-week-dot" title="Unsaved change" />
        </div>

        <div
          v-for="cell in week.days"
          :key="cell.iso"
          class="rdc-cell"
          :class="cellClass(week, cell)"
          :title="cellTitle(week, cell)"
          @click="pick(week, cell)"
        >
          <span class="rdc-num">{{ cell.day }}</span>
          <span v-if="cell.event" class="rdc-dot" :class="`rdc-dot--${cell.event}`" />
          <span v-if="offState(week, cell) === 'set'" class="rdc-tag">OFF</span>
          <span v-else-if="offState(week, cell) === 'default'" class="rdc-tag rdc-tag--muted">off</span>
        </div>
      </template>
    </div>

    <!-- ── Legend ────────────────────────────────────────────────────── -->
    <div class="rdc-legend">
      <span><i class="rdc-sw rdc-sw--set" /> Day off (set)</span>
      <span><i class="rdc-sw rdc-sw--def" /> {{ defaultLabel }}</span>
      <span><i class="rdc-sw rdc-sw--pend" /> Unsaved</span>
      <span><i class="rdc-dot rdc-dot--holiday" /> Holiday</span>
      <span><i class="rdc-dot rdc-dot--suspension" /> Suspension</span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { toISODate, usePayrollCalendar } from '@/composable/usePayrollCalendar'
import axios from '@axios'
import { computed, ref, watch } from 'vue'

/**
 * Per-week day-off editor for compressed (CMP) weeks.
 * Click a weekday in a CMP week → that is the day off for THAT week only.
 * Click the set day again (or the default day) → back to default.
 * Changes are collected in `pending` (week_start → day | null) until the parent saves.
 */
const props = defineProps<{
  year:          number
  month:         number
  assigned:      Record<string, number>              // saved day offs for the subject (week_start → ISO day)
  inherited:     (monday: string) => number          // fallback when nothing is set (section day / Friday)
  pending:       Record<string, number | null>       // unsaved edits
  defaultLabel?: string
  busy?:         boolean
}>()

const emit = defineEmits<{
  (e: 'update:year', v: number): void
  (e: 'update:month', v: number): void
  (e: 'update:pending', v: Record<string, number | null>): void
}>()

const HEAD        = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const DAY_NAMES   = ['', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday']
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

const { fetchMonth, getDateInfo } = usePayrollCalendar()

const loading = ref(false)
const weekMap = ref<Record<string, boolean>>({}) // week_start → is_compressed

const monthLabel   = computed(() => `${MONTH_NAMES[props.month - 1]} ${props.year}`)
const defaultLabel = computed(() => props.defaultLabel ?? 'Default (Friday)')

interface DayCell { iso: string; day: number; isoDow: number; inMonth: boolean; event: 'holiday' | 'suspension' | null; label: string }
interface WeekRow { monday: string; isCompressed: boolean; days: DayCell[] }

function mondayOf(d: Date): Date {
  const m   = new Date(d)
  const dow = m.getDay()
  m.setDate(m.getDate() + (dow === 0 ? -6 : 1 - dow))
  return m
}

const weeks = computed<WeekRow[]>(() => {
  const first  = new Date(props.year, props.month - 1, 1)
  const last   = new Date(props.year, props.month, 0)
  const cursor = mondayOf(first)
  const rows: WeekRow[] = []

  while (cursor <= last) {
    const monday = toISODate(cursor)
    const days: DayCell[] = []
    for (let i = 0; i < 7; i++) {
      const d    = new Date(cursor)
      d.setDate(cursor.getDate() + i)
      const iso  = toISODate(d)
      const info = getDateInfo(iso)
      days.push({
        iso,
        day:     d.getDate(),
        isoDow:  i + 1,
        inMonth: d.getMonth() + 1 === props.month,
        event:   info.holiday ? 'holiday' : info.suspension ? 'suspension' : null,
        label:   info.holiday?.label ?? info.suspension?.label ?? '',
      })
    }
    rows.push({ monday, isCompressed: !!weekMap.value[monday], days })
    cursor.setDate(cursor.getDate() + 7)
  }
  return rows
})

/* ── Per-week state ─────────────────────────────────────────────── */
// Explicit day off for the week (pending edit wins over saved), null = not set
function explicitFor(monday: string): number | null {
  if (monday in props.pending) return props.pending[monday]
  return props.assigned[monday] ?? null
}

function offState(week: WeekRow, cell: DayCell): 'set' | 'default' | null {
  if (!week.isCompressed) return null
  const explicit = explicitFor(week.monday)
  if (explicit !== null) return explicit === cell.isoDow ? 'set' : null
  return props.inherited(week.monday) === cell.isoDow ? 'default' : null
}

function cellClass(week: WeekRow, cell: DayCell) {
  const weekend = cell.isoDow >= 6
  const state   = offState(week, cell)
  return {
    'rdc-cell--out':      !cell.inMonth,
    'rdc-cell--weekend':  weekend,
    'rdc-cell--std':      !week.isCompressed && !weekend,
    'rdc-cell--cmp':      week.isCompressed && !weekend,
    'rdc-cell--set':      state === 'set',
    'rdc-cell--default':  state === 'default',
    'rdc-cell--pending':  state === 'set' && week.monday in props.pending,
  }
}

function cellTitle(week: WeekRow, cell: DayCell): string {
  if (cell.isoDow >= 6) return ''
  const parts: string[] = []
  if (cell.label) parts.push(cell.label)
  if (!week.isCompressed) parts.push('Standard week — no day off')
  else if (offState(week, cell) === 'set') parts.push('Click to reset this week to default')
  else parts.push(`Set ${DAY_NAMES[cell.isoDow]} as the day off for this week`)
  return parts.join(' · ')
}

function pick(week: WeekRow, cell: DayCell) {
  if (cell.isoDow >= 6 || !week.isCompressed) return

  const m        = week.monday
  const explicit = explicitFor(m)
  // Clicking the set day, or the default day, clears the week back to default
  const value    = explicit === cell.isoDow || props.inherited(m) === cell.isoDow ? null : cell.isoDow
  const saved    = props.assigned[m] ?? null

  const next = { ...props.pending }
  if (value === saved) delete next[m] // back to what's saved → nothing to change
  else next[m] = value
  emit('update:pending', next)
}

/* ── Data ──────────────────────────────────────────────────────── */
function shiftMonth(delta: number) {
  const d = new Date(props.year, props.month - 1 + delta, 1)
  emit('update:year', d.getFullYear())
  emit('update:month', d.getMonth() + 1)
}

let seq = 0
async function load() {
  const mySeq = ++seq
  loading.value = true
  try {
    const [, res] = await Promise.all([
      fetchMonth(props.year, props.month),
      axios.get('/api/week-schedules', { params: { year: props.year, month: props.month } }),
    ])
    if (mySeq !== seq) return
    const map: Record<string, boolean> = {}
    for (const row of res.data?.data ?? []) map[row.week_start] = !!row.is_compressed
    weekMap.value = map
  } catch {
    // non-fatal — weeks render as STD
  } finally {
    if (mySeq === seq) loading.value = false
  }
}

watch(() => [props.year, props.month], load, { immediate: true })
</script>

<style scoped>
.rdc { background: rgb(var(--v-theme-surface)); color: rgb(var(--v-theme-on-surface)); border-radius: 10px; padding: 10px 12px; }
.rdc-nav { display: flex; align-items: center; gap: 4px; margin-bottom: 6px; }

.rdc-grid { display: grid; grid-template-columns: 44px repeat(7, 1fr); gap: 3px; }
.rdc-head { font-size: 11px; font-weight: 600; text-align: center; color: rgba(var(--v-theme-on-surface), .55); padding-bottom: 2px; }

.rdc-week {
  position: relative; font-size: 10px; font-weight: 700; display: flex; align-items: center; justify-content: center;
  border-radius: 6px; letter-spacing: .3px;
}
.rdc-week--cmp { background: rgba(var(--v-theme-primary), .12); color: rgb(var(--v-theme-primary)); }
.rdc-week--std { background: rgba(var(--v-theme-on-surface), .06); color: rgba(var(--v-theme-on-surface), .5); }
.rdc-week-dot { position: absolute; top: 4px; right: 4px; width: 6px; height: 6px; border-radius: 50%; background: #ff9800; }

.rdc-cell {
  position: relative; height: 38px; border-radius: 6px;
  display: flex; align-items: flex-start; justify-content: flex-start; padding: 3px 5px;
  border: 1px solid rgba(var(--v-theme-on-surface), .08); transition: background .12s, border-color .12s;
}
.rdc-num { font-size: 12px; }
.rdc-cell--out .rdc-num { opacity: .4; }
.rdc-cell--cmp { cursor: pointer; background: rgba(var(--v-theme-primary), .04); }
.rdc-cell--cmp:hover { border-color: #7e57c2; }
.rdc-cell--std { cursor: not-allowed; background: rgba(var(--v-theme-on-surface), .02); }
.rdc-cell--std .rdc-num { opacity: .55; }
.rdc-cell--weekend { background: rgba(var(--v-theme-on-surface), .03); border-color: transparent; }
.rdc-cell--weekend .rdc-num { opacity: .35; }
.rdc-cell--default {
  background: repeating-linear-gradient(135deg, rgba(126, 87, 194, .16) 0 6px, rgba(126, 87, 194, .06) 6px 12px);
  border-color: rgba(126, 87, 194, .45);
}
.rdc-cell--set { background: #7e57c2; color: #fff; border-color: #7e57c2; }
.rdc-cell--pending { box-shadow: 0 0 0 2px #ff9800; }

.rdc-tag { position: absolute; right: 4px; bottom: 3px; font-size: 9px; font-weight: 700; letter-spacing: .4px; }
.rdc-tag--muted { color: #6a4fb3; font-weight: 600; }

.rdc-dot { position: absolute; top: 5px; right: 5px; width: 6px; height: 6px; border-radius: 50%; display: inline-block; }
.rdc-legend .rdc-dot { position: static; margin-right: 4px; vertical-align: middle; }
.rdc-dot--holiday { background: rgb(var(--v-theme-error)); }
.rdc-dot--suspension { background: rgb(var(--v-theme-success)); }

.rdc-legend { display: flex; flex-wrap: wrap; gap: 12px; margin-top: 8px; font-size: 11px; color: rgba(var(--v-theme-on-surface), .65); }
.rdc-sw { display: inline-block; width: 12px; height: 12px; border-radius: 3px; margin-right: 4px; vertical-align: middle; }
.rdc-sw--set { background: #7e57c2; }
.rdc-sw--def { background: repeating-linear-gradient(135deg, rgba(126, 87, 194, .4) 0 3px, rgba(126, 87, 194, .12) 3px 6px); }
.rdc-sw--pend { background: #7e57c2; box-shadow: 0 0 0 2px #ff9800; }
</style>
