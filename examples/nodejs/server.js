import { createServer } from 'node:http'
import { pathToFileURL } from 'node:url'
import { total } from './total.js'

export const server = createServer((req, res) => {
  if (req.url === '/health') return res.end('OK')
  res.setHeader('content-type', 'application/json')
  res.end(JSON.stringify({ total: total([3, 4]) }))
})
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) server.listen(3000)
