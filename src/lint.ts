import { join, relative } from 'node:path'

import ts from '@typescript/typescript6'

import { CheckerError } from './checkers'
import { createGenerator } from './codegen'
import { sourceLineStarts, toBlockOffset, toLineColumn } from './diagnostics'
import { ConfigError, loadProject } from './project'
import { TYPED_RULES } from './typed-rules'
import { prepareWorkspace, writeAtomic } from './workspace'

/** A problem in a `<script>` block, 1-based like `bun lint` prints it. */
export interface LintProblem {
  /** Absolute path of the .vue. */
  file: string
  line: number
  column: number
  /** `typescript/no-floating-promises` */
  rule: string
  severity: 'error' | 'warning'
  message: string
}

export interface LintResult {
  problems: LintProblem[]
  /** SFCs the rules read; the project's `ignorePatterns` are left out. */
  linted: number
  /** SFCs whose script does not parse: not linted, `check` says why. */
  unparseable: string[]
}

const CONFIG = '.oxlintrc.json'

interface Finding {
  file: string
  rule: string
  severity: 'error' | 'warning'
  message: string
  /** In UTF-8 bytes. */
  offset: number
  length: number
}

function readConfig(path: string): { ignorePatterns: string[] } {
  if (!ts.sys.fileExists(path)) throw new ConfigError(`${path} not found: lint takes its rules from there`)
  const { config, error }: { config?: unknown; error?: ts.Diagnostic } = ts.readConfigFile(path, (file) =>
    ts.sys.readFile(file),
  )
  if (error) throw new ConfigError(ts.flattenDiagnosticMessageText(error.messageText, '\n'))
  const patterns = config && typeof config === 'object' && 'ignorePatterns' in config ? config.ignorePatterns : []
  return { ignorePatterns: Array.isArray(patterns) ? patterns.map(String) : [] }
}

function isFinding(value: unknown): value is {
  code: string
  severity: string
  message: string
  filename: string
  labels: [{ span: { offset: number; length: number } }]
} {
  if (!value || typeof value !== 'object') return false
  return (
    'code' in value &&
    typeof value.code === 'string' &&
    'filename' in value &&
    'labels' in value &&
    Array.isArray(value.labels) &&
    value.labels.length > 0
  )
}

/** `bun lint -f json`; anything but a full report is an error, not a pass. */
function parseReport(output: string, cwd: string): { findings: Finding[]; linted: number } {
  const start = output.indexOf('{')
  let report: unknown
  try {
    report = JSON.parse(output.slice(start))
  } catch {
    throw new CheckerError(`bun lint printed no report:\n${output}`)
  }
  if (!report || typeof report !== 'object' || !('diagnostics' in report) || !Array.isArray(report.diagnostics)) {
    throw new CheckerError(`bun lint printed no report:\n${output}`)
  }
  const findings = report.diagnostics.filter(isFinding).map((diagnostic) => ({
    file: join(cwd, diagnostic.filename),
    rule: diagnostic.code.replace(/^(?<plugin>.+)\((?<name>.+)\)$/, '$<plugin>/$<name>'),
    severity: diagnostic.severity === 'error' ? ('error' as const) : ('warning' as const),
    message: diagnostic.message,
    offset: diagnostic.labels[0].span.offset,
    length: diagnostic.labels[0].span.length,
  }))
  return { findings, linted: 'number_of_files' in report ? Number(report.number_of_files) : 0 }
}

/**
 * Runs the rules that need types over the `<script>` blocks of the project's SFCs. `bun lint` runs only
 * the syntactic rules in a .vue and says nothing about the rest, so a forgotten `await` there is never
 * reported. The rules come from the project's own config; template expressions are not linted.
 */
export async function lint(options: { project: string }): Promise<LintResult> {
  const project = loadProject(options.project)
  const config = join(project.root, CONFIG)
  const { ignorePatterns } = readConfig(config)
  const generate = createGenerator(project)
  const workspace = await prepareWorkspace(project, generate)
  const unparseable = [...workspace.unparseable.keys()]
  if (workspace.scripts.size === 0) return { problems: [], linted: 0, unparseable }

  /* The cache mirrors the project, so the project's patterns fit it; under a config of the project itself
     its `node_modules` would hide the whole cache. */
  const { cacheDir } = workspace
  const patterns = ignorePatterns.flatMap((pattern) =>
    pattern.endsWith('.vue') ? [pattern, `${pattern}.*`] : [pattern],
  )
  await writeAtomic(join(cacheDir, CONFIG), JSON.stringify({ extends: [config], ignorePatterns: patterns }))
  const scripts = [...workspace.scripts.keys()].map((file) => relative(cacheDir, file))
  const command = [process.execPath, 'lint', '--no-script', '--type-aware', '--no-ignore', '-f', 'json', ...scripts]
  const proc = Bun.spawn(command, { cwd: cacheDir, stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' })
  const [stdout, stderr] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ])
  if (!stdout.includes('"diagnostics"')) throw new CheckerError(`bun lint printed no report:\n${stdout}${stderr}`)
  const { findings, linted } = parseReport(stdout, cacheDir)

  const generated = new Map<string, { script: ReturnType<typeof generate>; bytes: Buffer; starts: number[] }>()
  const problems: LintProblem[] = []
  for (const { file, rule, severity, message, offset, length } of findings) {
    const source = workspace.scripts.get(file)
    if (source === undefined || !TYPED_RULES.has(rule)) continue
    let sfc = generated.get(file)
    if (!sfc) {
      const text = workspace.sources.get(source)!
      const script = generate(source, text)
      sfc = { script, bytes: Buffer.from(script?.text ?? ''), starts: sourceLineStarts(text) }
      generated.set(file, sfc)
    }
    if (!sfc.script) continue
    const start = sfc.bytes.toString('utf8', 0, offset).length
    const end = start + sfc.bytes.toString('utf8', offset, offset + length).length
    const position = toBlockOffset(sfc.script, start)
    /* Codegen wraps some calls: `useTemplateRef('x')` gets a cast after it. What ends in glue code is about the glue. */
    if (position === undefined || toBlockOffset(sfc.script, Math.max(start, end - 1)) === undefined) continue
    const [line, column] = toLineColumn(sfc.starts, position)
    problems.push({ file: source, line, column, rule, severity, message })
  }
  problems.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.column - b.column)
  return { problems, linted, unparseable }
}
