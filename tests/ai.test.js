import { test } from 'node:test'
import assert from 'node:assert/strict'
import { analyze, assessment, minimize } from '../src/ai.js'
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
    assert.match(
      (await assessment(report, config, 'token', mock, async () => {})).message,
      /chưa trả về/,
    )
  assert.equal(report.pass, false)
})

const reply = (text = data) => ({
  ok: true,
  json: async () => ({ candidates: [{ content: { parts: [{ text }] } }] }),
})
async function simulate(sequence, provider = 'gemini') {
  const delays = []
  const calls = []
  const result = await assessment(
    report,
    { ...config, provider },
    'private-key',
    async (_, opts) => {
      calls.push(opts)
      const next = sequence.shift()
      if (next instanceof Error) throw next
      return next
    },
    async (ms) => delays.push(ms),
  )
  assert.doesNotMatch(JSON.stringify(result), /private-key|PRIVATE/)
  assert.equal(result.attempts, calls.length)
  assert.equal(report.pass, false)
  return { result, delays, calls }
}

test('Gemini retries invalid JSON and unverified suggestions before accepting valid advice', async () => {
  const { result, delays, calls } = await simulate([
    reply('not JSON'),
    reply(data.replace('test-api', 'nonexistent')),
    reply(),
  ])
  assert.deepEqual(delays, [2000, 4000])
  assert.equal(new Set(calls.map((c) => c.signal)).size, 3)
  assert.equal(result.suggestions[0].check, 'test-api')
})

test('Gemini honors Retry-After and recovers from temporary errors', async () => {
  for (const failure of [
    new TypeError('PRIVATE'),
    { ok: false, status: 503 },
    { ok: false, status: 408 },
  ]) {
    const { result, delays } = await simulate([
      { ok: false, status: 429, headers: { get: () => '6' } },
      failure,
      reply(),
    ])
    assert.deepEqual(delays, [6000, 4000])
    assert.equal(result.suggestions.length, 1)
  }
})

test('Gemini caps attempts and returns sanitized advisory status', async () => {
  const { result, delays } = await simulate(Array(3).fill({ ok: false, status: 503 }))
  assert.equal(result.attempts, 3)
  assert.deepEqual(delays, [2000, 4000])
  assert.deepEqual(result.suggestions, [])
  assert.match(result.message, /HTTP 503/)
})

test('no retry for non-transient errors, long waits, safety blocks or OpenAI', async () => {
  for (const item of [
    { ok: false, status: 400 },
    { ok: false, status: 401 },
    { ok: false, status: 403 },
    { ok: false, status: 429, headers: { get: () => '120' } },
    { ok: true, json: async () => ({ candidates: [{ finishReason: 'SAFETY' }] }) },
    { ok: true, json: async () => ({ promptFeedback: { blockReason: 'SAFETY' } }) },
  ]) {
    const { result, delays } = await simulate([item])
    assert.deepEqual(delays, [])
    assert.equal(result.attempts, 1)
    assert.deepEqual(result.suggestions, [])
  }
  assert.deepEqual((await simulate([{ ok: false, status: 503 }], 'openai')).delays, [])
})
