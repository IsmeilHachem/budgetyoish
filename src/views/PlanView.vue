<template>
  <div class="min-h-screen bg-slate-950">
    <div class="w-full px-4 md:px-6 lg:px-8 py-8 space-y-8">

      <!-- Header Card: Destination & Target Date -->
      <div class="bg-gradient-to-br from-indigo-950 via-slate-900 to-slate-900 rounded-2xl shadow-xl p-6 sm:p-8 border border-indigo-900">
        <div class="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-6">
          <div class="flex items-center space-x-4">
            <div class="w-14 h-14 bg-gradient-to-r from-indigo-500 to-purple-600 rounded-2xl flex items-center justify-center shadow-lg text-3xl shrink-0">
              🗺️
            </div>
            <div>
              <h1 class="text-3xl sm:text-4xl font-bold text-white tracking-tight">
                {{ debtPlanStore.goalLabel ? `${debtPlanStore.goalLabel} Plan` : 'Goal Plan' }}
              </h1>
              <p class="text-slate-300 mt-1 text-sm sm:text-base">
                <template v-if="debtPlanStore.goalLabel && debtPlanStore.goalMonth">
                  Road to {{ debtPlanStore.goalLabel }} · Target {{ formatMonth(debtPlanStore.goalMonth) }}
                </template>
                <template v-else-if="debtPlanStore.goalLabel">
                  Road to {{ debtPlanStore.goalLabel }}
                </template>
                <template v-else-if="debtPlanStore.goalMonth">
                  Target {{ formatMonth(debtPlanStore.goalMonth) }}
                </template>
                <template v-else>
                  Set your destination and target date, then pick your quarterly goals
                </template>
              </p>
            </div>
          </div>

          <!-- Destination & Target Date Inputs (shared with Debt page) -->
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 w-full lg:w-auto lg:min-w-[380px]">
            <div>
              <label for="plan-destination" class="block text-[11px] font-semibold text-indigo-300 uppercase tracking-wide mb-1">
                Destination
              </label>
              <input
                id="plan-destination"
                type="text"
                :value="debtPlanStore.goalLabel"
                :disabled="!canEditDestination"
                @input="debtPlanStore.setGoal($event.target.value, debtPlanStore.goalMonth)"
                placeholder="e.g. Move to Lisbon"
                class="w-full bg-slate-900/90 border border-slate-700 focus:border-indigo-500 rounded-xl px-3 py-2 text-slate-200 text-sm focus:outline-none disabled:opacity-50 disabled:cursor-not-allowed"
              />
            </div>
            <div>
              <label for="plan-target-month" class="block text-[11px] font-semibold text-indigo-300 uppercase tracking-wide mb-1">
                Target Date
              </label>
              <input
                id="plan-target-month"
                type="month"
                :value="debtPlanStore.goalMonth"
                :disabled="!canEditDestination"
                @input="debtPlanStore.setGoal(debtPlanStore.goalLabel, $event.target.value)"
                class="w-full bg-slate-900/90 border border-slate-700 focus:border-indigo-500 rounded-xl px-3 py-2 text-slate-200 text-sm focus:outline-none disabled:opacity-50 disabled:cursor-not-allowed"
              />
            </div>
            <div v-if="debtPlanStore.loadError" class="sm:col-span-2 flex items-center justify-between gap-2 text-xs text-red-400">
              <span>Could not load destination settings from Debt Plan. Editing destination is disabled to protect your saved data.</span>
              <button
                type="button"
                @click="debtPlanStore.initialize()"
                class="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 font-medium shrink-0"
              >
                Retry
              </button>
            </div>
          </div>
        </div>
      </div>

      <!-- Loading State -->
      <div
        v-if="plan.loading && !plan.initialized"
        class="bg-slate-800 rounded-2xl shadow-xl p-8 border border-slate-700 text-center text-slate-400 text-sm"
      >
        Loading your goal plan...
      </div>

      <!-- Load Error State (Blocks editing, does NOT show empty state) -->
      <div
        v-else-if="plan.loadError || !plan.initialized"
        class="bg-slate-800 rounded-2xl shadow-xl p-8 border border-red-800/80 text-center space-y-4"
      >
        <div class="w-12 h-12 bg-red-500/10 text-red-400 rounded-2xl flex items-center justify-center mx-auto text-2xl">
          ⚠️
        </div>
        <div>
          <h2 class="text-lg font-bold text-white">Unable to Load Your Goal Plan</h2>
          <p class="text-sm text-slate-400 mt-1 max-w-md mx-auto">
            We couldn't load your saved goals right now. Editing is disabled so your saved plan is never overwritten.
          </p>
        </div>
        <button
          type="button"
          @click="retryLoad"
          class="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-semibold rounded-xl shadow transition-colors"
        >
          Retry
        </button>
      </div>

      <!-- Loaded Content -->
      <template v-else>
        <!-- Friendly Empty State Banner for New Users -->
        <div
          v-if="plan.goals.length === 0"
          class="bg-slate-800 rounded-2xl shadow-xl p-6 sm:p-8 border border-slate-700 text-center space-y-3"
        >
          <div class="w-14 h-14 bg-indigo-500/10 text-indigo-400 rounded-2xl flex items-center justify-center mx-auto text-3xl">
            ✨
          </div>
          <h2 class="text-xl font-bold text-white">Start Your Goal List</h2>
          <p class="text-sm text-slate-400 max-w-lg mx-auto">
            Add everything you want to accomplish to your Goal List below, then pick 10–15 active goals to focus on in {{ currentQuarterLabel }}.
          </p>
        </div>

        <!-- Replacement Prompt Banner (when a goal was just marked done and backlog has items) -->
        <div
          v-if="showReplacementPrompt && backlogGoals.length > 0"
          class="bg-indigo-950/60 border border-indigo-700/80 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
        >
          <div class="text-sm text-indigo-200">
            🎉 Goal completed! Ready to pick a replacement from your Goal List for <strong>{{ currentQuarterLabel }}</strong>?
          </div>
          <div class="flex items-center gap-2 shrink-0">
            <button
              type="button"
              @click="scrollToBacklog"
              class="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold rounded-xl transition-colors"
            >
              Pick from Goal List
            </button>
            <button
              type="button"
              @click="showReplacementPrompt = false"
              class="text-slate-400 hover:text-slate-200 text-xs px-2 py-1"
              aria-label="Dismiss"
            >
              ✕
            </button>
          </div>
        </div>

        <!-- Section 1: Active Goals for Current Quarter -->
        <div
          class="bg-slate-800 rounded-2xl shadow-xl p-6 border border-slate-700 space-y-4"
          :style="{ borderColor: '#f2b705' }"
        >
          <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div>
              <div class="flex items-center gap-2 flex-wrap">
                <h2 class="text-lg sm:text-xl font-bold text-white">{{ currentQuarterLabel }} Goals</h2>
                <span
                  class="inline-flex items-center px-2 py-0.5 rounded text-xs font-semibold text-amber-300 border bg-amber-500/10"
                  :style="{ borderColor: '#f2b705' }"
                >
                  Current Quarter
                </span>
              </div>
              <p class="text-xs sm:text-sm text-slate-400 mt-0.5">
                {{ activeQuarterGoals.length }} active · {{ doneQuarterGoals.length }} completed (suggested: 10–15 active goals)
              </p>
            </div>
            <div class="text-sm font-semibold text-indigo-400">
              {{ doneQuarterGoals.length }} of {{ quarterGoals.length }} done ({{ quarterPct }}%)
            </div>
          </div>

          <!-- Quarter Progress Bar -->
          <div class="w-full bg-slate-700 rounded-full h-2.5 overflow-hidden">
            <div
              class="bg-gradient-to-r from-indigo-500 to-purple-600 h-full rounded-full transition-all duration-300"
              :style="{ width: quarterPct + '%' }"
            ></div>
          </div>

          <!-- Empty Quarter Message -->
          <div
            v-if="quarterGoals.length === 0"
            class="py-6 text-center text-sm text-slate-400 bg-slate-900/50 rounded-xl border border-slate-700/60"
          >
            No goals picked for {{ currentQuarterLabel }} yet. Pick goals from your Goal List below or add one directly.
          </div>

          <!-- Quarter Goals Checklist -->
          <div v-else class="space-y-2">
            <div
              v-for="g in quarterGoals"
              :key="g.id"
              class="flex items-start justify-between gap-3 p-2.5 rounded-xl bg-slate-900/50 hover:bg-slate-750 border border-slate-700/50 transition-colors"
            >
              <div class="flex items-start gap-3 min-w-0 flex-1">
                <input
                  type="checkbox"
                  :id="'goal-' + g.id"
                  :checked="g.status === 'done'"
                  @change="onToggleDone(g)"
                  class="mt-1 w-4 h-4 rounded text-indigo-600 bg-slate-900 border-slate-600 focus:ring-indigo-500 focus:ring-offset-slate-800 cursor-pointer shrink-0"
                />
                <div class="min-w-0 flex-1">
                  <input
                    v-if="editingId === g.id"
                    type="text"
                    v-model="editingText"
                    :ref="setEditInputRef"
                    @keydown.enter.prevent="saveEdit(g.id)"
                    @keydown.esc.prevent="cancelEdit"
                    @blur="onEditBlur(g.id)"
                    aria-label="Edit goal"
                    class="w-full bg-slate-900 border border-indigo-500 rounded-lg px-2.5 py-1 text-sm text-slate-200 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                  />
                  <label
                    v-else
                    :for="'goal-' + g.id"
                    class="text-sm block cursor-pointer select-none transition-colors break-words"
                    :class="g.status === 'done' ? 'line-through text-slate-500' : 'text-slate-200'"
                  >
                    {{ g.text }}
                  </label>
                </div>
              </div>

              <!-- Actions: Return to list, Edit, Remove -->
              <div class="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  @click="plan.returnToBacklog(g.id)"
                  class="text-slate-400 hover:text-amber-300 px-2 py-1 text-xs rounded-lg bg-slate-800/80 hover:bg-slate-700 border border-slate-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 transition-colors"
                  aria-label="Return goal to list"
                  title="Return to Goal List"
                >
                  ↩ List
                </button>
                <button
                  type="button"
                  @click="startEdit(g)"
                  class="text-slate-400 hover:text-indigo-400 p-1.5 text-sm rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 transition-colors"
                  aria-label="Edit goal"
                  title="Edit goal"
                >
                  ✎
                </button>
                <button
                  type="button"
                  @click="confirmRemove(g.id)"
                  class="text-slate-400 hover:text-red-400 p-1.5 text-sm rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-red-400 transition-colors"
                  aria-label="Remove goal"
                  title="Remove goal"
                >
                  ✕
                </button>
              </div>
            </div>
          </div>
        </div>

        <!-- Section 2: Goal List (Backlog) -->
        <div
          id="goal-backlog-section"
          class="bg-slate-800 rounded-2xl shadow-xl p-6 border border-slate-700 space-y-4"
        >
          <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div>
              <h2 class="text-lg sm:text-xl font-bold text-white">Goal List</h2>
              <p class="text-xs sm:text-sm text-slate-400 mt-0.5">
                Your backlog of goals. Pick goals from here to work on in {{ currentQuarterLabel }}.
              </p>
            </div>
            <div class="text-xs sm:text-sm font-semibold text-slate-400">
              {{ backlogGoals.length }} {{ backlogGoals.length === 1 ? 'goal' : 'goals' }} in list
            </div>
          </div>

          <!-- Add Goal Form -->
          <form @submit.prevent="addBacklogGoal" class="flex items-center gap-2">
            <input
              type="text"
              v-model="newGoalText"
              placeholder="Add a goal to your list..."
              aria-label="Add a goal to your list"
              class="flex-1 bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-sm text-slate-200 placeholder-slate-500 focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500"
            />
            <button
              type="submit"
              class="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-semibold rounded-xl shadow transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 shrink-0"
            >
              Add
            </button>
          </form>

          <!-- Empty Backlog Notice -->
          <div
            v-if="backlogGoals.length === 0"
            class="py-6 text-center text-sm text-slate-400 bg-slate-900/50 rounded-xl border border-slate-700/60"
          >
            Your Goal List is empty. Use the box above to add goals.
          </div>

          <!-- Backlog Items -->
          <div v-else class="space-y-2">
            <div
              v-for="g in backlogGoals"
              :key="g.id"
              class="flex items-start justify-between gap-3 p-2.5 rounded-xl bg-slate-900/50 hover:bg-slate-750 border border-slate-700/50 transition-colors"
            >
              <div class="min-w-0 flex-1 py-0.5">
                <input
                  v-if="editingId === g.id"
                  type="text"
                  v-model="editingText"
                  :ref="setEditInputRef"
                  @keydown.enter.prevent="saveEdit(g.id)"
                  @keydown.esc.prevent="cancelEdit"
                  @blur="onEditBlur(g.id)"
                  aria-label="Edit goal"
                  class="w-full bg-slate-900 border border-indigo-500 rounded-lg px-2.5 py-1 text-sm text-slate-200 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                />
                <span
                  v-else
                  class="text-sm text-slate-200 block break-words"
                >
                  {{ g.text }}
                </span>
              </div>

              <!-- Actions: Pick for Quarter, Edit, Remove -->
              <div class="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  @click="pickForQuarter(g.id)"
                  class="px-2.5 py-1 bg-indigo-600/20 hover:bg-indigo-600 text-indigo-300 hover:text-white border border-indigo-500/40 rounded-lg text-xs font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
                  :aria-label="'Pick goal for ' + currentQuarterLabel"
                  :title="'Pick for ' + currentQuarterLabel"
                >
                  + {{ currentQuarterLabel }}
                </button>
                <button
                  type="button"
                  @click="startEdit(g)"
                  class="text-slate-400 hover:text-indigo-400 p-1.5 text-sm rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 transition-colors"
                  aria-label="Edit goal"
                  title="Edit goal"
                >
                  ✎
                </button>
                <button
                  type="button"
                  @click="confirmRemove(g.id)"
                  class="text-slate-400 hover:text-red-400 p-1.5 text-sm rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-red-400 transition-colors"
                  aria-label="Remove goal"
                  title="Remove goal"
                >
                  ✕
                </button>
              </div>
            </div>
          </div>
        </div>
      </template>

    </div>
  </div>
