import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { total } from './total.js'
import { server } from './server.js'

test('sum of order', () => assert.equal(total([3, 4]), 7))
test('empty order', () => assert.equal(total([]), 0))
test('sample API and Docker health endpoint', async (t) => {
  server.listen(0, '127.0.0.1')
  t.after(() => server.close())
  await once(server, 'listening')
  const url = 'http://127.0.0.1:' + server.address().port
  assert.equal(await (await fetch(url + '/health')).text(), 'OK')
  assert.deepEqual(await (await fetch(url)).json(), { total: 7 })
})
