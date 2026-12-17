/**
 * Host half of the local turn-cost bundle.
 *
 * Registers the `localTurnCost` Session projection. It folds exact per-turn
 * provider usage into a CNY cost at that turn's own end time and route, using
 * DeepSeek's published list prices and a schedule refreshed from DeepSeek's
 * pricing page plus the State Council's holiday notices. The view is a compact
 * summary so the Session list can carry it for subagent Sessions too.
 */

import {
  loadSchedule,
  saveSchedule,
  isScheduleStale,
  fetchOfficialSchedule,
  validateSchedule,
} from './schedule.js'

export const inject = ['sessionProjections']

export const TURN_COST_PROJECTION_KEY = 'localTurnCost'

export const FALLBACK_KEY = 'deepseek-flash'
export const PEAK_MULTIPLIER = 2

/** DeepSeek list prices in CNY per million tokens (off-peak). */
export const RATES = Object.freeze({
  'deepseek-flash': Object.freeze({ cacheHit: 0.02, cacheMiss: 1, cacheWrite: 1, output: 4 }),
  'deepseek-v4-flash': Object.freeze({ cacheHit: 0.02, cacheMiss: 1, cacheWrite: 1, output: 4 }),
  'deepseek-v4-pro': Object.freeze({ cacheHit: 0.15, cacheMiss: 4.5, cacheWrite: 4.5, output: 13.5 }),
})
export const FALLBACK_RATE = RATES[FALLBACK_KEY]

let activeSchedule = loadSchedule()

export function getActiveSchedule() {
  return activeSchedule
}

export function setActiveSchedule(schedule) {
  activeSchedule = validateSchedule(schedule)
  return activeSchedule
}

export function shanghaiParts(time) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Shanghai',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(time))
  let weekday = ''
  let hour = -1
  let minute = -1
  let year = ''
  let month = ''
  let day = ''
  for (const part of parts) {
    if (part.type === 'weekday') weekday = part.value
    else if (part.type === 'hour') hour = Number(part.value)
    else if (part.type === 'minute') minute = Number(part.value)
    else if (part.type === 'year') year = part.value
    else if (part.type === 'month') month = part.value
    else if (part.type === 'day') day = part.value
  }
  return { weekday, hour, minute, date: year + '-' + month + '-' + day }
}

export function isPeakHour(parts, schedule = activeSchedule) {
  if (parts === undefined || parts === null) return false
  if (!schedule.weekdays.includes(parts.weekday)) return false
  const year = parts.date.slice(0, 4)
  const holidays = schedule.holidays[year]
  if (Array.isArray(holidays) && holidays.includes(parts.date)) return false
  const minuteOfDay = parts.hour * 60 + (Number.isFinite(parts.minute) ? parts.minute : 0)
  return schedule.peakWindows.some((window) => minuteOfDay >= window.start && minuteOfDay < window.end)
}

export function periodAt(time, schedule = activeSchedule) {
  return isPeakHour(shanghaiParts(time), schedule) ? 'peak' : 'offPeak'
}

export function resolveRate(model) {
  const normalized = typeof model === 'string' ? model.trim().toLowerCase() : ''
  if (normalized !== '' && Object.prototype.hasOwnProperty.call(RATES, normalized)) {
    return { rate: RATES[normalized], known: true }
  }
  if (normalized !== '') {
    for (const key of Object.keys(RATES)) {
      if (normalized.startsWith(key + '-')) return { rate: RATES[key], known: true }
    }
    if (normalized.indexOf('deepseek') !== -1 && normalized.indexOf('flash') !== -1) {
      return { rate: RATES['deepseek-flash'], known: true }
    }
    if (normalized.indexOf('deepseek') !== -1 && normalized.indexOf('v4-pro') !== -1) {
      return { rate: RATES['deepseek-v4-pro'], known: true }
    }
  }
  return { rate: FALLBACK_RATE, known: false }
}

