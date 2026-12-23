import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { makePlan } from '../src/plan.js'
import { parse } from 'yaml'
const read = (path) => readFileSync(path, 'utf8')
const plan = (s) => makePlan(JSON.stringify({ services: [{ name: 'api', ...s }] }))

test('local smoke app, lock and docker context exist', () => {
  const p = makePlan(read('examples/smoke.yml'), '.')
  assert.equal(p.services[0].dockerfile, 'examples/nodejs/Dockerfile')
  assert.equal(p.ai.enabled, false)
})
test('default caller config works on example', () => {
  assert.equal(
    makePlan(read('examples/devops-ci.yml'), 'examples/nodejs').services[0].lock,
    'package-lock.json',
  )
})
test('monorepo creates independent build contexts', () => {
  const p = makePlan(read('examples/monorepo.yml'))
  assert.deepEqual(
    p.services.map((x) => x.lock),
    ['services/api/package-lock.json', 'worker/requirements.txt', 'orders/pom.xml'],
  )
})
for (const [key, value] of Object.entries({
  name: 'a;echo',
  directory: '../api',
  dockerfile: '/etc/passwd',
  testScript: 'test && echo',
  language: 'shell',
  version: 'latest',
  lint: 'false',
  extra: true,
  sonar: { organization: 'org' },
})) {
  test('reject dangerous or invalid ' + key, () => assert.throws(() => plan({ [key]: value })))
}
test('duplicate service names, repeated project keys, malformed YAML', () => {
  assert.throws(() => makePlan('services: [{name: api},{name: api}]'))
  assert.throws(() =>
    makePlan(
      'services: [{name: a, sonar: {organization: org, projectKey: x}}, {name: b, sonar: {organization: org, projectKey: x}}]',
    ),
  )
  assert.throws(() => makePlan('services: []\nservices: []'))
  assert.throws(() => makePlan('services: []'))
})
test('AI model required when enabled', () =>
  assert.throws(() => makePlan('services: [{name: api}]\nai: {enabled: true}')))
test('no floating external action revisions, publication waits for gate', () => {
  const { jobs } = parse(read('.github/workflows/ci.yml'))
  function audit(steps) {
    for (const step of steps.filter((s) => s.uses)) {
      if (step.uses.startsWith('./ci/actions/')) {
        const composite = parse(read(step.uses.slice(5) + '/action.yml'))
        assert.equal(composite.runs.using, 'composite')
        audit(composite.runs.steps)
      } else assert.match(step.uses, /@[a-f0-9]{40}$/)
    }
  }
  for (const job of Object.values(jobs)) audit(job.steps)
  assert.ok(jobs.publish.needs.includes('gate'))
  assert.match(jobs.publish.if, /default_branch/)
  assert.match(jobs.publish.if, /github.event_name == 'push'/)
  for (const job of [jobs.tests, jobs.image]) {
    for (const step of job.steps)
      if (JSON.stringify(step).includes('secrets.')) {
        assert.match(step.uses, /^actions\/checkout@/)
        assert.equal(step.with['persist-credentials'], false)
        assert.equal(step.with.path, 'ci')
      }
  }
})

test('the read-only caller can validate even when optional write jobs are skipped', () => {
  const caller = parse(read('examples/caller.yml'))
  const workflow = parse(read('.github/workflows/ci.yml'))
  assert.deepEqual(caller.permissions, { contents: 'read', actions: 'read' })
  assert.equal(workflow.permissions, undefined)
  for (const [id, job] of Object.entries(workflow.jobs)) {
    if (['advice', 'publish'].includes(id)) assert.equal(job.permissions, undefined)
    else assert.deepEqual(job.permissions, { contents: 'read' }, id)
  }
})
