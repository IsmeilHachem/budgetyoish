import { defineStore } from 'pinia'
import { supabase } from '@/utils/supabase'
import { useAuthStore } from '@/stores/auth'
import { generateTimestamp } from '@/utils/dateUtils'

const LS_KEY = 'budgetish-goal-plan'
const DATA_TYPE = 'goal_plan'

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

export const usePlanStore = defineStore('plan', {
  state: () => ({
    goals: [],          // [{ id, text, status: 'backlog' | 'active' | 'done', quarterId, createdAt, completedAt }]
    initialized: false,
    loading: false,
    loadError: false,
    loadedUserId: null
  }),

  getters: {
    backlogGoals: (state) => state.goals.filter(g => g.status === 'backlog'),
    goalsForQuarter: (state) => (quarterId) =>
      state.goals.filter(g => g.quarterId === quarterId && (g.status === 'active' || g.status === 'done')),
    activeGoalsForQuarter: (state) => (quarterId) =>
      state.goals.filter(g => g.quarterId === quarterId && g.status === 'active'),
    doneGoalsForQuarter: (state) => (quarterId) =>
      state.goals.filter(g => g.quarterId === quarterId && g.status === 'done'),
    reviewQuarters: (state) => (currentQuarterId) => {
      const quarterIds = [...new Set(
        state.goals
          .filter(g => g.status === 'active' && g.quarterId && compareQuarterIds(g.quarterId, currentQuarterId) < 0)
          .map(g => g.quarterId)
      )].sort(compareQuarterIds)

      return quarterIds.map(qid => ({
        id: qid,
        label: formatQuarterLabel(qid),
        activeGoals: state.goals.filter(g => g.quarterId === qid && g.status === 'active'),
        doneGoals: state.goals.filter(g => g.quarterId === qid && g.status === 'done')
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
        doneGoals: state.goals.filter(g => g.quarterId === qid && g.status === 'done')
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
        this.loadError = false
        this.initialized = true
        this.loadedUserId = authStore.userId
        this.saveToLocalStorage()
        return
      }

      const parsed = data.data || {}
      this.goals = Array.isArray(parsed.goals) ? parsed.goals : []
      this.loadError = false
      this.initialized = true
      this.loadedUserId = authStore.userId
      this.saveToLocalStorage()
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
        const payload = { goals: this.goals }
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

      try {
        const stored = localStorage.getItem(LS_KEY)
        if (stored) {
          const data = JSON.parse(stored)
          this.goals = Array.isArray(data.goals) ? data.goals : []
        } else {
          this.goals = []
        }
      } catch (error) {
        console.error('Error loading goal plan from localStorage:', error)
        this.goals = []
      }
      this.loadError = false
      this.initialized = true
      this.loadedUserId = null
      this.saveToLocalStorage()
    },

    saveToLocalStorage() {
      if (!this.canSave()) return
      try {
        const payload = { goals: this.goals }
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

    addGoal(text, quarterId = null) {
      if (!this.canSave()) return null
      const t = (text || '').trim()
      if (!t) return null
      const randomSuffix = Math.random().toString(36).slice(2, 7)
      const goal = {
        id: `g-${generateTimestamp()}-${randomSuffix}`,
        text: t,
        status: quarterId ? 'active' : 'backlog',
        quarterId: quarterId || null,
        createdAt: new Date().toISOString(),
        completedAt: null
      }
      this.goals = [...this.goals, goal]
      this.persist()
      return goal
    },

    updateGoal(id, text) {
      if (!this.canSave()) return false
      const t = (text || '').trim()
      if (!t) return false
      const exists = this.goals.some(g => g.id === id)
      if (!exists) return false
      this.goals = this.goals.map(g => (g.id === id ? { ...g, text: t } : g))
      this.persist()
      return true
    },

    removeGoal(id) {
      if (!this.canSave()) return false
      const exists = this.goals.some(g => g.id === id)
      if (!exists) return false
      this.goals = this.goals.filter(g => g.id !== id)
      this.persist()
      return true
    },

    activateGoal(id, quarterId) {
      if (!this.canSave() || !quarterId) return false
      const exists = this.goals.some(g => g.id === id)
      if (!exists) return false
      this.goals = this.goals.map(g =>
        g.id === id
          ? { ...g, status: 'active', quarterId, completedAt: null }
          : g
      )
      this.persist()
      return true
    },

    returnToBacklog(id) {
      if (!this.canSave()) return false
      const exists = this.goals.some(g => g.id === id)
      if (!exists) return false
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
      this.goals = this.goals.map(g =>
        g.id === id
          ? { ...g, status: 'active', quarterId: toQuarterId, completedAt: null }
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
      this.goals = this.goals.map(g => {
        if (g.id !== id) return g
        return {
          ...g,
          status: nextDone ? 'done' : 'active',
          quarterId: g.quarterId || quarterId || null,
          completedAt: nextDone ? new Date().toISOString() : null
        }
      })
      this.persist()
      return true
    }
  }
})
