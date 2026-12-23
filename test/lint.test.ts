import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { cp, mkdir, rm } from 'node:fs/promises'
import { join, relative } from 'node:path'

import { ConfigError, lint, type LintResult } from '../src/index'
import { TYPED_RULES } from '../src/typed-rules'

const fixture = join(import.meta.dir, 'fixtures', 'lint')
const root = join(import.meta.dir, '..', '.tmp', `lint-${crypto.randomUUID()}`)
const source = (file: string): Promise<string> => Bun.file(join(fixture, file)).text()

/** 1-based position of a text that occurs once, in UTF-16 units as editors count. */
async function positionOf(file: string, text: string): Promise<string> {
  const content = await source(file)
  expect(content.split(text)).toHaveLength(2)
  const before = content.slice(0, content.indexOf(text)).split('\n')
  return `${file}:${before.length}:${before.at(-1)!.length + 1}`
}

const keys = ({ problems }: LintResult, cwd: string): string[] =>
  problems.map(({ file, line, column, rule, severity }) => `${relative(cwd, file)}:${line}:${column} ${severity} ${rule}`)

afterAll(() => rm(root, { recursive: true, force: true }))

describe('lint', () => {
  let result: LintResult
  beforeAll(async () => {
    result = await lint({ project: join(fixture, 'tsconfig.json') })
  })

  test('`bun lint` itself misses them, which is why the command exists', async () => {
    const plain = Bun.spawnSync([process.execPath, 'lint', '--no-script', '--type-aware', '-f', 'unix'], { cwd: fixture }).stdout.toString()
    expect(plain).toContain('Findings.vue')
    expect(plain).toContain('no-console')
    expect(plain).not.toMatch(/\.vue:.*(?:no-floating-promises|no-unsafe-type-assertion)/)
  })

  test('problems of <script> blocks are at their place, also after non-ASCII text', async () => {
    expect(keys(result, fixture)).toEqual([
      `${await positionOf('src/Findings.vue', "save('обычный блок')")} error typescript/no-floating-promises`,
      `${await positionOf('src/Findings.vue', 'save(label)')} error typescript/no-floating-promises`,
      `${await positionOf('src/Findings.vue', "JSON.parse('{}')")} warning typescript/no-unsafe-type-assertion`,
    ])
  })

  test('the project ignores stay ignored', () => {
    expect(result.linted).toBe(2)
    expect(result.unparseable).toEqual([])
  })
})

describe('a project it cannot lint', () => {
  test('without .oxlintrc.json is an error, not a pass', async () => {
    const project = join(root, 'no-config')
    await cp(fixture, project, { recursive: true })
    await rm(join(project, '.oxlintrc.json'))
    expect(lint({ project: join(project, 'tsconfig.json') })).rejects.toThrow(ConfigError)
  })

  test('with a config `bun lint` rejects is an error, not a pass', async () => {
    const project = join(root, 'bad-config')
    await cp(fixture, project, { recursive: true })
    await Bun.write(join(project, 'preset.json'), '{ "rules": ')
    expect(lint({ project: join(project, 'tsconfig.json') })).rejects.toThrow('bun lint printed no report')
  })

  test('an SFC that does not parse is named', async () => {
    const project = join(root, 'broken')
    await cp(fixture, project, { recursive: true })
    await mkdir(join(project, 'src'), { recursive: true })
    await Bun.write(join(project, 'src/Broken.vue'), '<script setup lang="ts">\nconst a = 1 +\n</script>\n')
    const result = await lint({ project: join(project, 'tsconfig.json') })
    expect(result.unparseable.map((file) => relative(project, file))).toEqual(['src/Broken.vue'])
    expect(result.problems).toHaveLength(3)
  })
})

test('the list of rules that need types is the one of this Bun', async () => {
  const run = async (...args: string[]): Promise<string> => new Response(Bun.spawn([process.execPath, 'lint', ...args], { stdout: 'pipe' }).stdout).text()
  const rules = (await run('--rules')).split('\n').filter((rule) => rule.startsWith('typescript/'))
  expect(rules.length).toBeGreaterThan(50)
  const typed = await Promise.all(rules.map(async (rule) => ((await run(`--explain=${rule}`)).includes('needs types') ? [rule] : [])))
  expect([...TYPED_RULES].toSorted()).toEqual(typed.flat().toSorted())
}, 60_000)
