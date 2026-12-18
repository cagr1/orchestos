import { useEffect, useState } from 'react'
import { getConfig } from '@/api/settings'
import { listTaskSteps } from '@/api/tasks'
import { type AgentActivity, latestAgentActivity } from './agentActivity'
import { type PhaseEvent, phaseEvents } from './phaseItems'

export function useTaskLiveActivity(
  taskId: string,
  projectId: string | null | undefined,
  running: boolean,
) {
  const [activity, setActivity] = useState<AgentActivity | null>(null)
  const [now, setNow] = useState(0)
  const [phases, setPhases] = useState<PhaseEvent[]>([])
  const [roleColors, setRoleColors] = useState<Record<string, { color?: string } | null>>({})
  useEffect(() => {
    setActivity(null)
    setPhases([])
    if (!running || !projectId) return
    const controller = new AbortController()
    getConfig(projectId, controller.signal)
      .then((config) => {
        if (!controller.signal.aborted) setRoleColors(config.roleAssignments ?? {})
      })
      .catch(() => {})
    let cursor = 0
    let timer: ReturnType<typeof setTimeout>
    const poll = async () => {
      try {
        const steps = await listTaskSteps(taskId, projectId, cursor, controller.signal)
        if (controller.signal.aborted) return
        for (const step of steps) cursor = Math.max(cursor, step.id)
        if (steps.some((step) => step.type === 'agent_activity'))
          setActivity(latestAgentActivity(steps))
        const added = phaseEvents(steps)
        if (added.length) setPhases((current) => [...current, ...added])
      } catch {
        // A later poll can recover from a failed request.
      }
      if (controller.signal.aborted) return
      setNow(Date.now())
      timer = setTimeout(poll, 1000)
    }
    void poll()
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
  }, [running, taskId, projectId])
  return { activity, phases, roleColors, now }
}
