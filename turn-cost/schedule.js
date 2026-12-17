/**
 * Official schedule provider for turn-cost.
 *
 * The source of truth for peak windows and prices is DeepSeek's published
 * pricing Markdown. That page states the weekly peak windows and the rule
 * that statutory holidays are off-peak, but it does not enumerate holiday
 * dates. Those dates come from the State Council's annual notice on gov.cn:
 * the discovery step only uses a web search to locate that official page,
 * and the dates are parsed from the gov.cn document itself.
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const FALLBACK_PATH = path.join(HERE, 'schedule-fallback.json')

export const PRICING_URLS = [
  'https://api-docs.deepseek.com/zh-cn/quick_start/pricing.md',
  'https://api-docs.deepseek.com/quick_start/pricing.md',
  'https://api-docs.deepseek.com/zh-cn/quick_start/pricing/',
]
export const SEARCH_URL = 'https://www.bing.com/search?format=rss&q='
export const TIMEZONE = 'Asia/Shanghai'
export const WEEKDAYS = Object.freeze(['Mon', 'Tue', 'Wed', 'Thu', 'Fri'])
export const SCHEDULE_MAX_AGE_MS = 24 * 60 * 60 * 1000

const MINUTE = 60 * 1000
const DAY = 24 * 60 * MINUTE
const REQUEST_TIMEOUT_MS = 15000

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function validateSchedule(value) {
  if (!isObject(value)) throw new TypeError('turn-cost schedule must be an object')
  if (!Array.isArray(value.peakWindows) || value.peakWindows.length === 0) {
    throw new TypeError('turn-cost schedule has no peak windows')
  }
  for (const window of value.peakWindows) {
    if (!isObject(window) || !Number.isInteger(window.start) || !Number.isInteger(window.end)
      || window.start < 0 || window.end > 1440 || window.end <= window.start) {
      throw new TypeError('turn-cost schedule has an invalid peak window')
    }
  }
  if (!Array.isArray(value.weekdays) || !value.weekdays.every((day) => typeof day === 'string')) {
    throw new TypeError('turn-cost schedule has invalid weekdays')
  }
  if (!isObject(value.holidays)) throw new TypeError('turn-cost schedule has invalid holidays')
  for (const [year, dates] of Object.entries(value.holidays)) {
    if (!/^\d{4}$/.test(year) || !Array.isArray(dates)
      || !dates.every((date) => typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date))) {
      throw new TypeError('turn-cost schedule has invalid holiday dates for ' + year)
    }
  }
  return value
}

function bundledSchedule() {
  try {
    return validateSchedule(JSON.parse(fs.readFileSync(FALLBACK_PATH, 'utf8')))
  } catch (_error) {
    // Minimal usable fallback. The runtime fetch fills the holiday calendar.
    return {
      version: 1,
      fetchedAt: '1970-01-01T00:00:00.000Z',
      peakWindows: [{ start: 9 * 60, end: 12 * 60 }, { start: 14 * 60, end: 18 * 60 }],
      weekdays: [...WEEKDAYS],
      holidays: {},
      sources: {},
    }
  }
}

/** Cache lives in DSH_HOME so a plugin update does not erase the last good schedule. */
export function scheduleCachePath(env = process.env) {
  const home = env.DSH_HOME && env.DSH_HOME.length > 0
    ? env.DSH_HOME
    : path.join(os.homedir(), '.dsh')
  return path.join(home, 'cache', 'turn-cost-schedule.json')
}

export function loadSchedule(options = {}) {
  const cache = scheduleCachePath(options.env)
  try {
    return validateSchedule(JSON.parse(fs.readFileSync(cache, 'utf8')))
  } catch (_error) {
    return bundledSchedule()
  }
}

export function saveSchedule(schedule, options = {}) {
  validateSchedule(schedule)
  const target = scheduleCachePath(options.env)
  fs.mkdirSync(path.dirname(target), { recursive: true })
  const temp = target + '.tmp-' + process.pid
  fs.writeFileSync(temp, JSON.stringify(schedule, null, 2) + '\n', 'utf8')
  fs.renameSync(temp, target)
  return target
}

export function isScheduleStale(schedule, now = Date.now()) {
  if (!isObject(schedule) || typeof schedule.fetchedAt !== 'string') return true
  const fetchedAt = Date.parse(schedule.fetchedAt)
  if (!Number.isFinite(fetchedAt)) return true
  return now - fetchedAt > SCHEDULE_MAX_AGE_MS || fetchedAt - now > DAY
}

