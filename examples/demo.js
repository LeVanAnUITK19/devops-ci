import { readFileSync } from 'node:fs'
import { trivy, gitleaks, sonar } from '../src/checks.js'
import { evaluate, markdown } from '../src/gate.js'
import { analyze } from '../src/ai.js'

const gate = evaluate(
  { services: [{ name: 'api', sonar: true }] },
  {
    'fs-repo': trivy(
      JSON.parse(readFileSync(new URL('../tests/fixtures/trivy.json', import.meta.url))),
    ),
    'secrets-repo': gitleaks([]),
    'test-api': { pass: true },
    'sonar-api': sonar({ projectStatus: { status: 'OK' } }),
  },
  { security: 'success', tests: 'success', sonar: 'success' },
)

const mockAI = async () => ({
  ok: true,
  json: async () => ({
    choices: [
      {
        message: {
          content: JSON.stringify({
            suggestions: [
              {
                check: 'fs-repo',
                cause: 'Dependency mẫu có cảnh báo mức HIGH.',
                fix: 'Đánh giá phiên bản 2 theo bản quét mẫu.',
                verify: 'Chạy lại test và Trivy.',
              },
            ],
          }),
        },
      },
    ],
  }),
})
console.log('Offline demo · synthetic input and AI · expected BLOCKED\n')
console.log(markdown(gate))
console.log(
  await analyze(gate, { enabled: true, provider: 'openai', model: 'demo' }, 'demo', mockAI),
)
if (gate.pass) throw Error('Expected a blocked release')
