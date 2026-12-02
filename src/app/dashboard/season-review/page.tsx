import { redirect } from 'next/navigation'

export default async function LegacySeasonReview({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const params = await searchParams
  const query = new URLSearchParams()
  for (const key of ['season', 'compare', 'comps']) {
    const values = params[key]
    for (const value of typeof values === 'string' ? [values] : values ?? []) query.append(key, value)
  }
  redirect(`/dashboard/compare${query.size ? `?${query}` : ''}`)
}
