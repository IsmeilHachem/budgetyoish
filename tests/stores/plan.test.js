import { describe, it, expect, beforeEach, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { usePlanStore, compareQuarterIds, MAX_GOALS_PER_YEAR } from '@/stores/plan'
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
    expect(store.adventures).toEqual([])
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
    expect(store.addAdventure('Should not add')).toBeNull()
    expect(localStorage.getItem('budgetish-goal-plan')).toBeNull()

    vi.advanceTimersByTime(500)
    expect(supabase.from('user_data').upsert).not.toHaveBeenCalled()
  })

  it('addGoal, updateGoal, removeGoal manage backlog goals and persist to goal_plan with default Personal tag', async () => {
    const chain = supabase.from('user_data').select('data')
    chain.maybeSingle.mockResolvedValueOnce({ data: null, error: null })

    const store = usePlanStore()
    await store.initialize()

    expect(store.addGoal('')).toBeNull()
    expect(store.addGoal('   ')).toBeNull()

    const g1 = store.addGoal('First goal')
    const g2 = store.addGoal('Second goal')
    expect(g1.id).not.toBe(g2.id)
    expect(g1.tag).toBe('personal')
    expect(g1.priority).toBe('medium')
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
        data: { goals: store.goals, adventures: [] }
      }),
      { onConflict: 'user_id,data_type' }
    )
  })

  it('refuses to remove or return completed goals to backlog, and sorts active above completed by priority', async () => {
    const chain = supabase.from('user_data').select('data')
    chain.maybeSingle.mockResolvedValueOnce({ data: null, error: null })

    const store = usePlanStore()
    await store.initialize()

    const gLow = store.addGoal({ text: 'Low active', priority: 'low', quarterId: '2027-Q1' })
    const gHighDone = store.addGoal({ text: 'High done', priority: 'high', quarterId: '2027-Q1' })
    const gHighActive = store.addGoal({ text: 'High active', priority: 'high', quarterId: '2027-Q1' })
    const gMedActive = store.addGoal({ text: 'Med active', priority: 'medium', quarterId: '2027-Q1' })

    store.toggleGoalDone(gHighDone.id, '2027-Q1')

    // Completed goal cannot be removed or returned to backlog
    expect(store.removeGoal(gHighDone.id)).toBe(false)
    expect(store.returnToBacklog(gHighDone.id)).toBe(false)

    // Unfinished goals sort above completed goals, each group High -> Medium -> Low
    const sorted = store.goalsForQuarter('2027-Q1')
    expect(sorted.map(g => g.id)).toEqual([
      gHighActive.id,
      gMedActive.id,
      gLow.id,
      gHighDone.id
    ])
  })

  it('manages mini adventures and detaches goals without deleting them when a mini adventure is deleted', async () => {
    const chain = supabase.from('user_data').select('data')
    chain.maybeSingle.mockResolvedValueOnce({ data: null, error: null })

    const store = usePlanStore()
    await store.initialize()

    const adv = store.addAdventure('Surfing Trip', '2027-07-15')
    expect(adv).toBeTruthy()
    expect(adv.targetDate).toBe('2027-07-15')

    const goal = store.addGoal({
      text: 'Book surfboard rental',
      tag: 'personal',
      adventureId: adv.id,
      priority: 'high'
    })
    expect(goal.adventureId).toBe(adv.id)

    expect(store.removeAdventure(adv.id)).toBe(true)
    expect(store.adventures).toEqual([])
    // Goal still exists, keeps 'personal' tag, adventureId cleared to null
    expect(store.goals).toHaveLength(1)
    expect(store.goals[0].id).toBe(goal.id)
    expect(store.goals[0].tag).toBe('personal')
    expect(store.goals[0].adventureId).toBeNull()
  })

  it('enforces 50-goal annual cap and frees a spot when an unfinished goal is removed', async () => {
    vi.setSystemTime(new Date(2027, 0, 10, 12, 0, 0))
    const existing = Array.from({ length: MAX_GOALS_PER_YEAR }, (_, i) => ({
      id: `g-${i}`,
      text: `Goal ${i}`,
      status: i === 0 ? 'done' : 'backlog',
      quarterId: i === 0 ? '2027-Q1' : null,
      createdAt: '2027-01-01T00:00:00.000Z',
      completedAt: i === 0 ? '2027-01-02T00:00:00.000Z' : null,
      tag: 'personal',
      adventureId: null,
      priority: 'medium',
      year: 2027
    }))

    const chain = supabase.from('user_data').select('data')
    chain.maybeSingle.mockResolvedValueOnce({ data: { data: { goals: existing, adventures: [] } }, error: null })

    const store = usePlanStore()
    await store.initialize()

    expect(store.yearGoalCount(2027)).toBe(50)
    expect(store.canAddGoalForYear(2027)).toBe(false)
    expect(store.addGoal('51st goal')).toBeNull()

    // Removing an unfinished goal frees a spot
    expect(store.removeGoal('g-1')).toBe(true)
    expect(store.yearGoalCount(2027)).toBe(49)
    expect(store.canAddGoalForYear(2027)).toBe(true)
    expect(store.addGoal('New 50th goal')).toBeTruthy()
  })

  it('backfills missing year once on load and a saved year stays the same when loaded in a later year', async () => {
    // Load in 2027 with a legacy goal missing "year"
    vi.setSystemTime(new Date(2027, 5, 1, 12, 0, 0))
    const chain = supabase.from('user_data').select('data')
    chain.maybeSingle.mockResolvedValueOnce({
      data: {
        data: {
          goals: [
            {
              id: 'legacy-1',
              text: 'Legacy unfinished goal',
              status: 'backlog',
              quarterId: null,
              createdAt: '2027-01-01T00:00:00.000Z',
              completedAt: null
            }
          ]
        }
      },
      error: null
    })

    const store = usePlanStore()
    await store.initialize()

    expect(store.goals[0].year).toBe(2027)
    expect(store.goals[0].tag).toBe('personal')
    expect(store.goals[0].priority).toBe('medium')

    // Saved immediately after load so the year is persisted
    vi.advanceTimersByTime(500)
    expect(supabase.from('user_data').upsert).toHaveBeenCalledTimes(1)
    const savedGoals = supabase.from('user_data').upsert.mock.calls[0][0].data.goals
    expect(savedGoals[0].year).toBe(2027)

    // Now advance calendar to 2028 and load the saved payload in a fresh store
    vi.setSystemTime(new Date(2028, 1, 1, 12, 0, 0))
    vi.clearAllMocks()
    setActivePinia(createPinia())
    useAuthStore.mockReturnValue(mockAuth)

    chain.maybeSingle.mockResolvedValueOnce({
      data: { data: { goals: savedGoals, adventures: [] } },
      error: null
    })

    const store2028 = usePlanStore()
    await store2028.initialize()

    // The saved year (2027) stays 2027 and does NOT change to 2028
    expect(store2028.goals[0].year).toBe(2027)
    vi.advanceTimersByTime(500)
    expect(supabase.from('user_data').upsert).not.toHaveBeenCalled()
  })

  it('resetState clears in-memory goals and adventures and cancels pending saves on account switch', async () => {
    const chain = supabase.from('user_data').select('data')
    chain.maybeSingle.mockResolvedValueOnce({ data: null, error: null })

    const store = usePlanStore()
    await store.initialize()
    store.addGoal('User 1 goal')
    store.addAdventure('User 1 adventure')

    store.resetState()
    expect(store.goals).toEqual([])
    expect(store.adventures).toEqual([])
    expect(store.initialized).toBe(false)
    expect(store.loadedUserId).toBeNull()

    vi.advanceTimersByTime(500)
    expect(supabase.from('user_data').upsert).not.toHaveBeenCalled()
  })

  it('detects past quarters across a year change and handles carryOverGoal and returnToBacklog using a fixed fake date', async () => {
    // Fixed date: Feb 15, 2027 -> current quarter is 2027-Q1
    vi.setSystemTime(new Date(2027, 1, 15, 12, 0, 0))
    const now = new Date()
    const currentQuarterId = `${now.getFullYear()}-Q${Math.floor(now.getMonth() / 3) + 1}`
    expect(currentQuarterId).toBe('2027-Q1')
    expect(compareQuarterIds('2026-Q4', '2027-Q1')).toBeLessThan(0)
    expect(compareQuarterIds('2026-Q3', '2026-Q4')).toBeLessThan(0)

    const chain = supabase.from('user_data').select('data')
    chain.maybeSingle.mockResolvedValueOnce({ data: null, error: null })

    const store = usePlanStore()
    await store.initialize()

    // Create goals in 2026-Q3, 2026-Q4, and 2027-Q1
    const q4Done = store.addGoal('Finished Q4 goal')
    store.activateGoal(q4Done.id, '2026-Q4')
    store.toggleGoalDone(q4Done.id, '2026-Q4')

    const q4Unfinished1 = store.addGoal('Carry me to Q1 2027')
    store.activateGoal(q4Unfinished1.id, '2026-Q4')

    const q4Unfinished2 = store.addGoal('Return me to backlog')
    store.activateGoal(q4Unfinished2.id, '2026-Q4')

    const q3Unfinished = store.addGoal('Old Q3 goal')
    store.activateGoal(q3Unfinished.id, '2026-Q3')

    const q1Active = store.addGoal('Current Q1 goal')
    store.activateGoal(q1Active.id, '2027-Q1')

    // Review quarters: grouped oldest first (2026-Q3 then 2026-Q4), excludes 2027-Q1
    const reviews = store.reviewQuarters(currentQuarterId)
    expect(reviews.map(r => r.id)).toEqual(['2026-Q3', '2026-Q4'])
    expect(reviews[1].doneGoals.map(g => g.id)).toEqual([q4Done.id])
    expect(reviews[1].activeGoals.map(g => g.id)).toEqual([q4Unfinished1.id, q4Unfinished2.id])

    // Past quarters: includes 2026-Q4 with its completed goal
    const past = store.pastQuarters(currentQuarterId)
    expect(past.map(p => p.id)).toEqual(['2026-Q4'])
    expect(past[0].doneGoals.map(g => g.id)).toEqual([q4Done.id])

    // Carry over q4Unfinished1 to 2027-Q1
    expect(store.carryOverGoal(q4Unfinished1.id, currentQuarterId)).toBe(true)
    expect(store.activeGoalsForQuarter('2027-Q1').map(g => g.id)).toContain(q4Unfinished1.id)

    // Return q4Unfinished2 and q3Unfinished to backlog
    expect(store.returnToBacklog(q4Unfinished2.id)).toBe(true)
    expect(store.returnToBacklog(q3Unfinished.id)).toBe(true)
    expect(store.backlogGoals.map(g => g.id)).toEqual([q4Unfinished2.id, q3Unfinished.id])

    // Once all past unfinished goals are resolved, reviewQuarters is empty
    expect(store.reviewQuarters(currentQuarterId)).toEqual([])
    // And 2026-Q4 completed history remains intact in pastQuarters
    expect(store.pastQuarters(currentQuarterId)).toHaveLength(1)
    expect(store.pastQuarters(currentQuarterId)[0].doneGoals[0].id).toBe(q4Done.id)
  })
})
