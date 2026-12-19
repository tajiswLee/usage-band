import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, SessionRateLimit } from 'claude-code'

import type { Snapshot, Tracker, Window } from '../types'

const snapshot = atom({ plugin: 'usage-band', key: 'snapshot' } as const, null)
const tracker = atom({ plugin: 'usage-band', key: 'tracker' } as const, null)
const turnStart = atom({ plugin: 'usage-band', key: 'turnStart' } as const, null)

/** 초기화 시각이 이만큼 넘게 바뀌면 새 5시간 창으로 본다 */
const RESET_SHIFT_MS = 30 * 60 * 1000

const toWindow = (limits: SessionRateLimit[], kind: string): Window | undefined => {
  const found = limits.find(limit => limit.kind === kind)

  return found ? { percent: found.percentUsed, resetsAt: found.resetsAt } : undefined
}

const isNewWindow = (old: Tracker, five: Window): boolean => {
  if (five.percent + 1 < old.last) {
    return true
  }

  if (!old.resetsAt || !five.resetsAt) {
    return false
  }

  const shift = Date.parse(five.resetsAt) - Date.parse(old.resetsAt)

  return shift > RESET_SHIFT_MS
}

/** 세션 기록을 새 5시간 값으로 갱신한다 */
export const track = (old: Tracker | null, five: Window): Tracker => {
  if (!old) {
    return { base: five.percent, last: five.percent, resetsAt: five.resetsAt, banked: 0 }
  }

  if (isNewWindow(old, five)) {
    return {
      base: 0,
      last: five.percent,
      resetsAt: five.resetsAt,
      banked: old.banked + Math.max(0, old.last - old.base),
    }
  }

  return { ...old, last: five.percent, resetsAt: five.resetsAt ?? old.resetsAt }
}

const round1 = (value: number): number => Math.round(value * 10) / 10

const sessionPercent = (t: Tracker): number => round1(t.banked + Math.max(0, t.last - t.base))

/** 질문 하나의 사용량: 지금 세션 사용량에서 질문을 보낼 때의 값을 뺀다 */
export const turnPercent = (start: number | null, session: number | undefined): number | undefined =>
  start === null || session === undefined ? undefined : round1(Math.max(0, session - start))

const levelColor = (percent: number): string =>
  percent >= 95 ? 'error' : percent >= 80 ? 'warning' : 'suggestion'

const formatPercent = (percent: number): string => `${Math.round(percent)}%`

const formatFine = (percent: number): string => `${percent.toFixed(1)}%`

const formatLeft = (resetsAt: string | undefined, now: number): string | undefined => {
  if (!resetsAt) {
    return undefined
  }

  const minutes = Math.max(0, Math.round((Date.parse(resetsAt) - now) / 60000))

  if (Number.isNaN(minutes)) {
    return undefined
  }

  const days = Math.floor(minutes / 1440)
  const hours = Math.floor((minutes % 1440) / 60)
  const mins = minutes % 60

  if (days > 0) {
    return `${days}일 ${hours}시간 후`
  }

  return hours > 0 ? `${hours}시간 ${mins}분 후` : `${mins}분 후`
}

const textBar = (percent: number): string => {
  const filled = Math.min(10, Math.max(0, Math.round(percent / 10)))

  return '█'.repeat(filled) + '░'.repeat(10 - filled)
}

type Meter = { label: string; percent: number; color: string; left?: string; text?: string }

/** 새 한도 값으로 세션 기록과 띠의 값을 갱신한다 */
async function refresh($: EngineInterface, limits: SessionRateLimit[]): Promise<void> {
  const five = toWindow(limits, 'five_hour')
  const week = toWindow(limits, 'seven_day')
  let session: number | undefined

  if (five) {
    let latest: Tracker | undefined
    await update($, tracker, old => (latest = track(old, five)))
    session = latest ? sessionPercent(latest) : undefined
  }

  const turn = turnPercent(await read($, turnStart), session)
  const snap: Snapshot = { five, week, session, turn }
  await update($, snapshot, () => snap)
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const result = await next(e)
    const { rateLimits } = await $.session.usage()

    if (rateLimits.length > 0) {
      await refresh($, rateLimits)
    }

    return result
  })

  on('prompt.submit', async ($, e, next) => {
    if (!e.command && !e.isMeta) {
      const t = await read($, tracker)
      const start = t ? sessionPercent(t) : null
      await update($, turnStart, () => start)
      await update($, snapshot, old => (old ? { ...old, turn: start === null ? undefined : 0 } : old))
    }

    return next(e)
  })

  on('session.measure', async ($, e, next) => {
    if (e.rateLimits.length > 0 || e.changed.includes('rateLimits')) {
      await refresh($, e.rateLimits)
    }

    return next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) {
      return next(e)
    }

    const { Box, Text } = $.ui.resolve(e)
    const snap = await read($, snapshot)

    if (!snap) {
      return <Text dimColor>사용량: 첫 응답을 받으면 표시됩니다</Text>
    }

    if (!snap.five && !snap.week) {
      return <Text dimColor>사용량: 한도 정보 없음 (구독 요금제에서만 표시됩니다)</Text>
    }

    const now = await $.clock.now()
    const showLeft = e.props.bodyColumns >= 90
    const meters: Meter[] = []

    if (snap.five) {
      meters.push({
        label: '5시간',
        percent: snap.five.percent,
        color: levelColor(snap.five.percent),
        left: formatLeft(snap.five.resetsAt, now),
      })
    }

    if (snap.week) {
      meters.push({
        label: '주간',
        percent: snap.week.percent,
        color: levelColor(snap.week.percent),
        left: formatLeft(snap.week.resetsAt, now),
      })
    }

    if (snap.session !== undefined) {
      meters.push({ label: '이번 세션', percent: snap.session, color: 'inactive' })
      meters.push({
        label: '이번 대화',
        percent: snap.turn ?? 0,
        color: 'inactive',
        text: snap.turn === undefined ? '–' : formatFine(snap.turn),
      })
    }

    if (e.surface === 'terminal') {
      return (
        <Box gap={3}>
          {meters.map(m => (
            <Text>
              <Text dimColor>{m.label} </Text>
              <Text color={m.color}>{textBar(m.percent)}</Text>
              <Text color={m.color === 'inactive' ? undefined : m.color} bold>
                {' '}
                {m.text ?? formatPercent(m.percent)}
              </Text>
              {showLeft && m.left ? <Text dimColor> ({m.left})</Text> : null}
            </Text>
          ))}
        </Box>
      )
    }

    return (
      <Box flexDirection="row" gap="md" alignItems="center">
        {meters.map(m => (
          <Box flexDirection="row" flexGrow={1} flexShrink={1} gap="xs" alignItems="center">
            <Text dimColor wrap="truncate-end">
              {m.label}
            </Text>
            <Box flexGrow={1} minWidth={4} height={0.3} backgroundColor="promptBorder">
              <Box
                width={`${Math.min(100, Math.round(m.percent))}%`}
                height={0.3}
                backgroundColor={m.color}
              />
            </Box>
            <Text color={m.color === 'inactive' ? undefined : m.color} bold>
              {m.text ?? formatPercent(m.percent)}
            </Text>
            {showLeft && m.left ? (
              <Text dimColor wrap="truncate-end">
                {m.left}
              </Text>
            ) : null}
          </Box>
        ))}
      </Box>
    )
  })
}
