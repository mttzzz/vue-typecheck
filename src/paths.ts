import { sep } from 'node:path'

/**
 * TypeScript and Vue's language tools write paths with `/` on every system, node:path with `\` on Windows. Inside the tool a
 * path is in the form of node:path (`resolve` turns theirs into it), and leaves for them through here.
 */
export function slashed(path: string): string {
  return sep === '/' ? path : path.replaceAll(sep, '/')
}
