import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

export const policy = JSON.parse(
  readFileSync(new URL('../config/quality-gate.json', import.meta.url)),
)
const required = (ok, msg = 'Invalid report') => {
  if (!ok) throw new Error(msg)
}
const list = (value) => {
  required(Array.isArray(value))
  return value
}
const token = (x) => (typeof x === 'string' && /^[a-zA-Z0-9@._:+/-]{1,110}$/.test(x) ? x : '-')
export const severities = ['CRITICAL', 'HIGH', 'UNKNOWN', 'MEDIUM', 'LOW', 'INFO']

export function trivy(raw) {
  required(raw.SchemaVersion === 2 && raw.ArtifactName)
  const findings = []
  // Trivy omits Results for an empty filesystem scan. Malformed input must still fail.
  const empty =
    raw.Results === undefined &&
    raw.ArtifactType === 'filesystem' &&
    raw.ReportID &&
    raw.Trivy?.Version
  for (const r of list(empty ? [] : raw.Results)) {
    for (const v of list(r.Vulnerabilities ?? [])) {
      required(v.VulnerabilityID)
      findings.push({
        id: token(v.VulnerabilityID),
        severity: v.Severity,
        package: token(v.PkgName),
        ecosystem: token(r.Type),
        target: token(r.Target),
        kind: 'package',
        current: token(v.InstalledVersion),
        fixed:
          typeof v.FixedVersion === 'string' && /^[\w.:+~,\- ]{1,180}$/.test(v.FixedVersion)
            ? v.FixedVersion
            : '-',
      })
    }
    for (const m of list(r.Misconfigurations ?? [])) {
      if (m.Status === 'PASS') continue
      required(m.ID)
      findings.push({
        id: token(m.ID),
        kind: 'config',
        severity: m.Severity,
        target: token(r.Target),
      })
    }
  }
  const counts = Object.fromEntries(severities.map((k) => [k, 0]))
  for (const f of findings) {
    if (!severities.includes(f.severity)) f.severity = 'UNKNOWN'
    counts[f.severity]++
  }
  const unique = [...new Map(findings.map((f) => [JSON.stringify(f), f])).values()]
  unique.sort((a, b) => severities.indexOf(a.severity) - severities.indexOf(b.severity))
  return {
    empty: !!empty,
    pass: policy.blockingSeverities.every((k) => counts[k] === 0),
    counts,
    findings: unique,
  }
}

export function gitleaks(raw) {
  const leaks = list(raw)
  // Never persist secret values, commit messages, author metadata or snippets.
  return {
    pass: leaks.length <= policy.maxSecrets,
    count: leaks.length,
    findings: leaks
      .slice(0, policy.maxFindingsPerCheck)
      .map((l) => ({ id: token(l.RuleID), severity: 'HIGH' })),
  }
}

export function coverage(lcov) {
  const sum = (key) =>
    [...lcov.matchAll(new RegExp('^' + key + ':(\\d+)\\r?$', 'gm'))].reduce(
      (s, m) => s + Number(m[1]),
      0,
    )
  const total = sum('LF'),
    hit = sum('LH')
  required(total > 0 && hit <= total, 'Invalid LCOV')
  return {
    lineCoverage: Math.floor((hit * 10000) / total) / 100,
    pass: hit * 100 >= policy.minLineCoverage * total,
  }
}

export function sonar(raw) {
  const gate = raw.projectStatus
  required(['OK', 'ERROR', 'WARN', 'NONE'].includes(gate?.status))
  return {
    pass: gate.status === 'OK',
    status: gate.status,
    findings: list(gate.conditions ?? [])
      .filter((c) => c.status !== 'OK')
      .slice(0, 20)
      .map((c) => ({
        id: token(c.metricKey),
        actual: token(c.actualValue),
        threshold: token(c.errorThreshold),
      })),
  }
}

