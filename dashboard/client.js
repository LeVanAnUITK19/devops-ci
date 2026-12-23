'use strict'
const $ = (id) => document.getElementById(id)
const r = JSON.parse($('report').textContent)
const colors = {
  CRITICAL: '#cb284d',
  HIGH: '#ef6833',
  MEDIUM: '#e7ab18',
  LOW: '#2285ce',
  INFO: '#24a694',
  UNKNOWN: '#75829b',
}
const levels = Object.keys(colors)
const states = { new: 'Mới', ongoing: 'Còn tồn tại', baseline: 'Chưa so sánh' }
const sources = ['Trivy FS', 'Trivy Config', 'Trivy Image']
const text = (v) =>
  String(v ?? '—')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
const pill = (v, cls) => '<span class="pill ' + cls + '">' + text(v) + '</span>'
const label = (id, s) => ($(id).textContent = s)
const html = (id, s) => ($(id).innerHTML = s)
label('repo', r.meta.repository)
label('environment', r.meta.demo ? 'DỮ LIỆU MẪU' : 'Security Report')
label('commit', [r.meta.ref, r.meta.sha.slice(0, 8), r.meta.date].join('  /  '))
html(
  'gate',
  pill(r.pass ? 'PASS' : 'BLOCKED', r.pass ? 'good' : 'bad') +
    '<div>Gitleaks · ' +
    text(r.secrets) +
    ' secret</div>',
)
if (!r.complete)
  label(
    'warning',
    'Thiếu dữ liệu Trivy. Các số dưới đây chỉ phản ánh phần đã quét, không dùng để so sánh.',
  )
const n = r.findings.length
label('total', n)
label('occurrences', n + ' vấn đề từ ' + r.occurrences + ' lượt phát hiện của Trivy.')
let end = 0
const stops = levels.map((k) => {
  const start = end
  end += (100 * r.counts[k]) / (n || 1)
  return colors[k] + ' ' + start + '% ' + end + '%'
})
html(
  'donut',
  '<div class="ring" style="background:' +
    (n ? 'conic-gradient(' + stops.join(',') + ')' : '#e5ebf3') +
    '"><div class="core"><b>' +
    n +
    '</b><small>Vấn đề</small></div></div><div class="legend">' +
    levels
      .map(
        (k) =>
          '<button data-level="' +
          k +
          '"><span class="dot" style="background:' +
          colors[k] +
          '"></span>' +
          k +
          '<strong>' +
          r.counts[k] +
          '</strong></button>',
      )
      .join('') +
    '</div>',
)
html(
  'bars',
  sources
    .map((s) => {
      const data = r.bySource[s] || {}
      const total = Object.values(data).reduce((a, b) => a + b, 0)
      const scanned =
        s === 'Trivy Image'
          ? r.checks.some((c) => c.id.startsWith('image-') && !c.reason)
          : r.checks.some((c) => c.id === 'fs-repo' && !c.reason)
      return (
        '<div><div class="line">' +
        s +
        '<strong>' +
        (scanned ? total : '—') +
        '</strong></div><div class="track">' +
        levels
          .map(
            (k) =>
              '<i title="' +
              k +
              ' · ' +
              (data[k] || 0) +
              '" style="width:' +
              (100 * (data[k] || 0)) / (n || 1) +
              '%;background:' +
              colors[k] +
              '"></i>',
          )
          .join('') +
        '</div></div>'
      )
    })
    .join(''),
)
const d = r.delta
if (!d) html('trend', '<div class="empty">Cần hai lần quét đầy đủ cùng phạm vi để so sánh.</div>')
else {
  const max = Math.max(1, ...r.trend.map((p) => p.total))
  const xy = r.trend.map((p, i) => [
    18 + (300 * i) / Math.max(1, r.trend.length - 1),
    95 - (70 * p.total) / max,
  ])
  const points = xy
    .map(
      ([x, y], i) =>
        '<circle cx="' +
        x +
        '" cy="' +
        y +
        '" r="4" stroke="white" stroke-width="2" fill="#177d88"><title>' +
        text(r.trend[i].sha) +
        ' · ' +
        r.trend[i].total +
        '</title></circle><text x="' +
        x +
        '" y="' +
        (y - 9) +
        '" text-anchor="middle" font-size="11" fill="#35526d">' +
        r.trend[i].total +
        '</text>',
    )
    .join('')
  html(
    'trend',
    '<svg role="img" aria-label="Số vấn đề qua từng commit, từ cũ đến mới" viewBox="0 0 336 108"><polygon fill="#def6f4" points="18,99 ' +
      xy.join(' ') +
      ' 318,99"/><polyline fill="none" stroke="#157981" stroke-width="3" points="' +
      xy.join(' ') +
      '"/>' +
      points +
      '</svg><div class="delta"><div><b>+' +
      d.added +
      '</b>Mới</div><div><b>' +
      d.ongoing +
      '</b>Còn tồn tại</div><div><b>−' +
      d.removed +
      '</b>Không còn thấy</div></div>',
  )
}
label(
  'comparison',
  d
    ? 'So với ' + d.sha.slice(0, 8) + ' · ' + r.trend.length + ' lần quét'
    : 'Chưa có mốc so sánh phù hợp.',
)
label('aiNote', r.ai.message)
html(
  'advice',
  r.ai.suggestions
    .map(
      (s) =>
        '<article>' +
        pill(s.priority, ['P0', 'P1'].includes(s.priority) ? 'bad' : 'tag') +
        ' <b>' +
        text(s.issue || s.check) +
        '</b><p>' +
        text(s.cause) +
        '</p><p><b>Cách sửa</b> · ' +
        text(s.fix) +
        '</p><p><b>Kiểm tra</b> · ' +
        text(s.verify) +
        '</p></article>',
    )
    .join(''),
)
const options = (id, all, entries) =>
  html(
    id,
    '<option value="">' +
      all +
      '</option>' +
      entries.map(([k, v]) => '<option value="' + k + '">' + v + '</option>').join(''),
  )
