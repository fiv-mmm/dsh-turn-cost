/* global window, document */

/**
 * Browser half of the local turn-cost bundle.
 *
 * The module stays dependency-free beyond React (provided by the DSH module
 * loader). All data comes from the current slot props and Host-computed
 * session projections: `turn-tail` carries exact per-turn token usage, the
 * cumulative `tokenUsage` projection is the fallback estimate, and the
 * `localTurnCost` projection carries the Host-summed cost of every completed
 * turn at that turn's period and model, plus the currently synced schedule.
 */
(function () {
  'use strict'

  const NS = 'turn-cost'
  const FALLBACK_KEY = 'deepseek-flash'

  /**
   * DeepSeek public list prices in CNY per one million tokens (off-peak).
   * https://api-docs.deepseek.com/zh-cn/quick_start/pricing/
   * Peak is twice the off-peak price for both models.
   */
  const RATES = Object.freeze({
    'deepseek-flash': Object.freeze({ cacheHit: 0.02, cacheMiss: 1, cacheWrite: 1, output: 4 }),
    'deepseek-v4-flash': Object.freeze({ cacheHit: 0.02, cacheMiss: 1, cacheWrite: 1, output: 4 }),
    'deepseek-v4-pro': Object.freeze({ cacheHit: 0.15, cacheMiss: 4.5, cacheWrite: 4.5, output: 13.5 }),
  })
  const FALLBACK_RATE = RATES[FALLBACK_KEY]
  const PEAK_MULTIPLIER = 2

  // 2026 Chinese statutory holiday ranges, from 国办发明电〔2025〕7号.
  // DeepSeek's pricing page says weekends and Chinese statutory holidays are
  // off-peak all day. Adjusted weekend workdays remain weekends per that page.
  const CN_HOLIDAY_RANGES = Object.freeze([
    Object.freeze(['2026-01-01', '2026-01-03']),
    Object.freeze(['2026-02-15', '2026-02-23']),
    Object.freeze(['2026-04-04', '2026-04-06']),
    Object.freeze(['2026-05-01', '2026-05-05']),
    Object.freeze(['2026-06-19', '2026-06-21']),
    Object.freeze(['2026-09-25', '2026-09-27']),
    Object.freeze(['2026-10-01', '2026-10-07']),
    Object.freeze(['2027-01-01', '2027-01-03']),
    Object.freeze(['2027-02-05', '2027-02-13']),
    Object.freeze(['2027-04-03', '2027-04-05']),
    Object.freeze(['2027-05-01', '2027-05-05']),
    Object.freeze(['2027-06-09', '2027-06-09']),
    Object.freeze(['2027-09-15', '2027-09-15']),
    Object.freeze(['2027-10-01', '2027-10-07']),
  ])

  function expandHolidayRanges(ranges) {
    const dates = new Set()
    for (const range of ranges) {
      const [year, month, day] = range[0].split('-').map(Number)
      const [endYear, endMonth, endDay] = range[1].split('-').map(Number)
      let current = Date.UTC(year, month - 1, day)
      const end = Date.UTC(endYear, endMonth - 1, endDay)
      while (current <= end) {
        dates.add(new Date(current).toISOString().slice(0, 10))
        current += 24 * 60 * 60 * 1000
      }
    }
    return dates
  }

  const CN_HOLIDAYS = expandHolidayRanges(CN_HOLIDAY_RANGES)
  const HOLIDAY_YEARS = new Set(CN_HOLIDAY_RANGES.map((range) => range[0].slice(0, 4)))
  const FALLBACK_WEEKDAYS = Object.freeze(['Mon', 'Tue', 'Wed', 'Thu', 'Fri'])
  const FALLBACK_PEAK_WINDOWS = Object.freeze([
    Object.freeze({ start: 9 * 60, end: 12 * 60 }),
    Object.freeze({ start: 14 * 60, end: 18 * 60 }),
  ])

  const ZH = {
    'turn.label': '本轮',
    'field.time': '时段',
    'field.cacheHit': '缓存命中',
    'field.uncachedInput': '未缓存输入',
    'field.cacheRead': '缓存读取',
    'field.cacheWrite': '缓存写入',
    'field.output': '输出',
    'field.reasoning': '其中推理 {tokens}',
    'field.model': '模型',
    'period.peak': '高峰',
    'period.offPeak': '空闲',
    'note.multiRoute': '本轮经过多个路由，金额按第一条路由估算。',
    'note.unknownModel': '价目表未收录该模型，暂按 deepseek-flash 价估算。',
    'note.modelUnknown': '本轮未记录模型，暂按 deepseek-flash 价估算。',
    'note.cacheMissing': '本轮未上报缓存读取量，金额可能偏低。',
    'note.recovered': '本轮有尝试未上报用量，金额按成功步骤的用量估算，可能偏低。',
    'note.estimate': '按 DeepSeek 公开价目估算；峰谷规则自动从官方页面同步，周末与法定节假日按空闲价。',
    'note.holidayUnknown': '该日期不在已同步的节假日表内，未按法定节假日调整。',
    'show': '展开本轮费用明细',
    'hide': '收起本轮费用明细',
    'summary.label': '本会话累计',
    'summary.subagents': '{n} 个子代理',
    'summary.main': '主会话',
    'summary.estimate': '按 Flash 价与当前时段估算',
    'summary.exact': '按每轮实际时段与模型逐笔累加',
    'summary.estimated': '含按成功步骤用量估算的轮次',
    'summary.tooltip': '主会话 {main} · 子代理（{n}）{sub} · {estimate}',
  }

  const EN = {
    'turn.label': 'This turn',
    'field.time': 'Time',
    'field.cacheHit': 'cache hit',
    'field.uncachedInput': 'uncached input',
    'field.cacheRead': 'cache read',
    'field.cacheWrite': 'cache write',
    'field.output': 'output',
    'field.reasoning': 'incl. reasoning {tokens}',
    'field.model': 'Model',
    'period.peak': 'peak',
    'period.offPeak': 'off-peak',
    'note.multiRoute': 'Multiple routes this turn; the cost uses the first route.',
    'note.unknownModel': 'This model is not in the price table; priced as deepseek-flash.',
    'note.modelUnknown': 'The model was not recorded for this turn; priced as deepseek-flash.',
    'note.cacheMissing': 'This turn did not report cache reads; the cost may be low.',
    'note.recovered': 'An attempt in this turn reported no usage; the cost is estimated from the settled steps and may be low.',
    'note.estimate': 'Estimated from published DeepSeek list prices; peak/off-peak rules sync from official sources and weekends and statutory holidays are off-peak.',
    'note.holidayUnknown': 'This date is outside the synced holiday calendar; no statutory-holiday adjustment was applied.',
    'show': "Show this turn's cost details",
    'hide': "Hide this turn's cost details",
    'summary.label': 'Session total',
    'summary.subagents': '{n} subagents',
    'summary.main': 'Main session',
    'summary.estimate': 'Estimated with Flash rates and the current period',
    'summary.exact': "Summed per turn at each turn's period and model",
    'summary.estimated': 'Includes turns estimated from settled-step usage',
    'summary.tooltip': 'Main session {main} · Subagents ({n}) {sub} · {estimate}',
  }

  // The shipped locale service falls back through en, but registering all
  // built-in ids as well keeps the UI readable for every selectable language.
  const DICTS = {
    zh: ZH,
    en: EN,
    ja: EN,
    es: EN,
    fr: EN,
    de: EN,
    ru: EN,
    pt: EN,
  }

  const CSS = `
.dstc-root{display:flex;flex-direction:column;align-items:flex-start;gap:6px}
.dstc-summary{display:inline-flex;align-items:center;gap:6px;min-height:28px;padding:4px 10px;border:0;border-radius:8px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:calc(var(--dsh-content-font-size-secondary,13px) - 1px);line-height:16px;cursor:pointer;transition:background-color .12s,color .12s}
.dstc-summary:hover,.dstc-summary[aria-expanded="true"]{background:var(--dsw-alias-interactive-bg-hover,var(--dsw-alias-bg-layer-2));color:var(--dsw-alias-label-primary)}
.dstc-summary:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
.dstc-amount{color:var(--dsw-alias-label-primary);font-weight:500;font-variant-numeric:tabular-nums}
.dstc-sep{opacity:.55}
.dstc-chevron{opacity:.7;font-size:10px;margin-left:2px}
.dstc-panel{display:grid;gap:4px;margin:0;padding:8px 12px;max-width:520px;border:1px solid var(--dsw-alias-border-l2);border-radius:10px;background:var(--dsw-alias-bg-layer-1);box-shadow:var(--dsw-elevation-prominent,0 8px 24px rgb(0 0 0 / .18))}
.dstc-row{display:grid;grid-template-columns:minmax(72px,max-content) minmax(0,1fr);gap:12px;font-size:12px}
.dstc-row>dt{color:var(--dsw-alias-label-secondary)}
.dstc-row>dd{margin:0;color:var(--dsw-alias-label-primary);font-variant-numeric:tabular-nums;min-width:0;overflow-wrap:anywhere}
.dstc-notes{grid-column:1/-1;display:grid;gap:2px;margin-top:2px}
.dstc-note{margin:0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}
@media (max-width:480px){.dstc-cache{display:none}}
.dtc-root{display:inline-flex;align-items:center;gap:5px;padding:0 4px;font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}
.dtc-label{opacity:.9}
.dtc-amount{color:var(--dsw-alias-label-primary);font-weight:500}
.dtc-sep{opacity:.5}
@media (max-width:480px){.dtc-count{display:none}}
`

  function trimZeros(text) {
    return text.indexOf('.') === -1 ? text : text.replace(/0+$/, '').replace(/\.$/, '')
  }

  function shanghaiParts(time) {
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

  function isPeakHour(parts, schedule) {
    if (parts === undefined || parts === null) return false
    const live = schedule !== undefined && schedule !== null
      && Array.isArray(schedule.peakWindows) && schedule.peakWindows.length > 0
      ? schedule
      : null
    const weekdays = live !== null && Array.isArray(live.weekdays) ? live.weekdays : FALLBACK_WEEKDAYS
    if (!weekdays.includes(parts.weekday)) return false
    const year = parts.date.slice(0, 4)
    if (live !== null && live.holidays && Array.isArray(live.holidays[year])) {
      if (live.holidays[year].includes(parts.date)) return false
    } else if (CN_HOLIDAYS.has(parts.date)) {
      return false
    }
    const windows = live !== null ? live.peakWindows : FALLBACK_PEAK_WINDOWS
    const minuteOfDay = parts.hour * 60 + (Number.isFinite(parts.minute) ? parts.minute : 0)
    return windows.some((window) => minuteOfDay >= window.start && minuteOfDay < window.end)
  }

  function periodAt(time, schedule) {
    return isPeakHour(shanghaiParts(time), schedule) ? 'peak' : 'offPeak'
  }

  function hasHolidayCalendar(parts, schedule) {
    if (parts === undefined || parts === null) return false
    const year = parts.date.slice(0, 4)
    if (schedule !== undefined && schedule !== null && schedule.holidays
      && Array.isArray(schedule.holidays[year])) return true
    return HOLIDAY_YEARS.has(year)
  }

  function formatClock(time) {
    if (!Number.isFinite(time)) return ''
    try {
      return new Intl.DateTimeFormat(undefined, {
        timeZone: 'Asia/Shanghai',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      }).format(new Date(time))
    } catch (_error) {
      return ''
    }
  }

  function formatTokens(value) {
    if (!Number.isFinite(value)) return '0'
    if (value >= 1e6) return trimZeros((value / 1e6).toFixed(2)) + 'M'
    if (value >= 1e3) return trimZeros((value / 1e3).toFixed(1)) + 'K'
    return String(Math.round(value))
  }

  function formatExactTokens(value) {
    const n = Number(value)
    return (Number.isFinite(n) ? Math.round(n) : 0).toLocaleString('en-US')
  }

  function formatCost(value) {
    if (!Number.isFinite(value) || value < 0) return '—'
    if (value === 0) return '¥0'
    if (value < 0.0001) return '<¥0.0001'
    if (value < 1) return '¥' + value.toFixed(4)
    return '¥' + value.toFixed(2)
  }

  function resolveRate(model) {
    const normalized = typeof model === 'string' ? model.trim().toLowerCase() : ''
    if (normalized !== '' && Object.prototype.hasOwnProperty.call(RATES, normalized)) {
      return { rate: RATES[normalized], known: true, model: normalized }
    }
    if (normalized !== '') {
      for (const key of Object.keys(RATES)) {
        if (normalized.startsWith(key + '-')) {
          return { rate: RATES[key], known: true, model: normalized }
        }
      }
      if (normalized.indexOf('deepseek') !== -1 && normalized.indexOf('flash') !== -1) {
        return { rate: RATES['deepseek-flash'], known: true, model: normalized }
      }
      if (normalized.indexOf('deepseek') !== -1 && normalized.indexOf('v4-pro') !== -1) {
        return { rate: RATES['deepseek-v4-pro'], known: true, model: normalized }
      }
    }
    return { rate: FALLBACK_RATE, known: false, model: FALLBACK_KEY }
  }

  function computeCost(usage, rate, period) {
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

  function cacheHitPercent(usage) {
    if (usage === undefined || usage === null || usage.cacheReadTokens === undefined) return null
    const total = (Number(usage.uncachedInputTokens) || 0)
      + (Number(usage.cacheReadTokens) || 0)
      + (Number(usage.cacheWriteTokens) || 0)
    if (!(total > 0)) return 0
    return ((Number(usage.cacheReadTokens) || 0) / total) * 100
  }

  function usageTokens(usage) {
    if (usage === undefined || usage === null) return 0
    return (Number(usage.uncachedInputTokens) || 0)
      + (Number(usage.cacheReadTokens) || 0)
      + (Number(usage.cacheWriteTokens) || 0)
      + (Number(usage.outputTokens) || 0)
  }

  function emptyUsage() {
    return {
      uncachedInputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      outputTokens: 0,
    }
  }

  function addUsage(target, usage) {
    if (usage === undefined || usage === null) return target
    target.uncachedInputTokens += Number(usage.uncachedInputTokens) || 0
    target.cacheReadTokens += Number(usage.cacheReadTokens) || 0
    target.cacheWriteTokens += Number(usage.cacheWriteTokens) || 0
    target.outputTokens += Number(usage.outputTokens) || 0
    return target
  }

  /**
   * Normalize raw provider TokenUsage (inputTokens/outputTokens/...) and the
   * already aggregated TurnTokenUsage shape to the pricing shape used here.
   */
  function normalizeRawUsage(value) {
    if (value === undefined || value === null || typeof value !== 'object') return undefined
    const source = value.uncachedInputTokens !== undefined ? value.uncachedInputTokens : value.inputTokens
    const uncached = Number(source)
    const output = Number(value.outputTokens) || 0
    if (!Number.isFinite(uncached) || uncached < 0 || !Number.isFinite(output) || output < 0) return undefined
    const usage = { uncachedInputTokens: uncached, outputTokens: output }
    if (value.cacheReadTokens !== undefined) usage.cacheReadTokens = Number(value.cacheReadTokens) || 0
    if (value.cacheWriteTokens !== undefined) usage.cacheWriteTokens = Number(value.cacheWriteTokens) || 0
    if (value.reasoningTokens !== undefined) usage.reasoningTokens = Number(value.reasoningTokens) || 0
    if (Array.isArray(value.routes) && value.routes.length > 0) usage.routes = value.routes
    return usage
  }

  /**
   * Last-resort recovery when the Host projection has no recovered usage for
   * this turn: aggregate the usage of every step's settled assistant message.
   * Failed retries reported no usage and cannot be included, so this is an
   * estimate. Model metadata is used when the settled node exposes it.
   */
  function recoverTurnUsageFromSteps(turn) {
    if (turn === undefined || turn === null || !Array.isArray(turn.steps)) return undefined
    let count = 0
    let uncached = 0
    let output = 0
    let cacheRead = 0
    let cacheWrite = 0
    let reasoning = 0
    let hasCacheRead = false
    let hasCacheWrite = false
    let hasReasoning = false
    const routes = []
    for (const step of turn.steps) {
      const data = step !== undefined && step !== null && step.data !== undefined && step.data !== null
        && typeof step.data.get === 'function'
        ? step.data.get('assistant-step')
        : undefined
      if (data === undefined || data === null) continue
      const usage = normalizeRawUsage(data.usage)
      if (usage === undefined) continue
      count += 1
      uncached += usage.uncachedInputTokens
      output += usage.outputTokens
      if (usage.cacheReadTokens !== undefined) {
        hasCacheRead = true
        cacheRead += usage.cacheReadTokens
      }
      if (usage.cacheWriteTokens !== undefined) {
        hasCacheWrite = true
        cacheWrite += usage.cacheWriteTokens
      }
      if (usage.reasoningTokens !== undefined) {
        hasReasoning = true
        reasoning += usage.reasoningTokens
      }
      let stepRoutes = usage.routes
      if ((stepRoutes === undefined || stepRoutes.length === 0)
        && data.finalNode !== undefined && data.finalNode !== null) {
        const meta = data.finalNode.providerMetadata || data.finalNode.requestConfig
        if (meta !== undefined && meta !== null && typeof meta.model === 'string' && meta.model !== '') {
          stepRoutes = [{ provider: typeof meta.provider === 'string' ? meta.provider : '', model: meta.model }]
        }
      }
      if (Array.isArray(stepRoutes)) {
        for (const route of stepRoutes) {
          if (route === undefined || route === null || typeof route.model !== 'string') continue
          if (!routes.some((known) => known.provider === route.provider && known.model === route.model)) {
            routes.push(route)
          }
        }
      }
    }
    if (count === 0) return undefined
    return {
      uncachedInputTokens: uncached,
      outputTokens: output,
      ...(hasCacheRead ? { cacheReadTokens: cacheRead } : {}),
      ...(hasCacheWrite ? { cacheWriteTokens: cacheWrite } : {}),
      ...(hasReasoning ? { reasoningTokens: reasoning } : {}),
      ...(routes.length > 0 ? { routes } : {}),
    }
  }

  /**
   * All descendant subagent Sessions of one Session. Child ids come from the
   * durable `subagentCatalog` projection, with the loaded Session list as a
   * fallback for rows it already knows about. Forks and side conversations
   * are deliberately not included.
   */
  function descendantsOf(sessionId, byId, projectionsBySession) {
    const found = []
    const seen = new Set([sessionId])
    const queue = [sessionId]
    while (queue.length > 0) {
      const parent = queue.shift()
      const direct = []
      const snapshot = projectionsBySession === undefined || projectionsBySession === null
        ? undefined
        : projectionsBySession[parent]
      const catalog = snapshot && snapshot.values ? snapshot.values.subagentCatalog : undefined
      if (Array.isArray(catalog)) {
        for (const entry of catalog) {
          if (entry && typeof entry.id === 'string') direct.push(entry.id)
        }
      }
      if (byId !== undefined && byId !== null) {
        for (const id of Object.keys(byId)) {
          const row = byId[id]
          if (row && row.origin === 'subagent' && row.parentId === parent) direct.push(id)
        }
      }
      for (const id of direct) {
        if (seen.has(id)) continue
        seen.add(id)
        found.push(id)
        queue.push(id)
      }
    }
    return found
  }

  window.__ModuleLoader__.load({
    id: '@local/dsh-turn-cost',
    factory(require) {
      const React = require('react')
      const h = React.createElement
      const Fragment = React.Fragment
      const { useState, useEffect, useRef } = React

      function row(key, label, value) {
        return h('div', { className: 'dstc-row', key },
          h('dt', null, label),
          h('dd', null, value))
      }

      function TurnCostView(props) {
        const { turn, t, useProjection } = props
        const costView = typeof useProjection === 'function' ? useProjection('localTurnCost') : undefined
        const schedule = costView !== undefined && costView !== null ? costView.schedule : undefined
        const data = turn !== undefined && turn !== null && turn.data !== undefined
          && typeof turn.data.get === 'function'
          ? turn.data.get('turn-tail')
          : undefined
        const exactUsage = data === undefined || data === null ? undefined : data.tokenUsage
        let usage = exactUsage
        let estimated = false
        const turnNumber = turn !== undefined && turn !== null && typeof turn.turn === 'number'
          ? turn.turn
          : data !== undefined && data !== null && typeof data.turn === 'number' ? data.turn : undefined
        if (!usage && turnNumber !== undefined && costView !== undefined && costView !== null
          && costView.unpricedUsage !== undefined && costView.unpricedUsage !== null
          && typeof costView.unpricedUsage === 'object') {
          const recovered = costView.unpricedUsage[turnNumber]
          if (recovered !== undefined && recovered !== null) {
            usage = recovered
            estimated = true
          }
        }
        if (!usage) {
          usage = recoverTurnUsageFromSteps(turn)
          if (usage !== undefined) estimated = true
        }
        const [open, setOpen] = useState(false)
        const rootRef = useRef(null)
        const panelRef = useRef(null)

        useEffect(() => {
          if (!open) return undefined
          const onPointerDown = (event) => {
            if (rootRef.current !== null && event.target !== null
              && typeof rootRef.current.contains === 'function'
              && !rootRef.current.contains(event.target)) {
              setOpen(false)
            }
          }
          const onKeyDown = (event) => {
            if (event.key === 'Escape') setOpen(false)
          }
          document.addEventListener('pointerdown', onPointerDown, true)
          document.addEventListener('keydown', onKeyDown)
          return () => {
            document.removeEventListener('pointerdown', onPointerDown, true)
            document.removeEventListener('keydown', onKeyDown)
          }
        }, [open])

        useEffect(() => {
          if (open && panelRef.current !== null && typeof panelRef.current.scrollIntoView === 'function') {
            panelRef.current.scrollIntoView({ block: 'nearest' })
          }
        }, [open])

        if (!usage) return null

        const routes = Array.isArray(usage.routes) ? usage.routes : []
        const firstRoute = routes.length > 0 ? routes[0] : undefined
        const rateInfo = resolveRate(firstRoute === undefined ? undefined : firstRoute.model)
        const time = data !== undefined && data !== null && typeof data.time === 'number'
          ? data.time
          : turn !== undefined && turn !== null && turn.end !== undefined && turn.end !== null
            && typeof turn.end.time === 'number'
            ? turn.end.time
            : Date.now()
        const parts = shanghaiParts(time)
        const period = isPeakHour(parts, schedule) ? 'peak' : 'offPeak'
        const periodLabel = t(period === 'peak' ? 'period.peak' : 'period.offPeak')
        const cost = computeCost(usage, rateInfo.rate, period)
        const hit = cacheHitPercent(usage)
        const clock = formatClock(time)
        const timeText = clock === '' ? periodLabel : periodLabel + ' · ' + clock
        const modelNames = []
        for (const route of routes) {
          if (route && typeof route.model === 'string' && modelNames.indexOf(route.model) === -1) {
            modelNames.push(route.model)
          }
        }

        const rows = [
          row('time', t('field.time'), timeText),
        ]
        if (hit !== null) rows.push(row('cacheHit', t('field.cacheHit'), hit.toFixed(1) + '%'))
        rows.push(row('uncachedInput', t('field.uncachedInput'), formatExactTokens(usage.uncachedInputTokens)))
        if (usage.cacheReadTokens !== undefined) {
          rows.push(row('cacheRead', t('field.cacheRead'), formatExactTokens(usage.cacheReadTokens)))
        }
        if (usage.cacheWriteTokens !== undefined) {
          rows.push(row('cacheWrite', t('field.cacheWrite'), formatExactTokens(usage.cacheWriteTokens)))
        }
        const outputText = usage.reasoningTokens === undefined
          ? formatExactTokens(usage.outputTokens)
          : formatExactTokens(usage.outputTokens) + ' ('
            + t('field.reasoning', { tokens: formatExactTokens(usage.reasoningTokens) }) + ')'
        rows.push(row('output', t('field.output'), outputText))
        if (modelNames.length > 0) {
          rows.push(row('model', t('field.model'), modelNames.join(', ')))
        }

        const notes = []
        if (routes.length > 1) notes.push(t('note.multiRoute'))
        if (firstRoute !== undefined && !rateInfo.known) notes.push(t('note.unknownModel'))
        if (firstRoute === undefined) notes.push(t('note.modelUnknown'))
        if (usage.cacheReadTokens === undefined) notes.push(t('note.cacheMissing'))
        if (estimated) notes.push(t('note.recovered'))
        if (!hasHolidayCalendar(parts, schedule)) notes.push(t('note.holidayUnknown'))
        notes.push(t('note.estimate'))

        const summaryChildren = [
          h('span', { key: 'label' }, t('turn.label')),
          h('span', { key: 'amount', className: 'dstc-amount' }, formatCost(cost.total)),
        ]
        if (hit !== null) {
          summaryChildren.push(
            h('span', { key: 'sep1', className: 'dstc-sep', 'aria-hidden': true }, '·'),
            h('span', { key: 'cache', className: 'dstc-cache' }, t('field.cacheHit') + ' ' + hit.toFixed(1) + '%'),
          )
        }
        summaryChildren.push(
          h('span', { key: 'sep2', className: 'dstc-sep', 'aria-hidden': true }, '·'),
          h('span', { key: 'period' }, periodLabel),
          h('span', { key: 'chevron', className: 'dstc-chevron', 'aria-hidden': true }, open ? '▴' : '▾'),
        )

        const button = h('button', {
          type: 'button',
          className: 'dstc-summary',
          'aria-expanded': open,
          'aria-label': t(open ? 'hide' : 'show'),
          title: t(open ? 'hide' : 'show'),
          onClick: () => setOpen(!open),
        }, summaryChildren)

        const panel = open
          ? h('dl', { className: 'dstc-panel', ref: panelRef },
            rows,
            h('div', { className: 'dstc-notes', key: 'notes' },
              notes.map((note, index) => h('p', { className: 'dstc-note', key: index }, note))))
          : null

        return h('div', { className: 'dstc-root', ref: rootRef }, button, panel)
      }

      function TurnCostSummary(props) {
        const { sessionId, t, useSessions, useProjection } = props
        const mainUsage = useProjection('tokenUsage')
        const mainView = useProjection('localTurnCost')
        const schedule = mainView !== undefined && mainView !== null ? mainView.schedule : undefined
        const byId = useSessions((state) => state.byId)
        const projectionsBySession = useSessions((state) => state.projectionsBySession)

        if ((mainUsage === undefined || mainUsage === null)
          && (mainView === undefined || mainView === null)) return null

        const subagentIds = descendantsOf(sessionId, byId, projectionsBySession)
        const merged = emptyUsage()
        addUsage(merged, mainUsage)
        for (const id of subagentIds) {
          const snapshot = projectionsBySession === undefined || projectionsBySession === null
            ? undefined
            : projectionsBySession[id]
          const usage = snapshot && snapshot.values ? snapshot.values.tokenUsage : undefined
          if (usage === undefined || usage === null) continue
          addUsage(merged, usage)
        }
        if (!(usageTokens(merged) > 0)) return null

        const fallbackPeriod = periodAt(Date.now(), schedule)
        const coversView = (view) => view !== undefined && view !== null
          && typeof view.totalCostCny === 'number'
          && (view.unpricedTurns === 0
            || (typeof view.unpricedTurns === 'number' && view.unpricedTurns > 0
              && typeof view.estimatedTurns === 'number' && view.estimatedTurns === view.unpricedTurns))
        const exactMain = mainView !== undefined && mainView !== null
          && typeof mainView.totalCostCny === 'number' && mainView.unpricedTurns === 0
        const coveredMain = coversView(mainView)
        const mainCost = coveredMain
          ? mainView.totalCostCny
          : computeCost(mainUsage, FALLBACK_RATE, fallbackPeriod).total

        let subCost = 0
        let allExact = exactMain
        let allCovered = coveredMain
        for (const id of subagentIds) {
          const snapshot = projectionsBySession === undefined || projectionsBySession === null
            ? undefined
            : projectionsBySession[id]
          const values = snapshot && snapshot.values ? snapshot.values : undefined
          const view = values ? values.localTurnCost : undefined
          if (coversView(view)) {
            subCost += view.totalCostCny
            if (view.unpricedTurns > 0) allExact = false
            continue
          }
          const usage = values ? values.tokenUsage : undefined
          if (usage !== undefined && usage !== null) {
            allExact = false
            allCovered = false
            subCost += computeCost(usage, FALLBACK_RATE, fallbackPeriod).total
          }
        }
        const totalCost = mainCost + subCost
        const noteKey = allExact ? 'summary.exact' : allCovered ? 'summary.estimated' : 'summary.estimate'
        const title = t('summary.tooltip', {
          main: formatCost(mainCost),
          sub: formatCost(subCost),
          n: subagentIds.length,
          estimate: t(noteKey),
        })
        const children = [
          h('span', { className: 'dtc-label', key: 'label' }, t('summary.label')),
          h('span', { className: 'dtc-amount', key: 'amount' }, formatCost(totalCost)),
        ]
        if (subagentIds.length > 0) {
          children.push(
            h('span', { className: 'dtc-sep', key: 'sep', 'aria-hidden': true }, '·'),
            h('span', { className: 'dtc-count', key: 'count' }, t('summary.subagents', { n: subagentIds.length })),
          )
        }
        return h('span', { className: 'dtc-root', title }, children)
      }

      return {
        inject: ['slots', 'locale'],
        apply(ctx) {
          ctx.effect(() => ctx.locale.register(NS, DICTS), 'turn-cost: dictionaries')
          ctx.effect(() => {
            if (typeof document === 'undefined') return () => {}
            const style = document.createElement('style')
            style.setAttribute('data-dsh-turn-cost-style', '')
            style.textContent = CSS
            document.head.appendChild(style)
            return () => { style.remove() }
          }, 'turn-cost: styles')

          ctx.slots.inject('conversation.chat.turnTail', () => ctx.slots.register({
            name: 'conversation.chat.turnTail',
            id: 'turn-cost',
            order: 20,
            locale: NS,
          }, TurnCostView))

          ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
            name: 'conversation.composer.dock',
            id: 'turn-cost-summary',
            order: 20,
            locale: NS,
          }, TurnCostSummary))
        },
        __test: {
          NS,
          RATES,
          FALLBACK_RATE,
          FALLBACK_KEY,
          PEAK_MULTIPLIER,
          DICTS,
          CN_HOLIDAYS,
          CN_HOLIDAY_RANGES,
          HOLIDAY_YEARS,
          hasHolidayCalendar,
          shanghaiParts,
          isPeakHour,
          periodAt,
          formatTokens,
          formatExactTokens,
          formatCost,
          formatClock,
          resolveRate,
          computeCost,
          cacheHitPercent,
          usageTokens,
          emptyUsage,
          addUsage,
          normalizeRawUsage,
          recoverTurnUsageFromSteps,
          descendantsOf,
          TurnCostView,
          TurnCostSummary,
        },
      }
    },
  })
})()
