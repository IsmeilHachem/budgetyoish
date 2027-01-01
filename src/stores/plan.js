import { defineStore } from 'pinia'
import { supabase } from '@/utils/supabase'
import { useAuthStore } from '@/stores/auth'
import { generateTimestamp } from '@/utils/dateUtils'

const LS_KEY = 'budgetish-goal-plan'
const DATA_TYPE = 'goal_plan'
export const MAX_GOALS_PER_YEAR = 50

const VALID_TAGS = ['personal', 'big_move']
const VALID_PRIORITIES = ['high', 'medium', 'low']
const PRIORITY_RANK = { high: 0, medium: 1, low: 2 }

export function parseQuarterId(quarterId) {
  if (typeof quarterId !== 'string') return null
  const match = quarterId.match(/^(\d{4})-Q([1-4])$/)
  if (!match) return null
  return { year: Number(match[1]), quarter: Number(match[2]) }
}

export function compareQuarterIds(a, b) {
  const pa = parseQuarterId(a)
  const pb = parseQuarterId(b)
  if (!pa && !pb) return String(a || '').localeCompare(String(b || ''))
  if (!pa) return -1
  if (!pb) return 1
  if (pa.year !== pb.year) return pa.year - pb.year
  return pa.quarter - pb.quarter
}

export function formatQuarterLabel(quarterId) {
  const p = parseQuarterId(quarterId)
  if (!p) return quarterId || ''
  return `Q${p.quarter} ${p.year}`
}

export function sortQuarterGoals(list) {
  return [...list].sort((a, b) => {
    const aDone = a.status === 'done' ? 1 : 0
    const bDone = b.status === 'done' ? 1 : 0
    if (aDone !== bDone) return aDone - bDone
    const pa = PRIORITY_RANK[a.priority] ?? 1
    const pb = PRIORITY_RANK[b.priority] ?? 1
    return pa - pb
  })
}

export function goalYearForCap(goal, fallbackYear) {
  if (goal.status === 'done') {
    const q = parseQuarterId(goal.quarterId)
    if (q) return q.year
    if (goal.completedAt) {
      const y = new Date(goal.completedAt).getFullYear()
      if (!isNaN(y)) return y
    }
    if (typeof goal.year === 'number' && !isNaN(goal.year)) return goal.year
    return fallbackYear
  }
  const q = parseQuarterId(goal.quarterId)
  if (q && (typeof goal.year !== 'number' || q.year >= goal.year)) {
    return q.year
  }
  if (typeof goal.year === 'number' && !isNaN(goal.year)) return goal.year
  return fallbackYear
}

function normalizeGoalsOnLoad(rawGoals, currentYear) {
  let backfilled = false
  const goals = (Array.isArray(rawGoals) ? rawGoals : []).map(g => {
    const next = { ...g }
    if (!VALID_TAGS.includes(next.tag)) {
      next.tag = 'personal'
      backfilled = true
    }
    if (next.tag !== 'personal') {
      if (next.adventureId !== null) {
        next.adventureId = null
        backfilled = true
      }
    } else if (next.adventureId === undefined) {
      next.adventureId = null
      backfilled = true
    }
    if (!VALID_PRIORITIES.includes(next.priority)) {
      next.priority = 'medium'
      backfilled = true
    }
    if (typeof next.year !== 'number' || isNaN(next.year)) {
      if (next.status === 'done') {
        const q = parseQuarterId(next.quarterId)
        const compYear = next.completedAt ? new Date(next.completedAt).getFullYear() : NaN
        next.year = q ? q.year : (!isNaN(compYear) ? compYear : currentYear)
      } else {
        next.year = currentYear
      }
      backfilled = true
    }
    return next
  })
  return { goals, backfilled }
}

function normalizeAdventuresOnLoad(rawAdventures) {
  if (!Array.isArray(rawAdventures)) return []
  return rawAdventures
    .filter(a => a && typeof a.id === 'string' && typeof a.name === 'string' && a.name.trim())
    .map(a => ({
      id: a.id,
      name: a.name.trim(),
      targetDate: typeof a.targetDate === 'string' ? a.targetDate : ''
    }))
}

