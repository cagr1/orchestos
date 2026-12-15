export type Candidate = {
  id: string
  label: string
  command: string
  source: 'script' | 'static' | 'launch'
}
