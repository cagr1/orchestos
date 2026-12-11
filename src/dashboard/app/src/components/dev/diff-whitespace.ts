import { Change } from '@codemirror/merge'
import { diffArrays } from 'diff'

function linesWithOffsets(text: string) {
  const lines = text.match(/[^\n]*\n|[^\n]+$/g) ?? []
  const offsets = [0]
  let position = 0
  for (const line of lines) {
    position += line.length
    offsets.push(position)
  }
  return { lines: lines.map((line) => line.replace(/[^\S\n]/g, '')), offsets }
}

export function diffIgnoringWhitespace(original: string, modified: string): Change[] {
  const { lines: before, offsets: offsetsA } = linesWithOffsets(original)
  const { lines: after, offsets: offsetsB } = linesWithOffsets(modified)
  const changes = diffArrays(before, after, { maxEditLength: 1000 })
  if (!changes) {
    // Keep matching edges even when a large edit reaches the diff's work limit.
    let start = 0
    let endA = before.length
    let endB = after.length
    while (start < endA && start < endB && before[start] === after[start]) start++
    while (endA > start && endB > start && before[endA - 1] === after[endB - 1]) {
      endA--
      endB--
    }
    if (endA !== endB) {
      return [new Change(offsetsA[start], offsetsA[endA], offsetsB[start], offsetsB[endB])]
    }
    const result: Change[] = []
    let index = start
    while (index < endA) {
      if (before[index] === after[index]) {
        index++
        continue
      }
      const from = index++
      while (index < endA && before[index] !== after[index]) index++
      result.push(new Change(offsetsA[from], offsetsA[index], offsetsB[from], offsetsB[index]))
    }
    return result
  }
  const result: Change[] = []
  let indexA = 0
  let indexB = 0
  let startA = 0
  let startB = 0
  function finishChange() {
    if (startA !== indexA || startB !== indexB) {
      result.push(
        new Change(offsetsA[startA], offsetsA[indexA], offsetsB[startB], offsetsB[indexB]),
      )
    }
  }
  for (const change of changes) {
    if (change.removed) {
      indexA += change.count
    } else if (change.added) {
      indexB += change.count
    } else {
      finishChange()
      indexA += change.count
      indexB += change.count
      startA = indexA
      startB = indexB
    }
  }
  finishChange()
  return result
}
