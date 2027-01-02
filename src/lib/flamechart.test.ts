import {Flamechart} from './flamechart'
import {Rect, Vec2} from './math'
import {StackListProfileBuilder} from './profile'

test('vertical scrolling is limited to rows hidden by the viewport or detail panel', () => {
  const builder = new StackListProfileBuilder()
  builder.appendSampleWithWeight(
    ['a', 'b', 'c'].map(name => ({key: name, name})),
    100,
  )
  const profile = builder.build()
  const chart = new Flamechart({
    getTotalWeight: () => profile.getTotalWeight(),
    forEachCall: profile.forEachCall.bind(profile),
    formatValue: String,
    getColorBucketForFrame: () => 0,
  })

  function clampedTop(height: number, renderInverted = false, configSpaceBottomPadding = 0) {
    const options = {
      configSpaceViewportRect: new Rect(new Vec2(0, 10), new Vec2(100, height)),
      renderInverted,
      configSpaceBottomPadding,
    }
    return chart.getClampedConfigSpaceViewportRect(options).top()
  }

  // Three frame rows plus one time-axis row, above or below the frames.
  expect(clampedTop(10)).toBe(-1)
  expect(clampedTop(4)).toBe(-1)
  expect(clampedTop(3.5)).toBe(-0.5)
  expect(clampedTop(2)).toBe(1)
  expect(clampedTop(10, false, 7.6)).toBeCloseTo(0.6)
  expect(clampedTop(4, true)).toBe(0)
  expect(clampedTop(3.5, true)).toBe(0.5)
  expect(clampedTop(2, true)).toBe(2)
})
