import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { coverage, failureType, fetchSonar, gitleaks, sonar, trivy } from '../src/checks.js'
import { evaluate, markdown } from '../src/gate.js'
const ok = trivy({ SchemaVersion: 2, ArtifactName: 'app', Results: [] })
const plan = {
  services: [{ name: 'api', dockerfile: 'Dockerfile', sonar: true, coverage: 'lcov.info' }],
}
const reports = {
  'fs-repo': ok,
  'secrets-repo': gitleaks([]),
  'image-api': ok,
  'test-api': coverage('LF:10\nLH:8\n'),
  'sonar-api': sonar({ projectStatus: { status: 'OK' } }),
}
const jobs = { tests: 'success', image: 'success', security: 'success', sonar: 'success' }

test('clean reports pass and markdown is readable', () => {
  const gate = evaluate(plan, reports, jobs)
  assert.ok(gate.pass)
  assert.match(markdown(gate), /80% LCOV/)
})
test('optional image and sonar jobs can be skipped', () => {
  assert.ok(
    evaluate({ services: [{ name: 'api' }] }, reports, {
      ...jobs,
      image: 'skipped',
      sonar: 'skipped',
    }).pass,
  )
})
test('each missing or failed check blocks publication', () => {
  for (const key of Object.keys(reports)) {
    for (const value of [undefined, {}, { pass: false }])
      assert.equal(evaluate(plan, { ...reports, [key]: value }, jobs).pass, false)
  }
  for (const key of Object.keys(jobs))
    assert.equal(evaluate(plan, reports, { ...jobs, [key]: 'failure' }).pass, false)
})
test('trivy handles vulnerabilities, duplicates, IaC and unknown severities', () => {
  const sample = JSON.parse(readFileSync('tests/fixtures/trivy.json'))
  const scan = trivy(sample)
  assert.equal(scan.pass, false)
  assert.equal(scan.counts.HIGH, 2)
  assert.equal(scan.counts.MEDIUM, 1)
  assert.equal(scan.findings.length, 2)
  sample.Results.shift()
  assert.ok(trivy(sample).pass)
  sample.Results[0].Misconfigurations[0].Severity = 'OTHER'
  assert.equal(trivy(sample).pass, false)
  assert.throws(() => trivy({}))
})
test('secret value and path never enter normalized data', () => {
  const scan = gitleaks([{ RuleID: 'key', Secret: 'should-not-appear', File: 'privatefile' }])
  assert.equal(scan.pass, false)
  assert.doesNotMatch(JSON.stringify(scan), /should-not-appear|privatefile/)
})
test('line coverage lower boundary and invalid LCOV', () => {
  assert.equal(coverage('LF:5\r\nLH:4\r\n').pass, true)
  assert.equal(coverage('LF:5\nLH:3').pass, false)
  assert.throws(() => coverage('garbage'))
})
test('failure classification never echoes app logs', () => {
  assert.equal(failureType('npm ERR! ERESOLVE'), 'dependency-resolution')
  assert.equal(failureType('ERR_ASSERTION in privatefile'), 'assertion')
  assert.equal(failureType('anything'), 'command-failed')
})
test('read Sonar status for exact analysis only, ignore arbitrary server URLs', async () => {
  let i = 0
  const r = await fetchSonar(
    'serverUrl=https://untrusted.invalid\nceTaskId=t-1\n',
    'mock',
    async (url, opts) => {
      assert.ok(url.startsWith('https://sonarcloud.io/api/'))
      assert.equal(opts.redirect, 'error')
      if (++i === 1)
        return { ok: true, json: async () => ({ task: { status: 'SUCCESS', analysisId: 'a1' } }) }
      assert.match(url, /analysisId=a1$/)
      return {
        ok: true,
        json: async () => ({
          projectStatus: {
            status: 'ERROR',
            conditions: [
              {
                status: 'ERROR',
                metricKey: 'new_coverage',
                actualValue: '64',
                errorThreshold: '80',
              },
            ],
          },
        }),
      }
    },
  )
  assert.equal(r.pass, false)
  assert.equal(r.findings[0].actual, '64')
  await assert.rejects(fetchSonar('', 'token'))
  await assert.rejects(fetchSonar('ceTaskId=t', 'token', async () => ({ ok: false })))
})

test('a single failed service blocks all releases', () => {
  const multi = { services: [...plan.services, { name: 'billing', dockerfile: 'Dockerfile' }] }
  const checks = { ...reports, 'test-billing': { pass: true }, 'image-billing': ok }
  assert.equal(evaluate(multi, checks, jobs).pass, true)
  checks['test-billing'].pass = false
  assert.equal(evaluate(multi, checks, jobs).pass, false)
})
test('Trivy empty filesystem scan is explicit and distinct from corrupt output', () => {
  const empty = {
    ArtifactType: 'filesystem',
    SchemaVersion: 2,
    ArtifactName: 'sample',
    ReportID: 'test',
    Trivy: { Version: '0.77.0' },
  }
  assert.equal(trivy(empty).empty, true)
  assert.throws(() => trivy({ ...empty, Results: null }))
  assert.throws(() => trivy({ ...empty, ArtifactType: 'container_image' }))
})