</template>

<script setup>
import { ref, computed, watch, nextTick } from 'vue'
import { useAuthStore } from '@/stores/auth'
import { usePlanStore } from '@/stores/plan'
import { useDebtPlanStore } from '@/stores/debtPlan'

const authStore = useAuthStore()
const plan = usePlanStore()
const debtPlanStore = useDebtPlanStore()

watch(
  () => authStore.isLoggedIn,
  async () => {
    await Promise.all([plan.initialize(), debtPlanStore.initialize()])
  },
  { immediate: true }
)

const now = new Date()
const currentQuarterNum = Math.floor(now.getMonth() / 3) + 1
const currentQuarterId = `${now.getFullYear()}-Q${currentQuarterNum}`
const currentQuarterLabel = `Q${currentQuarterNum} ${now.getFullYear()}`

const canEditDestination = computed(() =>
  debtPlanStore.initialized && !debtPlanStore.loading && !debtPlanStore.loadError
)

const backlogGoals = computed(() => plan.backlogGoals)
const quarterGoals = computed(() => plan.goalsForQuarter(currentQuarterId))
const activeQuarterGoals = computed(() => plan.activeGoalsForQuarter(currentQuarterId))
const doneQuarterGoals = computed(() => plan.doneGoalsForQuarter(currentQuarterId))

