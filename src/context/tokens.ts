export function estimateTokens(text: string): number {
  return Math.round(text.length / 4)
}