export function computeCost(usage, rate, period) {
  const multiplier = period === 'peak' ? PEAK_MULTIPLIER : 1
  const miss = Number(usage.uncachedInputTokens) || 0
  const read = Number(usage.cacheReadTokens) || 0
  const write = Number(usage.cacheWriteTokens) || 0
  const out = Number(usage.outputTokens) || 0
  const cacheWriteRate = rate.cacheWrite === undefined ? rate.cacheMiss : rate.cacheWrite
  const missCost = (miss * rate.cacheMiss * multiplier) / 1e6
  const readCost = (read * rate.cacheHit * multiplier) / 1e6
  const writeCost = (write * cacheWriteRate * multiplier) / 1e6
  const outCost = (out * rate.output * multiplier) / 1e6
  return {
    missCost,
    readCost,
    writeCost,
    outCost,
    multiplier,
    total: missCost + readCost + writeCost + outCost,
  }
}

function isCount(value) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

function safeSum(values) {
  let total = 0
  for (const value of values) {
    total += value
    if (!Number.isSafeInteger(total)) return undefined
  }
  return total
}

function messageRoute(message) {
  const source = message === undefined || message === null ? undefined : message.source
  if (source === undefined || source === null) return undefined
  const { provider, model } = source
  return typeof provider === 'string' && provider.length > 0
    && typeof model === 'string' && model.length > 0
    ? { provider, model }
    : undefined
}

function lastStreamUsage(stream) {
  if (!Array.isArray(stream)) return undefined
  for (let index = stream.length - 1; index >= 0; index -= 1) {
    const record = stream[index]
    if (record !== null && record !== undefined && record.type === 'chunk'
      && record.chunk !== undefined && record.chunk !== null && record.chunk.type === 'usage') {
      return record.chunk.usage
    }
  }
  return undefined
}

/** Mirrors the token-meter's exact attempt normalization. */
function normalizeUsage(usage, route) {
  if (usage === undefined || usage === null) return undefined
  const {
    inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens, reasoningTokens, totalTokens,
  } = usage
  if (!isCount(inputTokens) || !isCount(outputTokens)) return undefined
  if (cacheReadTokens !== undefined && !isCount(cacheReadTokens)) return undefined
  if (cacheWriteTokens !== undefined && !isCount(cacheWriteTokens)) return undefined
  if (reasoningTokens !== undefined && (!isCount(reasoningTokens) || reasoningTokens > outputTokens)) {
    return undefined
  }

  const knownPrompt = safeSum([
    inputTokens,
    ...(cacheReadTokens === undefined ? [] : [cacheReadTokens]),
    ...(cacheWriteTokens === undefined ? [] : [cacheWriteTokens]),
  ])
  if (knownPrompt === undefined) return undefined

  let exactTotal
  if (totalTokens !== undefined) {
    if (!isCount(totalTokens)) return undefined
    const exactPrompt = totalTokens - outputTokens
    if (!isCount(exactPrompt) || exactPrompt < knownPrompt) return undefined
    if (cacheReadTokens !== undefined && cacheWriteTokens !== undefined && exactPrompt !== knownPrompt) {
      return undefined
    }
    exactTotal = totalTokens
  } else {
    if (cacheReadTokens === undefined || cacheWriteTokens === undefined) return undefined
    const derivedTotal = safeSum([knownPrompt, outputTokens])
    if (derivedTotal === undefined) return undefined
    exactTotal = derivedTotal
  }

  return {
    inputTokens,
    outputTokens,
    totalTokens: exactTotal,
    ...(cacheReadTokens === undefined ? {} : { cacheReadTokens }),
    ...(cacheWriteTokens === undefined ? {} : { cacheWriteTokens }),
    ...(reasoningTokens === undefined ? {} : { reasoningTokens }),
    ...(route === undefined ? {} : { route }),
  }
}

