/**
 * Mechanical relevance between lessons and text: no model, no embeddings.
 */

// Vacías de ES y EN, y genéricas del dominio: comparten casi todas las tareas.
const STOP_WORDS = new Set(
  `about after also always because before been being both cada como cuando desde does done donde
  each ella ellos entre esta estas este estos every from have into just like make more most must
  need never only other over para pero porque should sobre solo some such than that their them
  then there these they this those through todo toda todos todas under until uses using very
  when where which while will with without would your antes aunque debe deben hace hacer
  hasta mismo nada nunca siempre tiene tienen usar
  again against already around behind below between came come comes could down during either even
  gets give given goes gone here instead keep know last less long many might much next once
  onto same several shall since still take thing things toward upon want well went were what
  whether whose within yours aquel aquella aquellos algo alguna alguno algunas algunos ahora
  aqui bajo bien casi cierto cual cuales cualquier dentro dice donde durante ellas ellos entonces
  eran eres estaba estaban estar estoy fuera fueron hacia haya igual luego mejor menos misma
  mismas mismos mucha mucho muchos nadie ninguna ninguno nuestro otra otras otro otros pueda
  puede pueden quien sera seria según segun solamente suyo tambien tampoco tanto tener tenia
  tras unas unos varias varios
  task tasks tarea tareas project projects proyecto proyectos file files archivo archivos agent
  agents agente agentes user users usuario usuarios code codigo`.split(/\s+/),
)

/** Stems (first 5 letters) of the meaningful words, without accents or case. */
export function wordStems(text: string): Set<string> {
  const words = text
    .replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .match(/\p{L}{4,}/gu)
  return new Set((words ?? []).filter((word) => !STOP_WORDS.has(word)).map((w) => w.slice(0, 5)))
}

export function sharedWords(a: Set<string>, b: Set<string>): number {
  let count = 0
  for (const stem of a) if (b.has(stem)) count++
  return count
}

type Candidate = {
  trigger: string
  action: string
  project_id: string | null
  created_at: string
}

/** Lessons sharing at least one word with the task: most matches, then project, then newest. */
export function relevantLessons<T extends Candidate>(lessons: T[], taskText: string): T[] {
  const task = wordStems(taskText)
  return lessons
    .map((lesson) => ({
      lesson,
      hits: sharedWords(wordStems(`${lesson.trigger} ${lesson.action}`), task),
    }))
    .filter(({ hits }) => hits > 0)
    .sort(
      (a, b) =>
        b.hits - a.hits ||
        Number(b.lesson.project_id !== null) - Number(a.lesson.project_id !== null) ||
        b.lesson.created_at.localeCompare(a.lesson.created_at),
    )
    .map(({ lesson }) => lesson)
}
