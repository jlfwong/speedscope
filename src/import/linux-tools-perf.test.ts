import {checkProfileSnapshot} from '../lib/test-utils'
import {StringBackedTextFileContent, withMockedFileChunkSizeForTests} from './utils'
import {importFromLinuxPerf} from './linux-tools-perf'

describe('importFromLinuxPerf', () => {
  test('simple.linux-perf.txt', async () => {
    await checkProfileSnapshot('./sample/profiles/linux-perf/simple.linux-perf.txt')
  })
  test('one-sample.linux-perf.txt', async () => {
    await checkProfileSnapshot('./sample/profiles/linux-perf/one-sample.linux-perf.txt')
  })
  test('forks.linux-perf.txt', async () => {
    await checkProfileSnapshot('./sample/profiles/linux-perf/forks.linux-perf.txt')
  })
  test('simple-with-header.linux-perf.txt', async () => {
    await checkProfileSnapshot('./sample/profiles/linux-perf/simple-with-header.linux-perf.txt')
  })
  test('simple-with-pids.linux-perf.txt', async () => {
    await checkProfileSnapshot('./sample/profiles/linux-perf/simple-with-pid.linux-perf.txt')
  })
  test('system-wide.linux-perf.txt', async () => {
    await checkProfileSnapshot('./sample/profiles/linux-perf/system-wide.linux-perf.txt')
  })
  test('system-wide.linux-perf.txt chunked', async () => {
    await withMockedFileChunkSizeForTests(100, async () => {
      await checkProfileSnapshot('./sample/profiles/linux-perf/system-wide.linux-perf.txt')
    })
  })

  test('keeps the same event when a thread moves between hybrid cores', () => {
    const contents = new StringBackedTextFileContent(
      [
        'worker 42 1.000: cpu_atom/cycles/u:\n  a first (app)\n',
        'worker 42 2.500: cpu_core/cycles/u:\n  b second (app)\n',
        'worker 42 3.000: cpu_core/cycles/k:\n  c kernel (app)\n',
        'worker 42 4.000: cpu_atom/instructions/u:\n  d other (app)\n',
      ].join('\n'),
    )
    const profile = importFromLinuxPerf(contents)!.profiles[0]
    expect(profile.getTotalWeight()).toBe(1.5)
    const names: string[] = []
    profile.forEachFrame(frame => names.push(frame.name))
    expect(names).toEqual(['first', 'second'])
  })

  test('keeps raw event codes on different hybrid cores separate', () => {
    const contents = new StringBackedTextFileContent(
      [
        'worker 42 1.000: cpu_core/r123/u:\n  a first (app)\n',
        'worker 42 1.500: cpu_core/r123/u:\n  a first (app)\n',
        'worker 42 2.000: cpu_atom/r123/u:\n  b other (app)\n',
      ].join('\n'),
    )
    expect(importFromLinuxPerf(contents)!.profiles[0].getTotalWeight()).toBe(0.5)
  })
})
