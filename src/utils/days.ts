/** A calendar day (`YYYY-MM-DD`) moved by `n` days (negative goes back). A day has no zone, so this is plain date arithmetic. */
export function addDays(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10)
}
