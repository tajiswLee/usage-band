/** 한도 창 하나의 마지막 값 */
export type Window = { percent: number; resetsAt?: string }

/** 띠가 그리는 값 */
export type Snapshot = {
  five?: Window
  week?: Window
  /** 이번 세션이 쓴 양, 5시간 창 기준 % */
  session?: number
  /** 마지막 질문 하나가 쓴 양, 5시간 창 기준 % */
  turn?: number
}

/** 이번 세션 사용량 계산용 기록 */
export type Tracker = {
  /** 지금 5시간 창에서 세션이 시작할 때의 % */
  base: number
  /** 마지막으로 본 5시간 % */
  last: number
  /** 마지막으로 본 5시간 창의 초기화 시각 */
  resetsAt?: string
  /** 세션 중 지난 5시간 창들에서 쓴 양의 합 */
  banked: number
}

declare module 'claude-code' {
  interface PluginState {
    'usage-band': {
      snapshot: Snapshot | null
      tracker: Tracker | null
      /** 마지막 질문을 보낼 때의 세션 사용량(%), 알 수 없으면 null */
      turnStart: number | null
    }
  }
}
