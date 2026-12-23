import { relative as nativeRelative } from 'node:path'

import { slashed } from '../src/paths'

/** Expected paths in the tests are written with `/`. */
export const relative = (from: string, to: string): string => slashed(nativeRelative(from, to))
