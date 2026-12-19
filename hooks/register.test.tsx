import { expect, test } from 'claude-code/testing'

import { track } from './register'

const NOW = Date.parse('2026-12-20T10:00:00Z')
const FIVE_RESET = '2026-12-20T12:10:00Z'
const WEEK_RESET = '2026-12-23T10:00:00Z'

const band = (surface: 'terminal' | 'desktop', bodyColumns = 120) =>
  ({
    plugin: 'usage-band',
    component: 'AbovePrompt',
    surface,
    props: {
      hasSurvey: false,
      isCollapsed: false,
      isWorking: false,
      maxRows: 10,
      bodyColumns,
      scroll: { offset: 0, bodyRows: 10 },
      view: {},
    },
  }) as const

const limits = (five: number, week: number, fiveReset = FIVE_RESET) => [
  { kind: 'five_hour', percentUsed: five, resetsAt: fiveReset },
  { kind: 'seven_day', percentUsed: week, resetsAt: WEEK_RESET },
]

test('세션 사용량은 시작 때와의 차이이고, 창이 바뀌면 이전 몫을 더한다', () => {
  let t = track(null, { percent: 30, resetsAt: FIVE_RESET })
  t = track(t, { percent: 42, resetsAt: FIVE_RESET })
  expect(t.last - t.base).toBe(12)

  t = track(t, { percent: 5, resetsAt: '2026-12-20T17:10:00Z' })
  expect(t.banked).toBe(12)
  expect(t.base).toBe(0)
  expect(t.last).toBe(5)
})

test('띠가 세 값을 데스크톱과 터미널에 그린다', async ($, on) => {
  on('clock.now', () => ({ value: NOW }))
  on('session.measure', (_, e) => ({ changed: e.changed }))

  await $.session.measure({
    context: { window: 200000 },
    rateLimits: limits(30, 18),
    changed: ['rateLimits'],
  })
  await $.session.measure({
    context: { window: 200000 },
    rateLimits: limits(42, 19),
    changed: ['rateLimits'],
  })

  const desktop = await $.ui.mount(band('desktop'))
  expect((await desktop.find({ type: 'Text', text: /^42%$/ }))?.text).toBe('42%')
  expect((await desktop.find({ type: 'Text', text: /^19%$/ }))?.text).toBe('19%')
  expect((await desktop.find({ type: 'Text', text: /^12%$/ }))?.text).toBe('12%')
  expect((await desktop.find({ type: 'Text', text: /2시간 10분 후/ }))?.text).toBe('2시간 10분 후')
  await desktop.unmount()

  const terminal = await $.ui.mount(band('terminal'))
  expect(await terminal.find({ type: 'Text', text: /이번 세션/ })).toBeTruthy()
  await terminal.unmount()
})

test('한도 정보가 없으면 안내 문구를 보여준다', async ($, on) => {
  on('session.measure', (_, e) => ({ changed: e.changed }))

  const before = await $.ui.mount(band('desktop'))
  expect((await before.find({ type: 'Text' }))?.text).toMatch(/첫 응답/)
  await before.unmount()

  await $.session.measure({
    context: { window: 200000 },
    rateLimits: [],
    changed: ['rateLimits'],
  })
  const after = await $.ui.mount(band('desktop'))
  expect((await after.find({ type: 'Text' }))?.text).toMatch(/구독 요금제/)
  await after.unmount()
})
