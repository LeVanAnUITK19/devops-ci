import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { summary } from './security.js'
import { markdown } from './gate.js'
import { adviceMarkdown } from './ai.js'

export function dashboard(data) {
  const read = (name) => readFileSync(new URL('../dashboard/' + name, import.meta.url), 'utf8')
  return read('index.html')
    .replace('/*STYLE*/', () => read('style.css'))
    .replace('/*SCRIPT*/', () => read('client.js'))
    .replace('<!--DATA-->', () =>
      JSON.stringify(data)
        .replaceAll('<', '\\u003c')
        .replaceAll('>', '\\u003e')
        .replaceAll('&', '\\u0026'),
    )
}

export function exportReport(report, gate, ai, folder) {
  mkdirSync(folder, { recursive: true })
  const save = (file, data) =>
    writeFileSync(
      join(folder, file),
      typeof data === 'string' ? data : JSON.stringify(data, null, 2) + '\n',
    )
  const { snapshot, ...data } = report
  save('security-report.json', data)
  save('ai-analysis.json', ai)
  save('security-report.md', [summary(data), markdown(gate), adviceMarkdown(ai)].join('\n\n'))
  save('security-report.html', dashboard({ ...data, ai }))
  if (snapshot) save('baseline.json', snapshot)
}
