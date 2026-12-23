import { parse } from 'yaml'
import { readFileSync, realpathSync, appendFileSync } from 'node:fs'
import { resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'

const fail = (msg) => {
  throw new Error(msg)
}
function object(x, keys) {
  if (!x || typeof x !== 'object' || Array.isArray(x)) fail('Expected a mapping')
  for (const k of Object.keys(x))
    if (!keys.split(' ').includes(k)) fail('Unknown configuration key: ' + k)
  return x
}
function match(x, re, key) {
  if (typeof x !== 'string' || !re.test(x)) fail('Invalid ' + key)
  return x
}
function flag(x, fallback = false) {
  if (x === undefined) return fallback
  if (typeof x !== 'boolean') fail('Expected boolean')
  return x
}
function safePath(x) {
  if (x === '.') return x
  return match(x, /^\.?[a-zA-Z0-9_][\w.-]*(\/\.?[a-zA-Z0-9_][\w.-]*)*$/, 'relative path')
}
function inside(root, path) {
  const target = realpathSync(resolve(root, safePath(path)))
  if (!target.startsWith(realpathSync(root) + sep)) fail('Path outside checkout')
  return target
}
const runtimes = {
  nodejs: { versions: ['22', '24'], file: 'package-lock.json' },
  python: { versions: ['3.11', '3.12', '3.13', '3.14'], file: 'requirements.txt' },
  java: { versions: ['17', '21', '25'], file: 'pom.xml' },
}

export function makePlan(source, root) {
  if (source.length > 64_000) fail('Config too long')
  const c = object(parse(source, { maxAliasCount: 0 }), 'services ai prComment telegram')
  if (!Array.isArray(c.services) || !c.services.length || c.services.length > 12)
    fail('Expected 1–12 services')
  const names = new Set(),
    sonarKeys = new Set()
  const services = c.services.map((s) => {
    object(s, 'name language version directory lint testScript coverage dockerfile sonar')
    const name = match(s.name, /^[a-z][a-z0-9-]{0,39}$/, 'service name')
    if (names.has(name)) fail('Duplicate service name')
    names.add(name)
    const language = s.language ?? 'nodejs'
    if (typeof language !== 'string' || !Object.hasOwn(runtimes, language))
      fail('Unsupported language')
    const { versions, file } = runtimes[language]
    const version = String(s.version ?? versions[0])
    if (!versions.includes(version)) fail('Unsupported runtime version')
    const dir = safePath(s.directory ?? '.')
    const path = (f) => (dir === '.' ? f : dir + '/' + f)
    const lock = path(file)
    const dockerfile = s.dockerfile === undefined ? '' : path(safePath(s.dockerfile))
    const coverage = s.coverage === undefined ? '' : safePath(s.coverage)
    if (coverage && !coverage.endsWith('.info')) fail('LCOV file must end with .info')
    if (language !== 'nodejs' && (s.lint !== undefined || s.testScript || coverage))
      fail('lint, testScript and LCOV require nodejs')
    const test = match(s.testScript ?? 'test', /^[a-zA-Z][\w:-]{0,50}$/, 'test script')
    if (root) {
      inside(root, lock)
      if (dockerfile) inside(root, dockerfile)
      if (language === 'nodejs') {
        const pkg = JSON.parse(readFileSync(inside(root, path('package.json'))))
        if (!pkg.scripts?.[test] || (s.lint && !pkg.scripts?.lint))
          fail('Missing npm script for ' + name)
      }
    }
    const service = {
      name,
      language,
      version,
      dir,
      lock,
      dockerfile,
      test,
      lint: flag(s.lint),
      coverage,
    }
    if (s.sonar !== undefined) {
      const sonar = object(s.sonar, 'organization projectKey')
      for (const k of ['organization', 'projectKey'])
        match(sonar[k], /^[a-zA-Z0-9_][\w.:-]{0,199}$/, 'Sonar ' + k)
      if (sonarKeys.has(sonar.projectKey)) fail('Use separate Sonar projects per service')
      sonarKeys.add(sonar.projectKey)
      service.sonar = sonar
    }
    return service
  })
  const ai = object(c.ai ?? {}, 'enabled provider model warnings')
  const provider = match(ai.provider ?? 'gemini', /^(gemini|openai)$/, 'AI provider')
  const enabled = flag(ai.enabled)
  const model = enabled ? match(ai.model, /^[\w.-]{1,80}$/, 'model') : ''
  return {
    services,
    ai: { enabled, provider, model, warnings: flag(ai.warnings, true) },
    prComment: flag(c.prComment),
    telegram: flag(c.telegram),
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = process.argv[2] || 'app'
  const config = inside(root, process.env.CONFIG_PATH ?? '.github/devops-ci.yml')
  const plan = makePlan(readFileSync(config, 'utf8'), root)
  const images = plan.services.filter((s) => s.dockerfile)
  const sonar = plan.services.filter((s) => s.sonar)
  if (process.env.REQUIRE_SONAR === 'true' && !sonar.length) fail('Sonar is required by caller')
  const outputs = { plan, services: plan.services, images, sonar }
  if (!process.env.GITHUB_OUTPUT) console.log(JSON.stringify(outputs, null, 2))
  else
    for (const [k, v] of Object.entries(outputs))
      appendFileSync(process.env.GITHUB_OUTPUT, k + '=' + JSON.stringify(v) + '\n')
}