function aggregateAttempts(attempts) {
  if (attempts.length === 0) return undefined
  const inputTokens = safeSum(attempts.map((attempt) => attempt.inputTokens))
  const outputTokens = safeSum(attempts.map((attempt) => attempt.outputTokens))
  const totalTokens = safeSum(attempts.map((attempt) => attempt.totalTokens))
  if (inputTokens === undefined || outputTokens === undefined || totalTokens === undefined) return undefined

  const cacheRead = attempts.map((attempt) => attempt.cacheReadTokens)
  const cacheWrite = attempts.map((attempt) => attempt.cacheWriteTokens)
  const reasoning = attempts.map((attempt) => attempt.reasoningTokens)
  const cacheReadTokens = cacheRead.every(isCount) ? safeSum(cacheRead) : undefined
  const cacheWriteTokens = cacheWrite.every(isCount) ? safeSum(cacheWrite) : undefined
  const reasoningTokens = reasoning.every(isCount) ? safeSum(reasoning) : undefined

  let routes
  const attributed = attempts.map((attempt) => attempt.route)
  if (attributed.every((route) => route !== undefined)) {
    const unique = new Map()
    for (const route of attributed) unique.set(route.provider + '\0' + route.model, route)
    routes = [...unique.values()]
  }

  return {
    uncachedInputTokens: inputTokens,
    outputTokens,
    totalTokens,
    ...(cacheReadTokens === undefined ? {} : { cacheReadTokens }),
    ...(cacheWriteTokens === undefined ? {} : { cacheWriteTokens }),
    ...(reasoningTokens === undefined ? {} : { reasoningTokens }),
    ...(routes === undefined ? {} : { routes }),
  }
}

function summaryOf(state) {
  return {
    totalCostCny: state.summary.totalCostCny,
    pricedTurns: state.summary.pricedTurns,
    unpricedTurns: state.summary.unpricedTurns,
    unknownModelTurns: state.summary.unknownModelTurns,
  }
}

function freshFold(summary) {
  return {
    turn: null,
    phase: 'idle',
    step: null,
    via: null,
    sample: null,
    time: null,
    attempts: [],
    recoveredAttempts: [],
    invalid: false,
    summary: summary === undefined
      ? { totalCostCny: 0, pricedTurns: 0, unpricedTurns: 0, unknownModelTurns: 0, estimatedTurns: 0 }
      : summary,
  }
}

function markInvalid(state) {
  return state.invalid ? state : { ...state, invalid: true }
}

function bumpUnpriced(summary) {
  return { ...summary, unpricedTurns: summary.unpricedTurns + 1 }
}

function closeAttempt(state, route) {
  if (state.phase !== 'open' || state.sample === null || state.sample === undefined) return null
  const normalized = normalizeUsage(state.sample, route)
  if (normalized === undefined) return null
  return { ...state, attempts: [...state.attempts, normalized] }
}

function priceUsage(usage, time) {
  const first = Array.isArray(usage.routes) && usage.routes.length > 0 ? usage.routes[0] : undefined
  const rateInfo = resolveRate(first === undefined ? undefined : first.model)
  const period = periodAt(time)
  return {
    costCny: computeCost(usage, rateInfo.rate, period).total,
    known: rateInfo.known,
    period,
  }
}

/**
 * Fallback evidence for a turn whose strict attempt lifecycle is incomplete.
 * A settled assistant/message still carries the provider-reported usage and
 * route for that successful request, so the turn can be priced as an estimate.
 * The exact accounting path above stays untouched and always wins when it is
 * available.
 */
function recordRecoveredSummary(state, summary, event) {
  const recovered = aggregateAttempts(Array.isArray(state.recoveredAttempts) ? state.recoveredAttempts : [])
  if (recovered === undefined) return summary
  const priced = priceUsage(recovered, event.time)
  const unpricedUsage = summary.unpricedUsage !== undefined && summary.unpricedUsage !== null
    && typeof summary.unpricedUsage === 'object' ? summary.unpricedUsage : {}
  return {
    ...summary,
    totalCostCny: summary.totalCostCny + priced.costCny,
    estimatedTurns: (Number.isFinite(summary.estimatedTurns) ? summary.estimatedTurns : 0) + 1,
    unknownModelTurns: summary.unknownModelTurns + (priced.known ? 0 : 1),
    unpricedUsage: { ...unpricedUsage, [event.data.turn]: recovered },
  }
}

const RELEVANT_EVENTS = new Set([
  'turn/start',
  'turn/end',
  'step/start',
  'step/end',
  'llm/retry-started',
  'assistant/attempt',
  'assistant/message',
  'llm/retry',
])

/**
 * Incremental equivalent of folding each complete Turn with
 * deriveTurnTokenUsage(): prove every attempt from lifecycle events, settle it
 * with its provider/model route, then price the whole turn at turn/end time.
 * Malformed turns are skipped and counted rather than corrupting later turns.
 */
