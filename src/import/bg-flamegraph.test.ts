import {importProfileGroupFromText, importProfilesFromArrayBuffer} from '.'
import {checkProfileSnapshot} from '../lib/test-utils'

test('importFromBGFlameGraph', async () => {
  await checkProfileSnapshot('./sample/profiles/stackcollapse/simple.txt')
})

test('importFromBGFlameGraph with CRLF', async () => {
  await checkProfileSnapshot('./sample/profiles/stackcollapse/simple-crlf.txt')
})

test('importFromBGFlameGraph with UTF-16, Little Endian', async () => {
  await checkProfileSnapshot('./sample/profiles/stackcollapse/simple-utf16-le.txt')
})

test('importFromBGFlameGraph with UTF-16, Big Endian', async () => {
  await checkProfileSnapshot('./sample/profiles/stackcollapse/simple-utf16-be.txt')
})

test('importFromBGFlameGraph with invalid lines', async () => {
  await checkProfileSnapshot('./sample/profiles/stackcollapse/simple-with-invalids.txt')
})

test('keeps fractional samples alongside integer weights', async () => {
  const group = await importProfileGroupFromText('mixed.collapsedstack.txt', 'a;b 2\nc;d 0.5')
  expect(group?.profiles[0].getTotalWeight()).toBe(2.5)
})

test('detects exponents and trailing whitespace without trimming frame names', async () => {
  const group = await importProfileGroupFromText('unknown', ' x  2.5e-1 \t\r\ny 1E+1\nz 007  ')
  const weights: [string, number][] = []
  group?.profiles[0].forEachFrame(frame => weights.push([frame.name, frame.getTotalWeight()]))
  expect(weights).toEqual([
    [' x ', 0.25],
    ['y', 10],
    ['z', 7],
  ])
})

test('ignores negative, malformed and non-finite weights', async () => {
  const input = 'a -2\nb -0.5\nc 1.5ms\nd 1e\ne .5\nf 1.\ng 1e999\nh 0x10\ni 01.5'
  expect(await importProfileGroupFromText('unknown', input)).toBeNull()
})

test('skips a sample that would overflow the total and keeps reading', async () => {
  const group = await importProfileGroupFromText('unknown', 'a 1e308\nb 1e308\nc 1e307')
  expect(group?.profiles[0].getTotalWeight()).toBe(1e308 + 1e307)
})

test('rejects totals that overflow only after combining samples or grouping frames', async () => {
  const first = 'a 1.7976931348623157e308\n'
  for (const rest of [
    'b 6e291\nb 6e291',
    'b 6e291\nc 0\nb 6e291',
    'a;x 6e291\na;x 6e291', // Only the sum of merged sample weights overflows.
    'b;x 6e291\nb;y 6e291', // Only the sum of grouped root weights overflows.
  ]) {
    expect(await importProfileGroupFromText('unknown', first + rest)).toBeNull()
  }
})

test('keeps finite totals at the numeric limit and zero-only profiles', async () => {
  const input = 'a 1.7976931348623157e308\nb 6e291'
  const group = await importProfileGroupFromText('test.collapsedstack.txt', input)
  expect(group?.profiles[0].getTotalWeight()).toBe(Number.MAX_VALUE)
  expect(group?.profiles[0].getTotalNonIdleWeight()).toBe(Number.MAX_VALUE)
  const zero = await importProfileGroupFromText('unknown', 'a 0\nb 0.0')
  expect(zero?.profiles[0].getTotalWeight()).toBe(0)
})

test('keeps numeric path endings in auto-detected PMCStat profiles', async () => {
  const row = '100.0%  [7] worker @ /opt/My Library 1.5\n'
  const group = await importProfileGroupFromText('sample.txt', row)
  const profile = group?.profiles[0]
  expect(profile?.getTotalWeight()).toBe(7)
  expect(profile?.getAppendOrderCalltreeRoot().children[0].frame).toMatchObject({
    name: 'worker',
    file: '/opt/My Library 1.5',
  })

  const rows = row + '50.0%  [3] helper @ /opt/Other 1e2 \t\r\nnote 0.5\n'
  const buffer = new TextEncoder().encode(rows).buffer
  const multi = await importProfilesFromArrayBuffer('sample.txt', buffer)
  expect(multi?.profiles[0].getTotalWeight()).toBe(10)
})

test('keeps integer detection and explicit collapsed stack names ahead of PMCStat', async () => {
  const prefix = '100.0%  [7] worker @ /opt/My Library '
  const original = await importProfileGroupFromText('sample.txt', prefix + '2')
  expect(original?.profiles[0].getTotalWeight()).toBe(2)
  const named = await importProfileGroupFromText('sample.collapsedstack.txt', prefix + '1.5')
  expect(named?.profiles[0].getTotalWeight()).toBe(1.5)
})

test('leaves Emscripten symbol maps available for remapping', async () => {
  const symbols = '0:foo 1.5\n1:main'
  expect(await importProfileGroupFromText('app.symbols', symbols)).toBeNull()
  const buffer = new TextEncoder().encode(symbols + '\n').buffer
  expect(await importProfilesFromArrayBuffer('unknown', buffer)).toBeNull()

  const named = await importProfileGroupFromText('sample.collapsedstack.txt', symbols)
  expect(named?.profiles[0].getTotalWeight()).toBe(1.5)
  const partial = await importProfileGroupFromText('unknown', symbols + '\nunrelated')
  expect(partial?.profiles[0].getTotalWeight()).toBe(1.5)
})
