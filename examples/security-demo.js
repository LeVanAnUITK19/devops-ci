// Synthetic data only. Exercise the same normalization, AI validation and rendering as CI.
import { trivy, gitleaks } from '../src/checks.js'
import { assessment } from '../src/ai.js'
import { security } from '../src/security.js'
import { exportReport } from '../src/render.js'

const meta = {
  demo: true,
  repository: 'demo / storefront',
  ref: 'main',
  sha: 'afe908b',
  date: 'Dữ liệu mô phỏng',
  event: 'push',
}
function sample(count, offset = 0) {
  const packages = Array.from({ length: count }, (_, j) => {
    const i = j + offset
    return {
      VulnerabilityID: 'DEMO-' + String(i + 1).padStart(3, '0'),
      Severity: i === 0 ? 'CRITICAL' : i < 5 ? 'HIGH' : i < 13 ? 'MEDIUM' : i < 21 ? 'LOW' : 'INFO',
      PkgName:
        'demo-' +
        ['http', 'router', 'utils', 'parser', 'loader', 'cache', 'connector', 'logger'][i % 8],
      InstalledVersion: '1.' + i + '.0',
      FixedVersion: i % 7 === 6 ? '' : '1.' + i + '.3',
    }
  })
  const raw = { SchemaVersion: 2, ArtifactName: 'demo' }
  const fs = trivy({
    ...raw,
    Results: [
      { Target: 'package-lock.json', Type: 'npm', Vulnerabilities: packages.slice(0, 14) },
      {
        Target: 'Dockerfile',
        Misconfigurations: [{ ID: 'DEMO-CFG-01', Status: 'FAIL', Severity: 'MEDIUM' }],
      },
    ],
  })
  const image = trivy({
    ...raw,
    Results: [
      { Target: 'app', Type: 'npm', Vulnerabilities: [packages[0], ...packages.slice(10)] },
    ],
  })
  return {
    pass: fs.pass && image.pass,
    rows: [
      { id: 'fs-repo', ...fs },
      { id: 'image-api', ...image },
      { id: 'secrets-repo', ...gitleaks([]) },
      { id: 'test-api', pass: true, lineCoverage: 86.4 },
      {
        id: 'sonar-api',
        pass: true,
        status: 'OK',
        metrics: {
          bugs: 1,
          vulnerabilities: 0,
          code_smells: 13,
          security_hotspots: 3,
          coverage: 86.4,
          duplicated_lines_density: 1.9,
          sqale_rating: 1,
          security_rating: 1,
          reliability_rating: 2,
        },
      },
    ],
  }
}
let baseline
for (const [index, n] of [31, 28, 32, 26, 24, 27].entries()) {
  baseline = security(sample(n, 2), { ...meta, sha: 'abcd10' + index }, baseline).snapshot
}
const gate = sample(23)
const suggestions = [
  {
    check: 'fs-repo',
    issue: 'DEMO-001',
    priority: 'P0',
    cause: 'demo-http 1.0.0 xuất hiện trong cả mã nguồn và image.',
    fix: 'Nâng demo-http lên bản 1.0.3 theo Trivy, cập nhật lockfile rồi build lại image.',
    verify: 'Chạy test API và quét lại cả hai nguồn.',
  },
  {
    check: 'fs-repo',
    issue: 'DEMO-002',
    priority: 'P1',
    cause: 'Phiên bản demo-router đang dùng có cảnh báo HIGH.',
    fix: 'Kiểm tra tương thích với 1.1.3 rồi cập nhật dependency.',
    verify: 'Chạy lại test định tuyến và Trivy FS.',
  },
  {
    check: 'sonar-api',
    priority: 'P2',
    cause: 'SonarCloud ghi nhận ba điểm cần đánh giá bảo mật.',
    fix: 'Mở Security Hotspots và đánh giá từng vị trí theo ngữ cảnh.',
    verify: 'Chạy lại phân tích cho cùng nhánh.',
  },
]
const ai = await assessment(
  gate,
  { enabled: true, provider: 'openai', model: 'demo' },
  'mock',
  async () => ({
    ok: true,
    json: async () => ({ choices: [{ message: { content: JSON.stringify({ suggestions }) } }] }),
  }),
)
if (ai.suggestions.length !== 3) throw Error('Missing demo recommendations')
ai.message = 'Gợi ý mô phỏng · Không gọi API'
exportReport(security(gate, meta, baseline), gate, ai, 'reports')
console.log('Open reports/security-report.html')
