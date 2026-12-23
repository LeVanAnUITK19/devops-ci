import { setTimeout as sleep } from 'node:timers/promises'
import { readFileSync } from 'node:fs'
import { escapeMd } from './gate.js'
const prompt = readFileSync(new URL('../prompts/analysis.md', import.meta.url), 'utf8')

function priority(r) {
  if (r.counts?.CRITICAL || (r.id === 'secrets-repo' && r.count > 0)) return 'P0'
  if (!r.pass || r.counts?.HIGH || r.counts?.UNKNOWN) return 'P1'
  if (r.counts?.MEDIUM || r.metrics?.vulnerabilities > 0) return 'P2'
  return 'P3'
}

export function minimize(rows, warnings = true) {
  // Never send raw logs, diffs, filenames, incident text or secret scan results.
  return rows
    .filter(
      (r) =>
        !r.pass ||
        (warnings &&
          (r.findings?.length ||
            r.metrics?.vulnerabilities > 0 ||
            r.metrics?.bugs > 0 ||
            r.metrics?.security_hotspots > 0)),
    )
    .sort((a, b) => priority(a).localeCompare(priority(b)))
    .slice(0, 12)
    .map((r) => {
      const data = {
        check: r.id,
        priority: priority(r),
        metrics: r.metrics,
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

function validateAdvice(raw, data, gemini) {
  const answer = gemini ? raw.candidates[0].content.parts[0].text : raw.choices[0].message.content
  const { suggestions } = JSON.parse(answer)
  if (!Array.isArray(suggestions) || !suggestions.length) throw new Error('Invalid response')
  const items = suggestions.slice(0, 6).map((s) => {
    const row = data.find((x) => x.check === s.check)
    const rank = s.priority ?? row?.priority
    if (
      !row ||
      !['P0', 'P1', 'P2', 'P3'].includes(rank) ||
      (s.issue && !row.issues?.some((f) => f.id === s.issue)) ||
      ![s.cause, s.fix, s.verify].every((x) => typeof x === 'string' && x.trim())
    )
      throw new Error('Invalid suggestion')
    const lowerBound = s.issue
      ? ({ CRITICAL: 'P0', HIGH: 'P1', UNKNOWN: 'P1' }[
          row.issues.find((x) => x.id === s.issue)?.severity
        ] ?? 'P3')
      : row.priority
    return {
      check: s.check,
      issue: s.issue || '',
      priority: rank < lowerBound ? rank : lowerBound,
      cause: escapeMd(s.cause),
      fix: escapeMd(s.fix),
      verify: escapeMd(s.verify),
    }
  })
  return {
    message: 'Đề xuất của AI cần được kiểm chứng.',
    suggestions: items.sort((a, b) => a.priority.localeCompare(b.priority)),
  }
}

// Do not expose provider response bodies, prompts, URLs or credentials in the report.
function retryDelay(header, attempt) {
  const backoff = 2000 * 2 ** (attempt - 1)
  if (!header) return backoff
  const requested = /^\d+$/.test(header) ? Number(header) * 1000 : Date.parse(header) - Date.now()
  return Number.isNaN(requested) ? backoff : Math.max(backoff, requested)
}

async function requestAdvice(url, options, data, gemini, request, wait) {
  const limit = gemini ? 3 : 1
  for (let attempts = 1; attempts <= limit; attempts++) {
    let retryable = true
    let retryAfter
    let reason = 'network'
    try {
      const res = await request(url, { ...options, signal: AbortSignal.timeout(30000) })
      if (res.ok) {
        reason = 'invalid-response'
        const raw = await res.json()
        if (
          gemini &&
          (raw?.promptFeedback?.blockReason ||
            ['SAFETY', 'BLOCKLIST', 'PROHIBITED_CONTENT', 'RECITATION'].includes(
              raw?.candidates?.[0]?.finishReason,
            ))
        ) {
          reason = 'blocked'
          retryable = false
        } else {
          return { ...validateAdvice(raw, data, gemini), attempts }
        }
      } else {
        const status = res.status
        reason = Number.isInteger(status) ? 'HTTP ' + status : 'provider'
        retryable = status === 408 || status === 429 || (status >= 500 && status < 600)
        retryAfter = res.headers?.get('retry-after')
        await res.body?.cancel()
      }
    } catch (error) {
      if (error?.name === 'TimeoutError') reason = 'timeout'
    }

    const delay = retryDelay(retryAfter, attempts)
    // A long Retry-After is a reason to stop, never to retry ahead of the provider.
    if (!retryable || attempts === limit || delay > 15000) {
      return {
        message: 'AI chưa trả về gợi ý hợp lệ sau ' + attempts + ' lần (' + reason + ').',
        suggestions: [],
        attempts,
      }
    }
    await wait(delay)
  }
}

export async function assessment(report, config, key, request = fetch, wait = sleep) {
  const skip = (message) => ({ message, suggestions: [] })
  if (!config.enabled) return skip('AI đang tắt.')
  if (!report.rows?.length) return skip('Không có lỗi cần phân tích.')
  try {
    const data = minimize(report.rows, config.warnings !== false)
    if (!data.length) return skip('Không có lỗi hoặc cảnh báo cần phân tích.')
    if (!key) return skip('AI bỏ qua vì thiếu AI_API_KEY.')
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
    const options = {
      method: 'POST',
      redirect: 'error',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }
    return await requestAdvice(url, options, data, gemini, request, wait)
  } catch {
    return skip('AI chưa trả về gợi ý hợp lệ. Kiểm tra model, quota và kết nối.')
  }
}

export function adviceMarkdown(ai) {
  if (!ai.suggestions.length) return ai.message
  return [
    '## AI đề xuất · cần kiểm chứng',
    ...ai.suggestions.map(
      (s) =>
        '### ' +
        s.priority +
        ' · ' +
        escapeMd(s.check) +
        ' ' +
        escapeMd(s.issue) +
        '\n- Giả thuyết — ' +
        s.cause +
        '\n- Cách sửa — ' +
        s.fix +
        '\n- Kiểm tra — ' +
        s.verify,
    ),
  ].join('\n\n')
}

export async function analyze(report, config, key, request = fetch) {
  if (!config.enabled || (report.pass && !report.rows)) return ''
  return adviceMarkdown(await assessment(report, config, key, request))
}
