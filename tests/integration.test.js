import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, renameSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve, join } from 'node:path'
import { spawnSync } from 'node:child_process'

for (const blocked of [true, false]) {
  test('CLI artifacts through the gate and offline notification, blocked=' + blocked, () => {
    const cwd = mkdtempSync(join(tmpdir(), 'ci-test-'))
    const env = {
      ...process.env,
      GITHUB_STEP_SUMMARY: join(cwd, 'summary.md'),
      PLAN: JSON.stringify({ services: [{ name: 'sample' }], ai: { enabled: false } }),
      JOBS: JSON.stringify({ tests: { result: 'success' }, security: { result: 'success' } }),
      GITHUB_EVENT_NAME: 'workflow_dispatch',
    }
    function cli(name, args = [], status = 0) {
      const result = spawnSync(process.execPath, [resolve('src/' + name + '.js'), ...args], {
        cwd,
        env,
        encoding: 'utf8',
      })
      assert.equal(result.status, status, result.stderr || String(result.error))
    }
    writeFileSync(
      join(cwd, 'trivy.json'),
      blocked
        ? readFileSync('tests/fixtures/trivy.json')
        : JSON.stringify({ SchemaVersion: 2, ArtifactName: 'app', Results: [] }),
    )
    writeFileSync(join(cwd, 'secret.json'), '[]')
    cli('checks', ['test', 'sample', '', 'success'])
    cli('checks', ['fs', 'repo', 'trivy.json', 'success'])
    cli('checks', ['secrets', 'repo', 'secret.json', 'success'])
    renameSync(join(cwd, 'checks'), join(cwd, 'reports'))
    cli('gate', [], blocked ? 1 : 0)
    const report = JSON.parse(readFileSync(join(cwd, 'gate.json')))
    assert.equal(report.pass, !blocked)
    assert.match(readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8'), blocked ? /BLOCKED/ : /PASS/)
    cli('notify')
    const output = (file) => readFileSync(join(cwd, 'security', file), 'utf8')
    assert.equal(JSON.parse(output('security-report.json')).pass, !blocked)
    assert.match(output('security-report.md'), blocked ? /BLOCKED/ : /PASS/)
    assert.ok(output('security-report.html').includes('Báo cáo bảo mật'))
    assert.deepEqual(JSON.parse(output('ai-analysis.json')).suggestions, [])
  })
}

test('default .github path resolves from the app checkout', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'ci-app-'))
  mkdirSync(join(cwd, '.github'))
  writeFileSync(join(cwd, '.github/devops-ci.yml'), readFileSync('examples/devops-ci.yml'))
  for (const file of ['package.json', 'package-lock.json']) {
    writeFileSync(join(cwd, file), readFileSync('examples/nodejs/' + file))
  }
  const env = { ...process.env }
  delete env.CONFIG_PATH
  delete env.GITHUB_OUTPUT
  const result = spawnSync(process.execPath, [resolve('src/plan.js'), cwd], {
    env,
    encoding: 'utf8',
  })
  assert.equal(result.status, 0, result.stderr)
  assert.equal(JSON.parse(result.stdout).services[0].name, 'api')
})