export function parsePricingMarkdown(markdown) {
  const text = htmlToText(markdown).replace(/\s+/g, ' ')
  let sentence = ''
  let windows = []
  const chinese = text.match(/北京时间[^。]*?为高峰时段[^。]*。/)?.[0]
  if (chinese !== undefined) {
    sentence = chinese
    if (!sentence.includes('周一至周五')) {
      throw new Error('pricing page peak-window sentence no longer names Monday to Friday')
    }
    for (const match of sentence.matchAll(/(\d{1,2})[:：](\d{2})\s*[-–—~～]\s*(\d{1,2})[:：](\d{2})/g)) {
      const start = Number(match[1]) * 60 + Number(match[2])
      const end = Number(match[3]) * 60 + Number(match[4])
      if (start < 0 || start >= 1440 || end <= 0 || end > 1440 || end <= start) {
        throw new Error('pricing page contains an invalid peak window: ' + match[0])
      }
      windows.push({ start, end })
    }
  } else {
    // The English page states the same windows in UTC. Convert to Beijing
    // time so both language editions yield the same schedule.
    sentence = text.match(/Peak hours[^.]*\bUTC\b[^.]*\./)?.[0] ?? ''
    if (!sentence.includes('UTC') || !/Monday (?:through|to) Friday/i.test(sentence)) {
      throw new Error('pricing page does not contain a recognizable peak-window sentence')
    }
    const raw = []
    for (const match of sentence.matchAll(/(\d{1,2}):(\d{2})\s*[-–—~～]\s*(\d{1,2}):(\d{2})/g)) {
      raw.push({ start: Number(match[1]) * 60 + Number(match[2]), end: Number(match[3]) * 60 + Number(match[4]) })
    }
    for (const window of raw) {
      let start = (window.start + 8 * 60) % 1440
      let end = (window.end + 8 * 60) % 1440
      if (end <= start) end += 1440
      if (end > 1440) end = 1440
      if (end > start) windows.push({ start, end })
    }
  }
  if (windows.length === 0) throw new Error('pricing page peak-window sentence has no clock ranges')
  windows.sort((a, b) => a.start - b.start)
  validateSchedule({
    peakWindows: windows,
    weekdays: [...WEEKDAYS],
    holidays: {},
  })
  return windows
}

function decodeHtml(text) {
  return text
    .replace(/&#x([0-9a-f]+);/gi, (_all, hex) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_all, digits) => String.fromCodePoint(Number(digits)))
    .replace(/&nbsp;/gi, ' ')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&')
}

function htmlToText(html) {
  return decodeHtml(String(html)
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim()
}

function isoDate(year, month, day) {
  const date = new Date(Date.UTC(year, month - 1, day))
  const check = date.toISOString().slice(0, 10)
  const expected = String(year) + '-' + String(month).padStart(2, '0') + '-' + String(day).padStart(2, '0')
  if (check !== expected) throw new Error('holiday notice has an invalid date: ' + expected)
  return check
}

/**
 * Extract every "M月D日（...）[至 [M月]D日（...）]放假" interval from a State
 * Council holiday notice. Workday adjustments ("上班") are deliberately not
 * matched: DeepSeek's pricing rule keeps weekends off-peak even when a
 * weekend is an adjusted workday.
 */
export function parseHolidayNotice(html, year) {
  if (!Number.isInteger(year) || year < 2000 || year > 2100) throw new TypeError('invalid holiday year')
  const text = htmlToText(html)
  if (!text.includes(String(year) + '年部分节假日安排')) {
    throw new Error('holiday page does not look like the ' + year + ' holiday notice')
  }

  const dates = []
  const seen = new Set()
  const pattern = /(\d{1,2})月(\d{1,2})日(?:\s*[（(][^）)]*[）)])?\s*(?:至\s*(?:(\d{1,2})月)?\s*(\d{1,2})日(?:\s*[（(][^）)]*[）)])?)?\s*放假/g
  for (const match of text.matchAll(pattern)) {
    const startMonth = Number(match[1])
    const startDay = Number(match[2])
    const endMonth = match[3] === undefined ? startMonth : Number(match[3])
    const endDay = match[4] === undefined ? startDay : Number(match[4])
    let current = Date.UTC(year, startMonth - 1, startDay)
    const end = Date.UTC(year, endMonth - 1, endDay)
    if (!Number.isFinite(current) || !Number.isFinite(end) || end < current) {
      throw new Error('holiday notice has an invalid range: ' + match[0])
    }
    let guard = 0
    while (current <= end) {
      const value = isoDate(year, new Date(current).getUTCMonth() + 1, new Date(current).getUTCDate())
      if (!seen.has(value)) {
        seen.add(value)
        dates.push(value)
      }
      current += DAY
      if (++guard > 40) throw new Error('holiday notice has an unexpectedly long range: ' + match[0])
    }
  }
  if (dates.length === 0) throw new Error('holiday notice has no holiday ranges')
  dates.sort()
  return dates
}

