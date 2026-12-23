import { appendFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

// Restrict baselines to completed runs of this workflow on the same branch/event.
// A second scope check at render time isolates PR numbers and service sets.
export async function priorRun(env, request = fetch) {
  async function get(path) {
    const res = await request(
      env.GITHUB_API_URL + '/repos/' + env.GITHUB_REPOSITORY + '/actions/' + path,
      {
        headers: { Authorization: 'Bearer ' + env.GH_TOKEN },
        signal: AbortSignal.timeout(6000),
        redirect: 'error',
      },
    )
    if (!res.ok) throw Error('history unavailable')
    return res.json()
  }
  const run = await get('runs/' + env.GITHUB_RUN_ID)
  const query = new URLSearchParams({
    event: run.event,
    branch: run.head_branch,
    status: 'completed',
    per_page: 30,
  })
  const { workflow_runs: runs } = await get('workflows/' + run.workflow_id + '/runs?' + query)
  const candidates = runs.filter(
    (r) =>
      Number.isSafeInteger(r.id) &&
      r.run_number < run.run_number &&
      r.head_repository?.full_name === env.GITHUB_REPOSITORY &&
      r.head_branch === run.head_branch &&
      r.event === run.event &&
      r.head_sha !== run.head_sha &&
      (!env.PR_NUMBER || r.pull_requests?.some((pr) => String(pr.number) === env.PR_NUMBER)),
  )
  for (const candidate of candidates.slice(0, 5)) {
    const { artifacts } = await get('runs/' + candidate.id + '/artifacts?name=security-baseline')
    if (artifacts.some((a) => a.name === 'security-baseline' && !a.expired)) return candidate.id
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const id = await priorRun(process.env)
    if (id) appendFileSync(process.env.GITHUB_OUTPUT, 'previous=' + id + '\n')
  } catch {
    console.log('::notice::No history available. Check actions: read on the caller.')
  }
}
