import { readFileSync } from 'node:fs'
import { escapeMd } from './gate.js'
const prompt = readFileSync(new URL('../prompts/analysis.md', import.meta.url), 'utf8')

export function minimize(rows) {
  // Never send raw logs, diffs, filenames, incident text or secret scan results.
  return rows
    .filter((r) => !r.pass)
    .slice(0, 12)
    .map((r) => {
      const data = {
        check: r.id,
        reason: r.reason,
        status: r.status,
        count: r.count,
        coverage: r.lineCoverage,
        counts: r.counts,
      }
      if (r.id !== 'secrets-repo')
        data.issues = (r.findings || [])
          .slice(0, 5)
          .map(({ id, severity, package: pkg, current, fixed, actual, threshold }) => ({
            id,
            severity,
            pkg,
            current,
            fixed,
            actual,
            threshold,
          }))
      return data
    })
}

export async function analyze(report, config, key, request = fetch) {
  if (!config.enabled || report.pass) return ''
  if (!key) return 'AI bỏ qua vì thiếu AI_API_KEY.'
  try {
    const data = minimize(report.rows)
    const input = JSON.stringify(data)
    if (input.length > 24000) throw new Error('Over budget')
    const { provider, model } = config
    if (!/^[\w.-]{1,80}$/.test(model)) throw new Error('Invalid model')
    const gemini = provider === 'gemini'
    const url = gemini
      ? 'https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent'
      : 'https://api.openai.com/v1/chat/completions'
    const headers = gemini ? { 'x-goog-api-key': key } : { Authorization: 'Bearer ' + key }
    const payload = gemini
      ? {
          systemInstruction: { parts: [{ text: prompt }] },
          contents: [{ parts: [{ text: input }] }],
          generationConfig: { responseMimeType: 'application/json', maxOutputTokens: 2200 },
        }
      : {
          model,
          messages: [
            { role: 'system', content: prompt },
            { role: 'user', content: input },
          ],
          response_format: { type: 'json_object' },
          max_completion_tokens: 2200,
        }
    const res = await request(url, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(30000),
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
    if (!res.ok) throw new Error('Provider failed')
    const raw = await res.json()
    const answer = gemini ? raw.candidates[0].content.parts[0].text : raw.choices[0].message.content
    const { suggestions } = JSON.parse(answer)
    if (!Array.isArray(suggestions) || !suggestions.length) throw new Error('Invalid response')
    const lines = suggestions.slice(0, 6).map((s) => {
      if (
        !data.some((x) => x.check === s.check) ||
        ![s.cause, s.fix, s.verify].every((x) => typeof x === 'string' && x.trim())
      )
        throw new Error('Invalid suggestion')
      return (
        '### ' +
        escapeMd(s.check) +
        '\n- Giả thuyết — ' +
        escapeMd(s.cause) +
        '\n- Cách sửa — ' +
        escapeMd(s.fix) +
        '\n- Kiểm tra — ' +
        escapeMd(s.verify)
      )
    })
    return '## AI đề xuất · cần kiểm chứng\n\n' + lines.join('\n\n')
  } catch {
    return 'AI chưa trả về gợi ý hợp lệ. Kiểm tra model, quota và kết nối.'
  }
}
