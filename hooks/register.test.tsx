import { expect, test } from 'claude-code/testing'

import { track, turnPercent } from './register'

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

test('질문 하나의 사용량은 보낼 때의 세션 사용량과의 차이다', () => {
  expect(turnPercent(12, 14.5)).toBe(2.5)
  expect(turnPercent(null, 14.5)).toBe(undefined)
  expect(turnPercent(12, undefined)).toBe(undefined)
})

test('질문을 보내면 이번 대화가 0에서 시작해 응답 뒤 늘어난다', async ($, on) => {
  on('clock.now', () => ({ value: NOW }))
  on('session.measure', (_, e) => ({ changed: e.changed }))
  on('prompt.submit', (_, e) => ({ text: e.text }))

  const measure = (five: number) =>
    $.session.measure({
      context: { window: 200000 },
      rateLimits: limits(five, 20),
      changed: ['context'],
    })

  await measure(30)
  await $.prompt.submit({ text: '첫 질문', wait: false, origin: { kind: 'composer' } })
  await measure(31.2)
  await $.prompt.submit({ text: '두 번째 질문', wait: false, origin: { kind: 'composer' } })

  const sent = await $.ui.mount(band('desktop'))
  expect((await sent.find({ type: 'Text', text: /^0\.0%$/ }))?.text).toBe('0.0%')
  await sent.unmount()

  await measure(33.7)
  const done = await $.ui.mount(band('desktop'))
  expect((await done.find({ type: 'Text', text: /^2\.5%$/ }))?.text).toBe('2.5%')
  expect((await done.find({ type: 'Text', text: /^4%$/ }))?.text).toBe('4%')
  await done.unmount()
})

test('한도 값을 받기 전에 보낸 질문은 대화 사용량을 –로 보여준다', async ($, on) => {
  on('session.measure', (_, e) => ({ changed: e.changed }))
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('clock.now', () => ({ value: NOW }))

  await $.prompt.submit({ text: '첫 질문', wait: false, origin: { kind: 'composer' } })
  await $.session.measure({
    context: { window: 200000 },
    rateLimits: limits(30, 20),
    changed: ['rateLimits'],
  })

  const ui = await $.ui.mount(band('desktop'))
  expect((await ui.find({ type: 'Text', text: /^–$/ }))?.text).toBe('–')
  await ui.unmount()
})
