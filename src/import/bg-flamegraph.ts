// https://github.com/brendangregg/FlameGraph#2-fold-stacks

import {isEmscriptenSymbolMapLine} from '../lib/emscripten'
import {Profile, StackListProfileBuilder} from '../lib/profile'
import {TextFileContent} from './utils'

interface BGSample {
  stack: string
  duration: number
}

export function parseBGFoldedStacks(contents: TextFileContent) {
  const samples: BGSample[] = []
  let duration = 0
  let hasLegacySample = false
  let isSymbolMap = true
  let sawBlank = false
  for (const line of contents.splitLines()) {
    // A symbol map allows just one trailing blank line. Stop checking at the first mismatch.
    if (isSymbolMap) {
      isSymbolMap = !sawBlank && (line === '' || isEmscriptenSymbolMapLine(line))
      sawBlank = line === ''
    }

    // Allow non-negative JSON numbers and keep accepting zero-padded integer counts.
    const match = /^(.*) (\d+|(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)[ \t]*$/m.exec(line)
    if (!match) continue
    if (!hasLegacySample && / \d+$/m.test(line)) hasLegacySample = true
    const weight = Number(match[2])
    if (!Number.isFinite(duration + weight)) continue
    duration += weight

    samples.push({stack: match[1], duration: weight})
  }

  if (samples.length === 0) {
    return null
  }
  return {
    hasLegacySample,
    isSymbolMap,
    build() {
      const profile = new StackListProfileBuilder(duration)
      for (const sample of samples) {
        const stack = sample.stack.split(';').map(name => ({key: name, name}))
        profile.appendSampleWithWeight(stack, sample.duration)
      }
      const result = profile.build()
      // Merging samples and grouping root frames can overflow a finite line-by-line sum.
      if (!Number.isFinite(result.getTotalWeight())) return null
      if (!Number.isFinite(result.getTotalNonIdleWeight())) return null
      return result
    },
  }
}

export function importFromBGFlameGraph(contents: TextFileContent): Profile | null {
  return parseBGFoldedStacks(contents)?.build() ?? null
}