options(
  'level',
  'Mọi mức độ',
  levels.map((x) => [x, x]),
)
options('state', 'Mọi trạng thái', Object.entries(states))
options(
  'source',
  'Mọi nguồn',
  sources.map((x) => [x, x]),
)
let page = 0
function show(printing = false) {
  const q = $('query').value.trim().toLowerCase()
  const items = r.findings.filter(
    (f) =>
      (!$('level').value || f.severity === $('level').value) &&
      (!$('state').value || f.state === $('state').value) &&
      (!$('source').value || f.sources.includes($('source').value)) &&
      [f.id, f.package, ...f.targets, ...f.checks].join(' ').toLowerCase().includes(q),
  )
  const start = printing ? 0 : page * 20
  const visible = printing ? items : items.slice(start, start + 20)
  html(
    'rows',
    visible
      .map(
        (f) =>
          '<tr><td><i class="dot" style="background:' +
          colors[f.severity] +
          '"></i> ' +
          text(f.severity) +
          '<small>' +
          text(f.priority) +
          '</small></td><td><code>' +
          text(f.id) +
          '</code></td><td><b>' +
          text(f.package || 'Cấu hình') +
          '</b><small>' +
          text(f.targets.join(', ')) +
          '</small></td><td>' +
          text(f.current || '—') +
          '</td><td>' +
          text(f.fixed || '—') +
          '</td><td>' +
          text(f.sources.join(', ')) +
          '<small>' +
          text(f.checks.join(', ')) +
          '</small></td><td>' +
          text(states[f.state]) +
          '</td></tr>',
      )
      .join('') || '<tr><td colspan="7">Không có vấn đề phù hợp.</td></tr>',
  )
  $('prev').disabled = page === 0
  $('next').disabled = start + visible.length >= items.length
  label(
    'shown',
    items.length ? start + 1 + '–' + (start + visible.length) + ' / ' + items.length : '0 / ' + n,
  )
}
const resetPage = () => {
  page = 0
  show()
}
for (const field of ['query', 'level', 'source', 'state']) $(field).oninput = resetPage
$('reset').onclick = () => {
  for (const f of ['query', 'level', 'source', 'state']) $(f).value = ''
  resetPage()
}
$('prev').onclick = () => {
  page--
  show()
}
$('next').onclick = () => {
  page++
  show()
}
document.querySelectorAll('[data-level]').forEach(
  (btn) =>
    (btn.onclick = () => {
      $('level').value = btn.dataset.level
      resetPage()
      $('table').scrollIntoView()
    }),
)
window.onbeforeprint = () => show(true)
window.onafterprint = () => show()
show()
const metrics = {
  bugs: 'Bugs',
  vulnerabilities: 'Lỗ hổng',
  code_smells: 'Code smells',
  security_hotspots: 'Hotspots',
  coverage: 'Coverage',
  duplicated_lines_density: 'Trùng lặp',
  sqale_rating: 'Bảo trì',
  reliability_rating: 'Tin cậy',
  security_rating: 'Bảo mật',
}
const value = (k, v) =>
  v == null
    ? '—'
    : k.endsWith('_rating')
      ? ('ABCDE'[v - 1] ?? '—')
      : text(v) + (['coverage', 'duplicated_lines_density'].includes(k) ? '%' : '')
html(
  'sonar',
  '<h2>SonarCloud</h2>' +
    (r.sonar.length
      ? '<div class="scroll"><table><thead><tr><th>Service</th><th>Gate</th>' +
        Object.values(metrics)
          .map((x) => '<th>' + x + '</th>')
          .join('') +
        '</tr></thead><tbody>' +
        r.sonar
          .map(
            (s) =>
              '<tr><td>' +
              text(s.id) +
              '</td><td>' +
              text(s.status) +
              '</td>' +
              Object.keys(metrics)
                .map((k) => '<td>' + value(k, s.metrics[k]) + '</td>')
                .join('') +
              '</tr>',
          )
          .join('') +
        '</tbody></table></div><small>Gate theo analysis ID. Chỉ số gần nhất của nhánh hoặc PR. Dấu — là chưa có dữ liệu.</small>'
      : '<small>Chưa cấu hình trong lần chạy này.</small>'),
)
html(
  'checks',
  r.checks
    .map((c) =>
      pill(
        c.id +
          ' · ' +
          (c.pass ? 'PASS' : 'FAIL') +
          (c.reason ? ' / ' + c.reason : '') +
          (c.lineCoverage != null ? ' / ' + c.lineCoverage + '%' : ''),
        c.pass ? 'good' : 'bad',
      ),
    )
    .join(''),
)

if (Object.keys(r.comparison).length) {
  $('comparisonTable').hidden = false
  html(
    'comparisonTable',
    '<h2>Thay đổi so với ' +
      text(d.sha.slice(0, 8)) +
      '</h2><div class="scroll"><table><thead><tr><th>Chỉ số</th><th>Trước</th><th>Hiện tại</th><th>Chênh lệch</th></tr></thead><tbody>' +
      Object.entries(r.comparison)
        .map(
          ([k, m]) =>
            '<tr><td>' +
            text(k) +
            '</td><td>' +
            text(m.prior) +
            '</td><td>' +
            text(m.value) +
            '</td><td>' +
            pill(
              (m.change > 0 ? '+' : '') + m.change,
              !m.change ? '' : m.change < 0 !== k.includes('LCOV') ? 'good' : 'bad',
            ) +
            '</td></tr>',
        )
        .join('') +
      '</tbody></table></div>',
  )
}
