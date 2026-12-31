import {importProfileGroupFromText, importProfilesFromArrayBuffer} from '.'
import {importEmscriptenSymbolMap} from '../lib/emscripten'

test('importProfileGroup', async () => {
  // Importing garbage should return null
  expect(await importProfileGroupFromText('unknown', '')).toBe(null)
  expect(await importProfileGroupFromText('unknown', 'Hello world')).toBe(null)
  expect(await importProfileGroupFromText('unknown', 'Hello\n\nWorld')).toBe(null)

  // Importing from a version of stackprof which was missing raw_timestamp_deltas should return null
  const oldStackprof = `{"version":1.2,"mode":"wall","interval":1000,"samples":0,"gc_samples":0,"missed_samples":0,"frames":{}}`
  expect(await importProfileGroupFromText('unknown', oldStackprof)).toBe(null)
})

describe('perf script without call graphs', () => {
  const sample = 'worker 42 [002] 1234.555123: 1001001 cycles:u: 7ff12a3 leaf+0x8 (/tmp/app)'

  test('does not import a single inline sample as an empty profile', async () => {
    expect(await importProfileGroupFromText('perf.txt', sample)).toBeNull()
  })

  test('does not interpret subsequent samples as stack frames', async () => {
    expect(await importProfileGroupFromText('perf.txt', sample + '\n' + sample)).toBeNull()
  })

  test('suggests how to capture call graphs for text and explicit perf files', async () => {
    const hints: string[] = []
    const onHint = (hint: string) => hints.push(hint)
    const text = '# perf script\n\n     ' + sample
    expect(await importProfileGroupFromText('unknown', text, onHint)).toBeNull()
    const buffer = new TextEncoder().encode(text).buffer
    expect(await importProfilesFromArrayBuffer('sample.linux-perf.txt', buffer, onHint)).toBeNull()
    expect(hints.length).toBe(2)
    expect(hints[0]).toContain('--hide-call-graph')
    expect(hints[0]).toContain('perf record -g')
    expect(hints[1]).toBe(hints[0])
  })

  test('leaves unrelated failures and symbol map fallback alone', async () => {
    const hints: string[] = []
    const onHint = (hint: string) => hints.push(hint)
    const symbols = '103:my_function'
    expect(await importProfileGroupFromText('unknown', 'Hello world', onHint)).toBeNull()
    expect(await importProfileGroupFromText('unknown', symbols, onHint)).toBeNull()
    expect(importEmscriptenSymbolMap(symbols)).not.toBeNull()
    expect(hints).toEqual([])
  })

  test('does not issue a hint if another format succeeds', async () => {
    const hints: string[] = []
    const text = sample + '\nroot;leaf 3'
    const group = await importProfileGroupFromText('unknown', text, hint => hints.push(hint))
    expect(group?.profiles[0].getTotalWeight()).toBe(3)
    expect(hints).toEqual([])
  })

  test('imports a real stack without suggesting a different format', async () => {
    const hints: string[] = []
    const text = 'worker 42 [002] 1234.555123: 1001001 cycles:u:\n    7ff12a3 leaf+0x8 (/tmp/app)'
    const group = await importProfileGroupFromText('unknown', text, hint => hints.push(hint))
    const names: string[] = []
    group?.profiles[0].forEachFrame(frame => names.push(frame.name))
    expect(names).toEqual(['leaf'])
    expect(hints).toEqual([])
  })
})