export function foldTurnCost(state, event) {
  const type = event.type
  if (!RELEVANT_EVENTS.has(type)) return state

  if (type === 'turn/start') {
    let summary = state.summary
    if (state.turn !== null
      && (state.invalid || state.phase !== 'idle' || state.attempts.length > 0)) {
      summary = bumpUnpriced(summary)
    }
    return { ...freshFold(summary), turn: event.data.turn, time: event.time }
  }

  if (state.turn === null) return state

  if (type === 'turn/end') {
    if (event.data.turn !== state.turn) return state
    if (state.invalid || state.phase !== 'idle') {
      const failed = state.invalid || state.attempts.length > 0
      const summary = failed ? bumpUnpriced(state.summary) : state.summary
      return freshFold(recordRecoveredSummary(state, summary, event))
    }
    const usage = aggregateAttempts(state.attempts)
    if (usage === undefined) {
      const summary = state.attempts.length > 0 ? bumpUnpriced(state.summary) : state.summary
      return freshFold(recordRecoveredSummary(state, summary, event))
    }
    const priced = priceUsage(usage, event.time)
    return freshFold({
      ...state.summary,
      totalCostCny: state.summary.totalCostCny + priced.costCny,
      pricedTurns: state.summary.pricedTurns + 1,
      unknownModelTurns: state.summary.unknownModelTurns + (priced.known ? 0 : 1),
    })
  }

  // Preserve settled-message usage as fallback evidence even after the strict
  // attempt lifecycle has been invalidated by an attempt without usage (for
  // example a transport failure that was retried successfully).
  if (type === 'assistant/message' && event.data.turn === state.turn) {
    const sample = event.data.usage ?? lastStreamUsage(event.data.stream) ?? state.sample
    const recovered = normalizeUsage(sample, messageRoute(event.data.message))
    if (recovered !== undefined) {
      const recoveredAttempts = Array.isArray(state.recoveredAttempts) ? state.recoveredAttempts : []
      state = { ...state, recoveredAttempts: [...recoveredAttempts, recovered] }
    }
  }

  if (state.invalid) return state

  if (state.time !== event.time) state = { ...state, time: event.time }

  if (type === 'step/start') {
    if (event.data.turn !== state.turn || state.phase !== 'idle') return markInvalid(state)
    return { ...state, phase: 'open', step: event.data.step, via: null, sample: null }
  }

  if (type === 'llm/retry-started') {
    if (event.data.turn !== state.turn || event.data.step !== state.step
      || state.phase !== 'settled' || state.via !== 'retry') return markInvalid(state)
    return { ...state, phase: 'open', via: null, sample: null }
  }

  if (type === 'assistant/attempt') {
    if (event.data.turn !== state.turn || state.phase !== 'open'
      || state.step !== event.data.step) return markInvalid(state)
    const sample = lastStreamUsage(event.data.stream) ?? state.sample
    const next = { ...state, sample: sample === undefined ? null : sample }
    const closed = closeAttempt(next, undefined)
    return closed === null ? markInvalid(state) : { ...closed, phase: 'finishClosed' }
  }

  if (type === 'assistant/message') {
    if (event.data.turn !== state.turn || state.phase !== 'open'
      || state.step !== event.data.step) return markInvalid(state)
    const sample = event.data.usage ?? lastStreamUsage(event.data.stream) ?? state.sample
    const next = { ...state, sample: sample === undefined ? null : sample }
    const closed = closeAttempt(next, messageRoute(event.data.message))
    return closed === null ? markInvalid(state) : { ...closed, phase: 'settled', via: 'message' }
  }

  if (type === 'llm/retry') {
    if (event.data.turn !== state.turn || event.data.step !== state.step
      || state.phase === 'idle') return markInvalid(state)
    if (state.phase === 'settled') return markInvalid(state)
    let next = state
    if (state.phase === 'open') {
      const closed = closeAttempt(state, undefined)
      if (closed === null) return markInvalid(state)
      next = closed
    }
    return { ...next, phase: 'settled', via: 'retry' }
  }

  if (type === 'step/end') {
    if (event.data.turn !== state.turn || event.data.step !== state.step
      || state.phase === 'idle') return markInvalid(state)
    let next = state
    if (state.phase === 'open') {
      const closed = closeAttempt(state, undefined)
      if (closed === null) return markInvalid(state)
      next = closed
    }
    return { ...next, phase: 'idle', step: null, via: null, sample: null }
  }

  return state
}

