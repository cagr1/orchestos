import { getProject } from '../db/projects.ts'
import { listRunsByTaskId, type RunRecord } from '../db/runs.ts'

export function taskRuns(root: string, taskId: string, projectId?: string): RunRecord[] {
  return listRunsByTaskId(taskId, projectId ?? getProject(root)?.id ?? null)
}
