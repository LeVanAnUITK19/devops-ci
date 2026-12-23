import { test } from 'node:test'
import assert from 'node:assert/strict'
import { analyze, minimize } from '../src/ai.js'
const report = {
  pass: false,
  rows: [
    { id: 'test-api', pass: false, reason: 'assertion', log: 'PRIVATE' },
    { id: 'secrets-repo', pass: false, count: 1, findings: [{ id: 'PRIVATE' }] },
  ],
}
const config = { enabled: true, provider: 'gemini', model: 'example' }
const data = JSON.stringify({
  suggestions: [
    { check: 'test-api', cause: 'Assertion', fix: '@all <script>', verify: 'npm test' },
  ],
})
test('remove logs and secret metadata', () =>
  assert.doesNotMatch(JSON.stringify(minimize(report.rows)), /PRIVATE/))
for (const provider of ['gemini', 'openai']) {
  test(provider + ' JSON response is validated and escaped', async () => {
    let calls = 0
    const result = await analyze(report, { ...config, provider }, 'token', async (url, options) => {
      calls++
      assert.doesNotMatch(options.body, /PRIVATE/)
      assert.equal(options.redirect, 'error')
      assert.ok(
        url.startsWith(
          provider === 'gemini'
            ? 'https://generativelanguage.googleapis.com/'
            : 'https://api.openai.com/',
        ),
      )
      return {
        ok: true,
        json: async () =>
          provider === 'gemini'
            ? { candidates: [{ content: { parts: [{ text: data }] } }] }
            : { choices: [{ message: { content: data } }] },
      }
    })
    assert.equal(calls, 1)
    assert.match(result, /npm test/)
    assert.doesNotMatch(result, /@|<script>/)
  })
}
test('no AI call when disabled, passed or no key', async () => {
  let calls = 0
  const mock = async () => {
    calls++
  }
  await analyze(report, { enabled: false }, 'token', mock)
  await analyze({ pass: true }, config, 'token', mock)
  await analyze(report, config, '', mock)
  assert.equal(calls, 0)
})
test('invalid responses and quota are advisory only', async () => {
  for (const mock of [
    async () => ({ ok: false }),
    async () => {
      throw Error('timeout')
    },
    async () => ({ ok: true, json: async () => ({}) }),
  ])
    assert.match(await analyze(report, config, 'token', mock), /chưa trả về/)
  assert.equal(report.pass, false)
})
