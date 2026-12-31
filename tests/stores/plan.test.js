import { describe, it, expect, beforeEach, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { usePlanStore } from '@/stores/plan'
import { useAuthStore } from '@/stores/auth'
import { supabase } from '@/utils/supabase'

vi.mock('@/utils/supabase', () => {
  const upsertFn = vi.fn().mockResolvedValue({ error: null })
  const maybeSingleFn = vi.fn().mockResolvedValue({ data: null, error: null })
  const eqChain = { eq: vi.fn(), maybeSingle: maybeSingleFn }
  eqChain.eq.mockReturnValue(eqChain)
  const selectFn = vi.fn(() => eqChain)
  const fromFn = vi.fn(() => ({
    select: selectFn,
    upsert: upsertFn
  }))

  return {
    supabase: {
      from: fromFn,
      auth: {
        getSession: vi.fn().mockResolvedValue({ data: { session: null } }),
        onAuthStateChange: vi.fn()
      }
    }
  }
})

vi.mock('@/stores/auth', () => ({
  useAuthStore: vi.fn()
}))

describe('Plan Store (goal_plan)', () => {
  let mockAuth

  beforeEach(() => {
    vi.clearAllTimers()
    vi.useFakeTimers()
    setActivePinia(createPinia())
    localStorage.clear()
    vi.clearAllMocks()

    mockAuth = {
      isLoggedIn: true,
      userId: 'test-user-id',
      loading: false,
      init: vi.fn().mockResolvedValue()
    }
    useAuthStore.mockReturnValue(mockAuth)
  })

  it('loads from goal_plan per user and never touches spain_plan', async () => {
    localStorage.setItem('budgetish-spain-plan', JSON.stringify({ done: { old: true } }))
    const chain = supabase.from('user_data').select('data')
    chain.maybeSingle.mockResolvedValueOnce({ data: null, error: null })

    const store = usePlanStore()
    await store.initialize()

    expect(chain.eq).toHaveBeenCalledWith('user_id', 'test-user-id')
    expect(chain.eq).toHaveBeenCalledWith('data_type', 'goal_plan')
    expect(store.initialized).toBe(true)
    expect(store.loadError).toBe(false)
    expect(store.goals).toEqual([])
    expect(JSON.parse(localStorage.getItem('budgetish-spain-plan'))).toEqual({ done: { old: true } })
  })

  it('blocks saving and editing when loadFromSupabase fails', async () => {
    const chain = supabase.from('user_data').select('data')
    chain.maybeSingle.mockResolvedValueOnce({ data: null, error: { message: 'Failed' } })

    const store = usePlanStore()
    await store.initialize()

    expect(store.loadError).toBe(true)
    expect(store.initialized).toBe(false)
    expect(store.addGoal('Should not add')).toBeNull()
    expect(localStorage.getItem('budgetish-goal-plan')).toBeNull()

    vi.advanceTimersByTime(500)
    expect(supabase.from('user_data').upsert).not.toHaveBeenCalled()
  })

  it('addGoal, updateGoal, removeGoal manage backlog goals and persist to goal_plan', async () => {
    const chain = supabase.from('user_data').select('data')
    chain.maybeSingle.mockResolvedValueOnce({ data: null, error: null })

    const store = usePlanStore()
    await store.initialize()

    expect(store.addGoal('')).toBeNull()
    expect(store.addGoal('   ')).toBeNull()

    const g1 = store.addGoal('First goal')
    const g2 = store.addGoal('Second goal')
    expect(g1.id).not.toBe(g2.id)
    expect(store.backlogGoals).toHaveLength(2)

    expect(store.updateGoal(g1.id, '  Updated first goal  ')).toBe(true)
    expect(store.updateGoal(g1.id, '   ')).toBe(false)
    expect(store.backlogGoals.find(g => g.id === g1.id).text).toBe('Updated first goal')

    expect(store.removeGoal(g2.id)).toBe(true)
    expect(store.backlogGoals).toHaveLength(1)

    const stored = JSON.parse(localStorage.getItem('budgetish-goal-plan'))
    expect(stored.goals).toHaveLength(1)
    expect(stored.goals[0].text).toBe('Updated first goal')

    vi.advanceTimersByTime(500)
    expect(supabase.from('user_data').upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        user_id: 'test-user-id',
        data_type: 'goal_plan',
        data: { goals: store.goals }
      }),
      { onConflict: 'user_id,data_type' }
    )
  })

  it('activateGoal, toggleGoalDone, and returnToBacklog transition goal status without auto-filling', async () => {
    const chain = supabase.from('user_data').select('data')
    chain.maybeSingle.mockResolvedValueOnce({ data: null, error: null })

    const store = usePlanStore()
    await store.initialize()

    const g1 = store.addGoal('Goal 1')
    const g2 = store.addGoal('Goal 2')

    expect(store.activateGoal(g1.id, '2026-Q4')).toBe(true)
    expect(store.activeGoalsForQuarter('2026-Q4')).toHaveLength(1)
    expect(store.backlogGoals).toHaveLength(1)

    expect(store.toggleGoalDone(g1.id, '2026-Q4')).toBe(true)
    expect(store.doneGoalsForQuarter('2026-Q4')).toHaveLength(1)
    expect(store.activeGoalsForQuarter('2026-Q4')).toHaveLength(0)
    // g2 stays in backlog (no auto-replacement)
    expect(store.backlogGoals.map(g => g.id)).toEqual([g2.id])

    expect(store.returnToBacklog(g1.id)).toBe(true)
    expect(store.goalsForQuarter('2026-Q4')).toHaveLength(0)
    expect(store.backlogGoals).toHaveLength(2)
  })

  it('resetState clears in-memory state and cancels pending saves on account switch', async () => {
    const chain = supabase.from('user_data').select('data')
    chain.maybeSingle.mockResolvedValueOnce({ data: null, error: null })

    const store = usePlanStore()
    await store.initialize()
    store.addGoal('User 1 goal')

    store.resetState()
    expect(store.goals).toEqual([])
    expect(store.initialized).toBe(false)
    expect(store.loadedUserId).toBeNull()

    vi.advanceTimersByTime(500)
    expect(supabase.from('user_data').upsert).not.toHaveBeenCalled()
  })
})