export async function fetchSonar(task, auth, request = fetch, context = {}) {
  const id = /^ceTaskId=([\w-]+)\r?$/m.exec(task)?.[1]
  required(id && auth, 'Missing Sonar task or token')
  // Never take the destination URL from scanner output.
  async function get(path) {
    const res = await request('https://sonarcloud.io/api/' + path, {
      headers: { Authorization: 'Bearer ' + auth },
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
    })
    required(res.ok, 'Sonar API unavailable')
    return res.json()
  }
  const { task: result } = await get('ce/task?id=' + id)
  required(
    result?.status === 'SUCCESS' && /^[\w-]+$/.test(result.analysisId),
    'Sonar task incomplete',
  )
  const gate = sonar(await get('qualitygates/project_status?analysisId=' + result.analysisId))
  // Measures reflect the latest branch/PR snapshot. Only the exact analysis determines pass/fail.
  if (context.project) {
    const keys = [
      'bugs',
      'vulnerabilities',
      'code_smells',
      'security_hotspots',
      'coverage',
      'duplicated_lines_density',
      'sqale_rating',
      'reliability_rating',
      'security_rating',
    ]
    const query = new URLSearchParams({ component: context.project, metricKeys: keys.join(',') })
    if (context.pr) query.set('pullRequest', context.pr)
    else if (context.branch) query.set('branch', context.branch)
    try {
      const { component } = await get('measures/component?' + query)
      gate.metrics = Object.fromEntries(
        list(component.measures)
          .filter(
            (m) =>
              keys.includes(m.metric) &&
              m.value != null &&
              m.value !== '' &&
              Number.isFinite(Number(m.value)),
          )
          .map((m) => [m.metric, Number(m.value)]),
      )
    } catch {
      gate.metrics = {}
      console.log('::warning::Sonar measures unavailable. Exact analysis gate retained.')
    }
  }
  return gate
}

export function failureType(text) {
  for (const [expr, label] of [
    [/ERESOLVE|EUSAGE|lock file.*sync/i, 'dependency-resolution'],
    [/ECONNRESET|ETIMEDOUT|EAI_AGAIN/i, 'network'],
    [/out of memory|heap limit/i, 'memory'],
    [/MODULE_NOT_FOUND|ModuleNotFoundError|Cannot find module/i, 'module-not-found'],
    [/AssertionError|ERR_ASSERTION|assertion failed/i, 'assertion'],
    [/SyntaxError|compilation failure/i, 'syntax-or-compilation'],
  ])
    if (expr.test(text)) return label
  return 'command-failed'
}

async function run([kind, name, file, outcome, extra]) {
  const read = (path) => readFileSync(path, 'utf8')
  let result
  try {
    if (kind === 'sonar') {
      result = await fetchSonar(read(file), process.env.SONAR_TOKEN, fetch, {
        project: process.env.SONAR_PROJECT,
        pr: process.env.PR_NUMBER,
        branch: process.env.GITHUB_REF_NAME,
      })
      if (outcome !== 'success' && result.pass) result.reason = 'scanner-failed'
    } else if (outcome !== 'success') {
      let reason = 'tool-failed'
      if (['test', 'image'].includes(kind)) {
        try {
          reason = failureType(read(extra))
        } catch {
          /* setup failed */
        }
      }
      result = { pass: false, reason }
    } else if (kind === 'test') result = file ? coverage(read(file)) : { pass: true }
    else if (kind === 'secrets') result = gitleaks(JSON.parse(read(file)))
    else if (kind === 'fs' || kind === 'image') result = trivy(JSON.parse(read(file)))
    else throw new Error('Unknown check')
  } catch {
    result = { pass: false, reason: 'missing-or-invalid-report' }
  }
  if (outcome !== 'success') result.pass = false
  mkdirSync('checks', { recursive: true })
  writeFileSync('checks/' + kind + '-' + name + '.json', JSON.stringify(result))
  console.log(kind, name, result.pass ? 'OK' : 'BLOCKED', result.reason || '')
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  await run(process.argv.slice(2))