function decodeXml(text) {
  return decodeHtml(String(text).replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')).trim()
}

export async function discoverHolidayNoticeUrls(year, options = {}) {
  const fetchImpl = options.fetchImpl ?? fetch
  const query = SEARCH_URL + encodeURIComponent(String(year) + '年部分节假日安排的通知 site:gov.cn')
  const response = await fetchImpl(query, {
    headers: { 'user-agent': 'Mozilla/5.0 (turn-cost schedule refresh)' },
    signal: AbortSignal.timeout(options.timeoutMs ?? REQUEST_TIMEOUT_MS),
  })
  if (!response.ok) throw new Error('holiday notice search failed with HTTP ' + response.status)
  const xml = await response.text()
  const items = []
  for (const match of xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)) {
    const titleMatch = match[1].match(/<title>([\s\S]*?)<\/title>/i)
    const linkMatch = match[1].match(/<link>([\s\S]*?)<\/link>/i)
    if (!titleMatch || !linkMatch) continue
    items.push({ title: decodeXml(titleMatch[1]), link: decodeXml(linkMatch[1]) })
  }
  const wanted = String(year) + '年部分节假日安排的通知'
  const candidates = items
    .filter((item) => item.title.includes(wanted))
    .filter((item) => {
      try {
        const url = new URL(item.link)
        return /(^|\.)gov\.cn$/i.test(url.hostname) && (url.protocol === 'https:' || url.protocol === 'http:')
      } catch (_error) {
        return false
      }
    })
  if (candidates.length === 0) throw new Error('no gov.cn holiday notice found for ' + year)
  const rank = (item) => {
    let score = 0
    try {
      const url = new URL(item.link)
      if (url.hostname === 'www.gov.cn' || url.hostname === 'gov.cn') score -= 100
      if (url.pathname.includes('/zhengce/')) score -= 20
    } catch (_error) {
      score += 1000
    }
    if (item.title.includes('国务院办公厅')) score -= 10
    return score
  }
  return [...candidates].sort((a, b) => rank(a) - rank(b)).map((item) => item.link)
}

export async function discoverHolidayNoticeUrl(year, options = {}) {
  const urls = await discoverHolidayNoticeUrls(year, options)
  return urls[0]
}

export async function fetchHolidayNotice(year, options = {}) {
  const fetchImpl = options.fetchImpl ?? fetch
  const timeoutMs = options.timeoutMs ?? REQUEST_TIMEOUT_MS
  const urls = []
  if (options.existingUrl) urls.push(options.existingUrl)
  try {
    const discovered = await discoverHolidayNoticeUrls(year, { fetchImpl, timeoutMs })
    for (const url of discovered.slice(0, 2)) if (!urls.includes(url)) urls.push(url)
  } catch (error) {
    if (urls.length === 0) throw error
  }
  let lastError
  for (const url of urls) {
    try {
      const response = await fetchImpl(url, {
        headers: { 'user-agent': 'Mozilla/5.0 (turn-cost schedule refresh)' },
        signal: AbortSignal.timeout(timeoutMs),
      })
      if (!response.ok) throw new Error('HTTP ' + response.status)
      const dates = parseHolidayNotice(await response.text(), year)
      return { year, dates, url }
    } catch (error) {
      lastError = error
    }
  }
  throw lastError ?? new Error('could not fetch the holiday notice for ' + year)
}

export async function fetchOfficialSchedule(previous, options = {}) {
  const fetchImpl = options.fetchImpl ?? fetch
  const timeoutMs = options.timeoutMs ?? REQUEST_TIMEOUT_MS
  const now = options.now instanceof Date ? options.now : new Date()
  const base = validateSchedule(previous ?? bundledSchedule())
  const next = {
    ...base,
    peakWindows: base.peakWindows.map((window) => ({ ...window })),
    weekdays: [...base.weekdays],
    holidays: Object.fromEntries(Object.entries(base.holidays).map(([year, dates]) => [year, [...dates]])),
    sources: {
      ...(base.sources ?? {}),
      holidays: { ...((base.sources && base.sources.holidays) ?? {}) },
    },
  }
  const errors = []
  let updated = false

  for (const url of PRICING_URLS) {
    try {
      const response = await fetchImpl(url, {
        headers: { 'user-agent': 'Mozilla/5.0 (turn-cost schedule refresh)' },
        signal: AbortSignal.timeout(timeoutMs),
      })
      if (!response.ok) throw new Error('HTTP ' + response.status)
      const windows = parsePricingMarkdown(await response.text())
      next.peakWindows = windows
      next.weekdays = [...WEEKDAYS]
      next.timezone = TIMEZONE
      next.sources.pricing = url
      updated = true
      break
    } catch (error) {
      errors.push('pricing ' + url + ': ' + (error && error.message ? error.message : String(error)))
    }
  }

  const shanghaiYear = Number(new Intl.DateTimeFormat('en-US', {
    timeZone: TIMEZONE, year: 'numeric',
  }).format(now))
  for (const year of [shanghaiYear, shanghaiYear + 1]) {
    try {
      const result = await fetchHolidayNotice(year, {
        fetchImpl,
        timeoutMs,
        existingUrl: next.sources.holidays[String(year)],
      })
      next.holidays[String(year)] = result.dates
      next.sources.holidays[String(year)] = result.url
      updated = true
    } catch (error) {
      errors.push('holidays ' + year + ': ' + (error && error.message ? error.message : String(error)))
    }
  }

  if (updated) next.fetchedAt = now.toISOString()
  return { schedule: validateSchedule(next), updated, errors }
}