function badSchema(message) {
  throw new TypeError('localTurnCost: ' + message)
}

function checkSummary(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) badSchema('summary must be an object')
  for (const field of ['totalCostCny', 'pricedTurns', 'unpricedTurns', 'unknownModelTurns']) {
    if (typeof value[field] !== 'number' || !Number.isFinite(value[field])) badSchema('summary.' + field + ' must be a finite number')
  }
  if (value.estimatedTurns !== undefined
    && (typeof value.estimatedTurns !== 'number' || !Number.isFinite(value.estimatedTurns))) {
    badSchema('summary.estimatedTurns must be a finite number')
  }
  if (value.schedule !== undefined) validateSchedule(value.schedule)
  return value
}

function checkState(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) badSchema('state must be an object')
  if (!Array.isArray(value.attempts)) badSchema('state.attempts must be an array')
  if (value.recoveredAttempts !== undefined && !Array.isArray(value.recoveredAttempts)) {
    badSchema('state.recoveredAttempts must be an array')
  }
  if (typeof value.invalid !== 'boolean') badSchema('state.invalid must be a boolean')
  checkSummary(value.summary)
  return value
}

/** Runtime shape check; exposes the subset of the ZodType contract the registry calls. */
function shapeSchema(check) {
  return {
    parse(value) { return check(value) },
    safeParse(value) {
      try { return { success: true, data: check(value) } } catch (error) { return { success: false, error } }
    },
  }
}

export const stateSchema = shapeSchema(checkState)
export const viewSchema = shapeSchema(checkSummary)

export const turnCostProjectionDefinition = {
  key: TURN_COST_PROJECTION_KEY,
  // v2: adds recoveredAttempts, estimatedTurns and unpricedUsage. Bumping the
  // version discards cached v1 projection states so existing Sessions re-fold
  // with the recovered-usage fallback instead of keeping their old summary.
  stateVersion: 2,
  stateSchema,
  init: () => freshFold(),
  apply: foldTurnCost,
  wire: {
    viewSchema,
    view: viewOf,
    summary: true,
  },
}

/**
 * Client view: completed turns plus, while a Turn is in flight, the attempts
 * already settled in that open Turn priced at the latest event time. At
 * turn/end the provisional part becomes the finalized per-turn cost, so
 * callers never lose the current Turn from the session total.
 */
export function viewOf(state) {
  const usage = aggregateAttempts(state.attempts)
  let summary = state.summary
  if (usage !== undefined) {
    const time = typeof state.time === 'number' ? state.time : 0
    const priced = priceUsage(usage, time)
    summary = {
      ...state.summary,
      totalCostCny: state.summary.totalCostCny + priced.costCny,
      pricedTurns: state.summary.pricedTurns,
      unknownModelTurns: state.summary.unknownModelTurns + (priced.known ? 0 : 1),
    }
  }
  return { ...summary, schedule: activeSchedule }
}

let refreshInFlight = null

async function refreshScheduleInBackground() {
  try {
    const result = await fetchOfficialSchedule(activeSchedule, { now: new Date() })
    if (!result.updated) return
    const next = validateSchedule(result.schedule)
    activeSchedule = next
    try { saveSchedule(next) } catch (_error) { /* cache write is best-effort */ }
  } catch (_error) {
    // Keep the last known-good schedule; a failed refresh must never break cost display.
  }
}

function kickScheduleRefresh() {
  if (refreshInFlight !== null) return
  refreshInFlight = refreshScheduleInBackground().finally(() => { refreshInFlight = null })
}

export async function apply(ctx) {
  activeSchedule = loadSchedule()
  await ctx.sessionProjections.register(turnCostProjectionDefinition)
  if (isScheduleStale(activeSchedule)) kickScheduleRefresh()
}

export const __test = {
  RATES,
  FALLBACK_RATE,
  FALLBACK_KEY,
  PEAK_MULTIPLIER,
  getActiveSchedule,
  setActiveSchedule,
  shanghaiParts,
  isPeakHour,
  periodAt,
  resolveRate,
  computeCost,
  normalizeUsage,
  aggregateAttempts,
  freshFold,
  foldTurnCost,
  priceUsage,
  viewOf,
  turnCostProjectionDefinition,
}
