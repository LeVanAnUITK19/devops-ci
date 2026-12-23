import { readFileSync, appendFileSync } from 'node:fs'
import { assessment, adviceMarkdown } from './ai.js'
import { security, summary } from './security.js'
import { exportReport } from './render.js'
import { markdown } from './gate.js'

const env = process.env
const plan = JSON.parse(env.PLAN)
const report = JSON.parse(readFileSync('gate.json'))
let previous
try {
  previous = JSON.parse(readFileSync('prior/baseline.json', 'utf8'))
} catch {
  /* first run */
}
const fork = env.IS_FORK === 'true'
const assessmentResult = await assessment(
  report,
  fork ? { enabled: false } : plan.ai,
  env.AI_API_KEY,
)
const analysis = security(
  report,
  {
    repository: env.GITHUB_REPOSITORY,
    sha: env.GITHUB_SHA || 'local',
    ref: env.GITHUB_REF,
    event: env.GITHUB_EVENT_NAME,
    workflow: env.GITHUB_WORKFLOW,
    date: new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC',
    services: plan.services.map((s) => [s.name, s.dir, s.dockerfile]).sort(),
  },
  previous,
)
exportReport(analysis, report, assessmentResult, 'security')
const ai = adviceMarkdown(assessmentResult)
const overview = summary(analysis)
appendFileSync(env.GITHUB_STEP_SUMMARY, overview + '\n\n' + ai + '\n')
if (fork) process.exit(0)
const link =
  env.GITHUB_SERVER_URL + '/' + env.GITHUB_REPOSITORY + '/actions/runs/' + env.GITHUB_RUN_ID
const marker = '<!-- devops-ci:summary -->'
const body = [
  marker,
  overview,
  markdown(report).slice(0, 40000),
  ai,
  '[Workflow run](' + link + ')',
].join('\n\n')

async function send(url, method, data, headers = {}) {
  const res = await fetch(url, {
    method,
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
    redirect: 'error',
    signal: AbortSignal.timeout(12000),
  })
  if (!res.ok) throw new Error('Request failed')
  return res.json()
}
if (plan.prComment && env.GITHUB_EVENT_NAME === 'pull_request' && /^\d+$/.test(env.PR_NUMBER)) {
  try {
    const headers = { Authorization: 'Bearer ' + env.GH_TOKEN }
    const base = env.GITHUB_API_URL + '/repos/' + env.GITHUB_REPOSITORY + '/issues'
    const url = base + '/' + env.PR_NUMBER + '/comments'
    const list = await send(url + '?per_page=100', 'GET', undefined, headers)
    const old = list.find(
      (c) => c.user.login === 'github-actions[bot]' && c.body?.startsWith(marker),
    )
    await send(old ? base + '/comments/' + old.id : url, old ? 'PATCH' : 'POST', { body }, headers)
  } catch {
    console.log('::warning::Cannot post PR comment. Check pull-requests permission.')
  }
}
if (plan.telegram && !report.pass && env.GITHUB_EVENT_NAME === 'push') {
  try {
    if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID) throw new Error('No Telegram settings')
    await send('https://api.telegram.org/bot' + env.TELEGRAM_BOT_TOKEN + '/sendMessage', 'POST', {
      chat_id: env.TELEGRAM_CHAT_ID,
      text: 'CI blocked · ' + env.GITHUB_REPOSITORY + '\n' + link,
    })
  } catch {
    console.log('::warning::Cannot deliver Telegram notification.')
  }
}