export const usePlanStore = defineStore('plan', {
  state: () => ({
    goals: [],          // [{ id, text, status, quarterId, createdAt, completedAt, tag, adventureId, priority, year }]
    adventures: [],     // [{ id, name, targetDate }]
    initialized: false,
    loading: false,
    loadError: false,
    loadedUserId: null
  }),

  getters: {
    backlogGoals: (state) => state.goals.filter(g => g.status === 'backlog'),
    goalsForQuarter: (state) => (quarterId) =>
      sortQuarterGoals(
        state.goals.filter(g => g.quarterId === quarterId && (g.status === 'active' || g.status === 'done'))
      ),
    activeGoalsForQuarter: (state) => (quarterId) =>
      sortQuarterGoals(
        state.goals.filter(g => g.quarterId === quarterId && g.status === 'active')
      ),
    doneGoalsForQuarter: (state) => (quarterId) =>
      sortQuarterGoals(
        state.goals.filter(g => g.quarterId === quarterId && g.status === 'done')
      ),
    yearGoalCount: (state) => (year) => {
      const targetYear = Number(year) || new Date().getFullYear()
      return state.goals.filter(g => goalYearForCap(g, targetYear) === targetYear).length
    },
    canAddGoalForYear() {
      return (year) => {
        const targetYear = Number(year) || new Date().getFullYear()
        return this.yearGoalCount(targetYear) < MAX_GOALS_PER_YEAR
      }
    },
    reviewQuarters: (state) => (currentQuarterId) => {
      const quarterIds = [...new Set(
        state.goals
          .filter(g => g.status === 'active' && g.quarterId && compareQuarterIds(g.quarterId, currentQuarterId) < 0)
          .map(g => g.quarterId)
      )].sort(compareQuarterIds)

      return quarterIds.map(qid => ({
        id: qid,
        label: formatQuarterLabel(qid),
        activeGoals: sortQuarterGoals(state.goals.filter(g => g.quarterId === qid && g.status === 'active')),
        doneGoals: sortQuarterGoals(state.goals.filter(g => g.quarterId === qid && g.status === 'done'))
      }))
    },
    pastQuarters: (state) => (currentQuarterId) => {
      const quarterIds = [...new Set(
        state.goals
          .filter(g => g.status === 'done' && g.quarterId && compareQuarterIds(g.quarterId, currentQuarterId) < 0)
          .map(g => g.quarterId)
      )].sort((a, b) => compareQuarterIds(b, a))

      return quarterIds.map(qid => ({
        id: qid,
        label: formatQuarterLabel(qid),
        doneGoals: sortQuarterGoals(state.goals.filter(g => g.quarterId === qid && g.status === 'done'))
      }))
    }
  },

  actions: {
    canSave() {
      const authStore = useAuthStore()
      if (authStore.isLoggedIn) {
        return this.initialized && !this.loadError && this.loadedUserId === authStore.userId
      }
      return this.initialized && !this.loadError && this.loadedUserId === null
    },

    resetState() {
      if (this._saveTimer) {
        clearTimeout(this._saveTimer)
        this._saveTimer = null
      }
      this.goals = []
      this.adventures = []
      this.initialized = false
      this.loading = false
      this.loadError = false
      this.loadedUserId = null
    },

    async loadFromSupabase() {
      const authStore = useAuthStore()
      if (authStore.loading) await authStore.init()
      if (!authStore.isLoggedIn) return

      if (this.loadedUserId !== authStore.userId) {
        this.resetState()
      }

      this.loading = true
      this.loadError = false

      const { data, error } = await supabase
        .from('user_data')
        .select('data')
        .eq('user_id', authStore.userId)
        .eq('data_type', DATA_TYPE)
        .maybeSingle()

      this.loading = false

      if (error) {
        console.error('Error loading goal plan from Supabase:', error)
        this.loadError = true
        this.initialized = false
        this.loadedUserId = null
        return
      }

      if (!data) {
        this.goals = []
        this.adventures = []
        this.loadError = false
        this.initialized = true
        this.loadedUserId = authStore.userId
        this.saveToLocalStorage()
        return
      }

      const parsed = data.data || {}
      const currentYear = new Date().getFullYear()
      const { goals, backfilled } = normalizeGoalsOnLoad(parsed.goals, currentYear)
      this.goals = goals
      this.adventures = normalizeAdventuresOnLoad(parsed.adventures)
      this.loadError = false
      this.initialized = true
      this.loadedUserId = authStore.userId
      this.saveToLocalStorage()
      if (backfilled) {
        this.saveToSupabase()
      }
    },

    saveToSupabase() {
      const authStore = useAuthStore()
      if (!authStore.isLoggedIn) return
      // Never overwrite Supabase before the plan has been loaded for the current user
      if (!this.canSave()) return

      const targetUserId = authStore.userId
      if (this._saveTimer) clearTimeout(this._saveTimer)
      this._saveTimer = setTimeout(() => {
        if (!authStore.isLoggedIn || authStore.userId !== targetUserId || !this.canSave()) return
        const payload = { goals: this.goals, adventures: this.adventures }
        supabase.from('user_data').upsert({
          user_id: targetUserId,
          data_type: DATA_TYPE,
          data: payload,
          updated_at: new Date().toISOString()
        }, { onConflict: 'user_id,data_type' }).then(({ error }) => {
          if (error) console.error('Error saving goal plan to Supabase:', error)
        })
      }, 400)
    },

    async initialize() {
      const authStore = useAuthStore()
      if (authStore.loading) await authStore.init()

      if (authStore.isLoggedIn) {
        if (this.initialized && !this.loadError && this.loadedUserId === authStore.userId) {
          return
        }
        await this.loadFromSupabase()
        return
      }

      if (this.loadedUserId !== null) {
        this.resetState()
      }
      if (this.initialized) return

      const currentYear = new Date().getFullYear()
      try {
        const stored = localStorage.getItem(LS_KEY)
        if (stored) {
          const data = JSON.parse(stored)
          const { goals } = normalizeGoalsOnLoad(data.goals, currentYear)
          this.goals = goals
          this.adventures = normalizeAdventuresOnLoad(data.adventures)
        } else {
          this.goals = []
          this.adventures = []
        }
      } catch (error) {
        console.error('Error loading goal plan from localStorage:', error)
        this.goals = []
        this.adventures = []
      }
      this.loadError = false
      this.initialized = true
      this.loadedUserId = null
      this.saveToLocalStorage()
    },

    saveToLocalStorage() {
      if (!this.canSave()) return
      try {
        const payload = { goals: this.goals, adventures: this.adventures }
        localStorage.setItem(LS_KEY, JSON.stringify(payload))
      } catch (error) {
        console.error('Error saving goal plan to localStorage:', error)
      }
    },

    persist() {
      if (!this.canSave()) return false
      this.saveToLocalStorage()
      this.saveToSupabase()
      return true
    },

    addAdventure(name, targetDate = '') {
      if (!this.canSave()) return null
      const trimmed = (name || '').trim()
      if (!trimmed) return null
      const randomSuffix = Math.random().toString(36).slice(2, 7)
      const adventure = {
        id: `adv-${generateTimestamp()}-${randomSuffix}`,
        name: trimmed,
        targetDate: typeof targetDate === 'string' ? targetDate.trim() : ''
      }
      this.adventures = [...this.adventures, adventure]
      this.persist()
      return adventure
    },

    updateAdventure(id, updates = {}) {
      if (!this.canSave()) return false
      const target = this.adventures.find(a => a.id === id)
      if (!target) return false
      const nextName = updates.name !== undefined ? String(updates.name).trim() : target.name
      if (!nextName) return false
      const nextDate = updates.targetDate !== undefined ? String(updates.targetDate || '').trim() : target.targetDate
      this.adventures = this.adventures.map(a =>
        a.id === id ? { ...a, name: nextName, targetDate: nextDate } : a
      )
      this.persist()
      return true
    },

    removeAdventure(id) {
      if (!this.canSave()) return false
      const exists = this.adventures.some(a => a.id === id)
      if (!exists) return false
      this.adventures = this.adventures.filter(a => a.id !== id)
      this.goals = this.goals.map(g =>
        g.adventureId === id ? { ...g, adventureId: null } : g
      )
      this.persist()
      return true
    },

    addGoal(textOrOptions, quarterIdArg = null) {
      if (!this.canSave()) return null
      const opts = typeof textOrOptions === 'object' && textOrOptions !== null
        ? textOrOptions
        : { text: textOrOptions, quarterId: quarterIdArg }

      const t = (opts.text || '').trim()
      if (!t) return null

      const qParsed = parseQuarterId(opts.quarterId)
      const goalYear = typeof opts.year === 'number' && !isNaN(opts.year)
        ? opts.year
        : (qParsed ? qParsed.year : new Date().getFullYear())

      if (!this.canAddGoalForYear(goalYear)) return null

      const tag = VALID_TAGS.includes(opts.tag) ? opts.tag : 'personal'
      const adventureId = tag === 'personal' && opts.adventureId && this.adventures.some(a => a.id === opts.adventureId)
        ? opts.adventureId
        : null
      const priority = VALID_PRIORITIES.includes(opts.priority) ? opts.priority : 'medium'

      const randomSuffix = Math.random().toString(36).slice(2, 7)
      const goal = {
        id: `g-${generateTimestamp()}-${randomSuffix}`,
        text: t,
        status: opts.quarterId ? 'active' : 'backlog',
        quarterId: opts.quarterId || null,
        createdAt: new Date().toISOString(),
        completedAt: null,
        tag,
        adventureId,
        priority,
        year: goalYear
      }
      this.goals = [...this.goals, goal]
      this.persist()
      return goal
    },

    updateGoal(id, textOrUpdates) {
      if (!this.canSave()) return false
      const target = this.goals.find(g => g.id === id)
      if (!target) return false

      const updates = typeof textOrUpdates === 'object' && textOrUpdates !== null
        ? textOrUpdates
        : { text: textOrUpdates }

      const nextText = updates.text !== undefined ? String(updates.text || '').trim() : target.text
      if (!nextText) return false

      const nextTag = updates.tag !== undefined && VALID_TAGS.includes(updates.tag)
        ? updates.tag
        : (target.tag || 'personal')

      let nextAdventureId = updates.adventureId !== undefined ? updates.adventureId : target.adventureId
      if (nextTag !== 'personal' || (nextAdventureId && !this.adventures.some(a => a.id === nextAdventureId))) {
        nextAdventureId = null
      }

      const nextPriority = updates.priority !== undefined && VALID_PRIORITIES.includes(updates.priority)
        ? updates.priority
        : (target.priority || 'medium')

      this.goals = this.goals.map(g =>
        g.id === id
          ? {
              ...g,
              text: nextText,
              tag: nextTag,
              adventureId: nextAdventureId || null,
              priority: nextPriority
            }
          : g
      )
      this.persist()
      return true
    },

    removeGoal(id) {
      if (!this.canSave()) return false
      const target = this.goals.find(g => g.id === id)
      if (!target || target.status === 'done') return false
      this.goals = this.goals.filter(g => g.id !== id)
      this.persist()
      return true
    },

    activateGoal(id, quarterId) {
      if (!this.canSave() || !quarterId) return false
      const exists = this.goals.some(g => g.id === id)
      if (!exists) return false
      const qParsed = parseQuarterId(quarterId)
      this.goals = this.goals.map(g =>
        g.id === id
          ? {
              ...g,
              status: 'active',
              quarterId,
              completedAt: null,
              year: qParsed ? qParsed.year : g.year
            }
          : g
      )
      this.persist()
      return true
    },

    returnToBacklog(id) {
      if (!this.canSave()) return false
      const target = this.goals.find(g => g.id === id)
      if (!target || target.status === 'done') return false
      this.goals = this.goals.map(g =>
        g.id === id
          ? { ...g, status: 'backlog', quarterId: null, completedAt: null }
          : g
      )
      this.persist()
      return true
    },

    carryOverGoal(id, toQuarterId) {
      if (!this.canSave() || !toQuarterId) return false
      const exists = this.goals.some(g => g.id === id)
      if (!exists) return false
      const qParsed = parseQuarterId(toQuarterId)
      this.goals = this.goals.map(g =>
        g.id === id
          ? {
              ...g,
              status: 'active',
              quarterId: toQuarterId,
              completedAt: null,
              year: qParsed ? qParsed.year : g.year
            }
          : g
      )
      this.persist()
      return true
    },

    toggleGoalDone(id, quarterId) {
      if (!this.canSave()) return false
      const target = this.goals.find(g => g.id === id)
      if (!target) return false
      const nextDone = target.status !== 'done'
      const resolvedQuarterId = target.quarterId || quarterId || null
      const qParsed = parseQuarterId(resolvedQuarterId)
      this.goals = this.goals.map(g => {
        if (g.id !== id) return g
        return {
          ...g,
          status: nextDone ? 'done' : 'active',
          quarterId: resolvedQuarterId,
          completedAt: nextDone ? new Date().toISOString() : null,
          year: qParsed ? qParsed.year : g.year
        }
      })
      this.persist()
      return true
    }
  }
})