const quarterPct = computed(() => {
  const total = quarterGoals.value.length
  if (!total) return 0
  return Math.round((doneQuarterGoals.value.length / total) * 100)
})

function formatMonth(ym) {
  if (!ym) return ''
  const [y, m] = ym.split('-').map(Number)
  return new Date(y, m - 1, 1).toLocaleString('en-US', { month: 'short', year: 'numeric' })
}

async function retryLoad() {
  await Promise.all([plan.initialize(), debtPlanStore.initialize()])
}

const newGoalText = ref('')
const showReplacementPrompt = ref(false)

function addBacklogGoal() {
  if (plan.addGoal(newGoalText.value)) {
    newGoalText.value = ''
  }
}

function pickForQuarter(id) {
  if (plan.activateGoal(id, currentQuarterId)) {
    showReplacementPrompt.value = false
  }
}

function onToggleDone(goal) {
  const wasDone = goal.status === 'done'
  if (plan.toggleGoalDone(goal.id, currentQuarterId)) {
    if (!wasDone && backlogGoals.value.length > 0) {
      showReplacementPrompt.value = true
    }
  }
}

function scrollToBacklog() {
  showReplacementPrompt.value = false
  const el = document.getElementById('goal-backlog-section')
  if (el) el.scrollIntoView({ behavior: 'smooth' })
}

const editingId = ref(null)
const editingText = ref('')
let editInputEl = null
let cancelingEdit = false

function setEditInputRef(el) {
  editInputEl = el
}

function startEdit(goal) {
  cancelingEdit = false
  editingId.value = goal.id
  editingText.value = goal.text
  nextTick(() => {
    if (editInputEl) {
      editInputEl.focus()
      editInputEl.select()
    }
  })
}

function saveEdit(id) {
  if (editingId.value !== id) return
  const trimmed = (editingText.value || '').trim()
  if (trimmed) {
    plan.updateGoal(id, trimmed)
  }
  editingId.value = null
  editingText.value = ''
}

function cancelEdit() {
  cancelingEdit = true
  editingId.value = null
  editingText.value = ''
}

function onEditBlur(id) {
  if (cancelingEdit) {
    cancelingEdit = false
    return
  }
  saveEdit(id)
}

function confirmRemove(id) {
  if (window.confirm('Remove this goal? This cannot be undone.')) {
    if (editingId.value === id) {
      editingId.value = null
      editingText.value = ''
    }
    plan.removeGoal(id)
  }
}
</script>
