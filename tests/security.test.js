import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { trivy, fetchSonar, gitleaks } from '../src/checks.js'
import { security, summary } from '../src/security.js'
import { priorRun } from '../src/history.js'
import { assessment } from '../src/ai.js'
import { dashboard } from '../src/render.js'
import { parse } from 'yaml'

const meta = { repository: 'demo/ci', ref: 'main', sha: 'aaaaaaaa' }
const scan = (ids, severity = 'MEDIUM') =>
  trivy({
    SchemaVersion: 2,
    ArtifactName: 'app',
    Results: [
      {
        Type: 'npm',
        Target: 'package-lock.json',
        Vulnerabilities: ids.map((id) => ({
          VulnerabilityID: id,
          Severity: severity,
          PkgName: 'sample',
          InstalledVersion: '1',
          FixedVersion: '2',
        })),
      },
    ],
  })
const gate = (fs, image = scan([])) => ({
  pass: fs.pass && image.pass,
  rows: [
    { id: 'fs-repo', ...fs },
    { id: 'image-api', ...image },
    { id: 'secrets-repo', ...gitleaks([]) },
  ],
})
const mock = (suggestions) => async () => ({
  ok: true,
  json: async () => ({ choices: [{ message: { content: JSON.stringify({ suggestions }) } }] }),
})
const ai = { enabled: true, provider: 'openai', model: 'mock' }

