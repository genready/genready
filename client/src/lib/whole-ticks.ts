/** The numbers beside a chart that counts things: up to 5, whole, and each once. */
export function wholeTicks(max: number): number[] {
  return [...new Set([0, 0.25, 0.5, 0.75, 1].map((part) => Math.round(max * part)))];
}
