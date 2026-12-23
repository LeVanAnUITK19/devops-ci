import { createHash } from 'node:crypto'
import { severities } from './checks.js'

const fingerprint = (fields) => createHash('sha256').update(JSON.stringify(fields)).digest('hex')
const tally = () => Object.fromEntries(severities.map((s) => [s, 0]))
const ranking = { CRITICAL: 'P0', HIGH: 'P1', UNKNOWN: 'P1', MEDIUM: 'P2', LOW: 'P3', INFO: 'P3' }
const label = (value) =>
  String(value ?? '')
    .replace(/[^\w./:@+~, -]/g, '')
    .slice(0, 180)
const count = (x) => Number.isSafeInteger(x) && x >= 0
const sha = (x) => typeof x === 'string' && /^[\da-f]{7,64}$/.test(x)

// One remediation per advisory, ecosystem, dependency and installed version.
// A config rule is scoped to its target. Multiple scanners can see the same dependency.
export function security(gate, meta, previous = null) {
  const trivy = gate.rows.filter((r) => r.id === 'fs-repo' || r.id.startsWith('image-'))
  const scope = fingerprint([
    meta.repository,
    meta.ref,
    meta.event,
    meta.workflow,
    trivy.map((r) => r.id).sort(),
    meta.services,
  ])
  const complete =
    trivy.length > 0 &&
    trivy.every((r) => r.counts && Array.isArray(r.findings) && !r.reason && !r.empty)
  const grouped = new Map()
  const bySource = {}
  const counts = tally()
  let occurrences = 0
  for (const r of trivy) {
    if (!r.counts) continue
    for (const s of severities) occurrences += r.counts[s] || 0
    for (const f of r.findings ?? []) {
      const source =
        f.kind === 'config' ? 'Trivy Config' : r.id === 'fs-repo' ? 'Trivy FS' : 'Trivy Image'
      const key = fingerprint(
        f.kind === 'config'
          ? ['config', f.id, f.target]
          : ['package', f.id, f.ecosystem, f.package, f.current],
      )
      if (!grouped.has(key))
        grouped.set(key, {
          key,
          id: label(f.id),
          severity: f.severity,
          package: label(f.package),
          current: label(f.current),
          fixed: label(f.fixed),
          sources: [],
          checks: [],
          targets: [],
        })
      const item = grouped.get(key)
      if (severities.indexOf(f.severity) < severities.indexOf(item.severity))
        item.severity = f.severity
      if (item.fixed === '-' && f.fixed) item.fixed = label(f.fixed)
      if (!item.sources.includes(source)) item.sources.push(source)
      if (!item.checks.includes(r.id)) item.checks.push(r.id)
      const target = label(f.target)
      if (target && target !== '-' && !item.targets.includes(target)) item.targets.push(target)
    }
  }
  const findings = [...grouped.values()].sort(
    (a, b) =>
      severities.indexOf(a.severity) - severities.indexOf(b.severity) || a.id.localeCompare(b.id),
  )
  const comparable =
    complete &&
    previous?.scope === scope &&
    sha(previous.sha) &&
    Array.isArray(previous.keys) &&
    previous.keys.every((x) => typeof x === 'string' && /^[a-f0-9]{64}$/.test(x))
  const old = new Set(comparable ? previous.keys : [])
  let added = 0
  for (const f of findings) {
    counts[f.severity]++
    f.priority = ranking[f.severity]
    for (const source of f.sources) {
      bySource[source] ??= tally()
      bySource[source][f.severity]++
    }
    f.state = !comparable ? 'baseline' : old.delete(f.key) ? 'ongoing' : 'new'
    if (f.state === 'new') added++
  }
  const comparison = {}
  const currentMetrics = { ...counts }
  for (const check of gate.rows)
    if (Number.isFinite(check.lineCoverage))
      currentMetrics[check.id + ' LCOV (%)'] = check.lineCoverage
  for (const [name, value] of Object.entries(currentMetrics)) {
    const prior = previous?.metrics?.[name]
    if (comparable && Number.isFinite(prior) && prior >= 0)
      comparison[name] = { prior, value, change: Number((value - prior).toFixed(2)) }
  }
  const delta = comparable
    ? { sha: previous.sha, added, removed: old.size, ongoing: findings.length - added }
    : null
  const trend =
    comparable && Array.isArray(previous.trend)
      ? previous.trend
          .slice(-11)
          .filter((p) => sha(p?.sha) && count(p.total))
          .map((p) => ({ sha: p.sha, total: p.total }))
      : []
  if (complete) trend.push({ sha: meta.sha, total: findings.length })
  const snapshot = complete
    ? { scope, sha: meta.sha, keys: findings.map((f) => f.key), metrics: currentMetrics, trend }
    : null
  const leaks = gate.rows.find((r) => r.id === 'secrets-repo')
  const sonar = gate.rows
    .filter((r) => r.id.startsWith('sonar-'))
    .map((r) => ({ id: r.id, status: r.status ?? 'N/A', metrics: r.metrics ?? {} }))
  const checks = gate.rows.map(({ id, pass, status, reason, lineCoverage }) => ({
    id,
    pass,
    status,
    reason,
    lineCoverage,
  }))
  return {
    meta,
    pass: gate.pass,
    checks,
    complete,
    occurrences,
    counts,
    bySource,
    findings,
    comparison,
    delta,
    trend,
    secrets: leaks?.count ?? null,
    sonar,
    snapshot,
  }
}

export function summary(report) {
  const { counts, findings, occurrences, delta, secrets, sonar } = report
  const lines = [
    '## Security Report',
    '',
    (report.complete ? '' : '**Thiếu dữ liệu quét.** ') +
      findings.length +
      ' vấn đề Trivy riêng biệt trên ' +
      occurrences +
      ' lượt phát hiện. Gitleaks ghi nhận ' +
      (secrets ?? 'N/A') +
      ' secret.',
    '',
    '| Nguồn | ' + severities.join(' | ') + ' |',
    '|---|' + '---:|'.repeat(severities.length),
  ]
  for (const [name, data] of [...Object.entries(report.bySource), ['Tổng đã gộp', counts]])
    lines.push('| ' + name + ' | ' + severities.map((k) => data[k]).join(' | ') + ' |')
  lines.push(
    '',
    delta
      ? 'So với ' +
          delta.sha.slice(0, 8) +
          ' · ' +
          delta.added +
          ' mới · ' +
          delta.ongoing +
          ' còn tồn tại · ' +
          delta.removed +
          ' không còn phát hiện.'
      : 'Chưa có mốc so sánh phù hợp.',
  )
  if (Object.keys(report.comparison).length) {
    lines.push('', '| Chỉ số | Lần trước | Lần này | Chênh lệch |', '|---|---:|---:|---:|')
    for (const [k, m] of Object.entries(report.comparison))
      lines.push(
        '| ' +
          k +
          ' | ' +
          m.prior +
          ' | ' +
          m.value +
          ' | ' +
          (m.change > 0 ? '+' : '') +
          m.change +
          ' |',
      )
  }
  for (const s of sonar)
    lines.push(
      '',
      s.id +
        ' · ' +
        s.status +
        ' · bugs ' +
        (s.metrics.bugs ?? '—') +
        ' · vulnerabilities ' +
        (s.metrics.vulnerabilities ?? '—') +
        ' · smells ' +
        (s.metrics.code_smells ?? '—') +
        ' · hotspots ' +
        (s.metrics.security_hotspots ?? '—'),
    )
  return lines.join('\n')
}