test('deduplicate within and across scanners without changing raw gate counts', () => {
  const g = gate(scan(['a', 'a', 'b']), scan(['a'], 'CRITICAL'))
  const r = security(g, meta)
  assert.equal(r.occurrences, 4)
  assert.equal(r.findings.length, 2)
  assert.equal(r.counts.CRITICAL, 1)
  assert.equal(r.bySource['Trivy Image'].CRITICAL, 1)
  assert.equal(r.findings[0].priority, 'P0')
  assert.equal(g.rows[0].counts.MEDIUM, 3)
  assert.equal(r.pass, false)
  assert.match(summary(r), /Tổng đã gộp/)
})
test('never truncate totals to a 40 finding preview', () => {
  const r = security(gate(scan(Array.from({ length: 160 }, (_, i) => 'finding-' + i))), meta)
  assert.equal(r.counts.MEDIUM, 160)
  assert.equal(r.snapshot.keys.length, 160)
})
test('same scope tracks new, still present and no longer seen, capped at 12 runs', () => {
  let r = security(gate(scan(['a', 'b', 'c'])), meta)
  assert.equal(r.delta, null)
  const changed = security(gate(scan(['b', 'd'])), { ...meta, sha: 'bbbbbbbb' }, r.snapshot)
  assert.deepEqual(changed.delta, { sha: meta.sha, added: 1, removed: 2, ongoing: 1 })
  assert.equal(changed.comparison.MEDIUM.change, -1)
  assert.equal(changed.findings.find((f) => f.id === 'd').state, 'new')
  for (let i = 0; i < 20; i++)
    r = security(gate(scan(['a'])), { ...meta, sha: 'aaaaaa' + i }, r.snapshot)
  assert.equal(r.trend.length, 12)
})
test('different scope, missing check and empty scanner do not mark issues as fixed', () => {
  const initial = security(gate(scan(['issue'])), meta).snapshot
  assert.equal(security(gate(scan([])), { ...meta, ref: 'other' }, initial).delta, null)
  for (const fs of [
    { reason: 'missing-report', pass: false },
    { ...scan([]), empty: true },
  ]) {
    const incomplete = security(gate(fs), meta, initial)
    assert.equal(incomplete.delta, null)
    assert.equal(incomplete.snapshot, null)
  }
})
test('AI handles warnings, sorts priority and cannot demote a critical item', async () => {
  const g = gate(scan(['x'], 'CRITICAL'), scan(['y']))
  const issue = { cause: 'cause', fix: 'fix', verify: 'test' }
  const items = [
    { ...issue, check: 'image-api', issue: 'y', priority: 'P2' },
    { ...issue, check: 'fs-repo', issue: 'x', priority: 'P3' },
  ]
  const a = await assessment(g, ai, 'mock', mock(items))
  assert.deepEqual(
    a.suggestions.map((x) => x.priority),
    ['P0', 'P2'],
  )
  const warn = gate(scan(['z']))
  assert.ok(warn.pass)
  const suggestion = { ...issue, issue: 'z', check: 'fs-repo', priority: 'P2' }
  assert.equal((await assessment(warn, ai, 'mock', mock([suggestion]))).suggestions.length, 1)
  assert.equal(
    (await assessment(warn, { ...ai, warnings: false }, 'mock', mock([suggestion]))).suggestions
      .length,
    0,
  )
  assert.equal(
    (await assessment(warn, ai, 'mock', mock([{ ...suggestion, issue: 'not-a-real-id' }])))
      .suggestions.length,
    0,
  )
  assert.ok(warn.pass)
})
test('Sonar measures are scoped to PR and failures do not override the exact gate', async () => {
  for (const unavailable of [false, true]) {
    let url
    const result = await fetchSonar(
      'ceTaskId=real',
      'mock',
      async (path) => {
        if (path.includes('ce/task'))
          return { ok: true, json: async () => ({ task: { status: 'SUCCESS', analysisId: 'OK' } }) }
        if (path.includes('qualitygates'))
          return { ok: true, json: async () => ({ projectStatus: { status: 'OK' } }) }
        url = new URL(path)
        return {
          ok: !unavailable,
          json: async () => ({
            component: {
              measures: [
                { metric: 'coverage', value: '83.3' },
                { metric: 'other', value: '1' },
              ],
            },
          }),
        }
      },
      { project: 'demo', pr: 43, branch: 'feature' },
    )
    assert.equal(url.searchParams.get('pullRequest'), '43')
    assert.equal(url.searchParams.has('branch'), false)
    assert.ok(result.pass)
    assert.deepEqual(result.metrics, unavailable ? {} : { coverage: 83.3 })
  }
})
test('baseline lookup excludes current run, forks, other PRs and expired artifacts', async () => {
  const env = {
    GITHUB_REPOSITORY: 'demo/ci',
    GITHUB_API_URL: 'https://api.github.com',
    GITHUB_RUN_ID: 9,
    PR_NUMBER: '3',
  }
  const run = {
    event: 'pull_request',
    head_branch: 'update',
    workflow_id: 72,
    run_number: 9,
    head_sha: 'abcdef',
    head_repository: { full_name: env.GITHUB_REPOSITORY },
    pull_requests: [{ number: 3 }],
  }
  const prev = { ...run, head_sha: 'fffeee', run_number: 8 }
  const seen = []
  const id = await priorRun(env, async (url) => {
    seen.push(url)
    let data = run
    if (url.includes('workflows/'))
      data = {
        workflow_runs: [
          { ...run, id: 9 },
          { ...prev, id: 8, head_repository: { full_name: 'fork/ci' } },
          { ...prev, id: 7, pull_requests: [] },
          { ...prev, id: 6 },
          { ...prev, id: 5 },
        ],
      }
    if (url.includes('artifacts?'))
      data = { artifacts: [{ name: 'security-baseline', expired: url.includes('runs/6') }] }
    return { ok: true, json: async () => data }
  })
  assert.equal(id, 5)
  assert.equal(seen.length, 4)
})
test('dashboard embeds inert data and refuses network resources', () => {
  const value = '</script><img src=x onerror=alert(1)>'
  const page = dashboard({ meta: { repository: value } })
  assert.ok(!page.includes(value))
  assert.match(page, /default-src 'none'/)
  const data = page.match(/id="report" type="application\/json">([^<]+)<\/script>/)[1]
  assert.equal(JSON.parse(data).meta.repository, value)
})
test('reports run independently of AI and publish on a failed gate', () => {
  const { jobs } = parse(readFileSync('.github/workflows/ci.yml', 'utf8'))
  assert.match(jobs.advice.if, /!cancelled/)
  assert.doesNotMatch(jobs.advice.if, /ai.enabled|gate.result == 'success'/)
  assert.ok(jobs.advice.steps.some((s) => s.with?.name === 'security-report'))
  assert.ok(jobs.publish.needs.includes('gate'))
})
