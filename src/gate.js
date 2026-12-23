import { readFileSync, writeFileSync, appendFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { policy } from './checks.js'

export function evaluate(plan, reports, jobs) {
  const checks = ['secrets-repo', 'fs-repo']
  for (const s of plan.services) {
    checks.push('test-' + s.name)
    if (s.dockerfile) checks.push('image-' + s.name)
    if (s.sonar) checks.push('sonar-' + s.name)
  }
  const rows = checks.map((id) => {
    const r = reports[id]
    if (!r || typeof r.pass !== 'boolean') return { id, pass: false, reason: 'missing-report' }
    let ok = r.pass
    if (id.startsWith('sonar-')) ok &&= r.status === 'OK'
    if (id.startsWith('secrets-')) ok &&= Number.isInteger(r.count) && r.count <= policy.maxSecrets
    if (id.startsWith('image-') || id.startsWith('fs-'))
      ok &&= policy.blockingSeverities.every((k) => r.counts?.[k] === 0)
    if (id.startsWith('test-') && plan.services.find((s) => 'test-' + s.name === id)?.coverage)
      ok &&= Number.isFinite(r.lineCoverage) && r.lineCoverage >= policy.minLineCoverage
    return { ...r, id, pass: ok }
  })
  for (const job of ['tests', 'security', 'image', 'sonar']) {
    const active =
      job === 'image'
        ? plan.services.some((s) => s.dockerfile)
        : job === 'sonar'
          ? plan.services.some((s) => s.sonar)
          : true
    if (active && jobs[job] !== 'success')
      rows.push({ id: job, pass: false, reason: 'job-' + (jobs[job] || 'missing') })
  }
  return { pass: rows.every((r) => r.pass), rows }
}

export function escapeMd(s) {
  return String(s)
    .replace(/[^\p{L}\p{M}\p{N} .,;:%_+()/-]/gu, ' ')
    .slice(0, 400)
}
export function markdown(report) {
  const lines = [
    '## DevOps CI · ' + (report.pass ? 'PASS' : 'BLOCKED'),
    '',
    '| Check | Status | Details |',
    '|---|---|---|',
  ]
  for (const r of report.rows) {
    const detail =
      (r.empty ? 'no supported files found' : null) ??
      r.reason ??
      r.status ??
      (r.counts
        ? Object.entries(r.counts)
            .map(([k, v]) => k + ' ' + v)
            .join(', ')
        : r.count !== undefined
          ? r.count + ' secrets'
          : r.lineCoverage !== undefined
            ? r.lineCoverage + '% LCOV'
            : 'tests passed')
    lines.push(
      '| ' + escapeMd(r.id) + ' | ' + (r.pass ? 'PASS' : 'FAIL') + ' | ' + escapeMd(detail) + ' |',
    )
  }
  for (const r of report.rows.filter((r) => r.findings?.length)) {
    lines.push('', '**' + escapeMd(r.id) + '**')
    for (const f of r.findings.slice(0, 5))
      lines.push(
        '- ' +
          escapeMd(
            Object.entries(f)
              .map(([k, v]) => k + ' ' + v)
              .join(', '),
          ),
      )
  }
  return lines.join('\n') + '\n'
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const env = process.env
  const plan = JSON.parse(env.PLAN)
  const jobs = Object.fromEntries(
    Object.entries(JSON.parse(env.JOBS)).map(([job, v]) => [job, v.result]),
  )
  const data = {}
  for (const { id } of evaluate(plan, {}, {}).rows) {
    try {
      data[id] = JSON.parse(readFileSync('reports/' + id + '.json', 'utf8'))
    } catch {
      /* missing blocks */
    }
  }
  const report = evaluate(plan, data, jobs)
  writeFileSync('gate.json', JSON.stringify(report, null, 2))
  appendFileSync(env.GITHUB_STEP_SUMMARY, markdown(report))
  if (!report.pass) process.exitCode = 1
}
