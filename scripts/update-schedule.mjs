import { loadSchedule, saveSchedule, fetchOfficialSchedule, isScheduleStale } from '../turn-cost/schedule.js'

const now = new Date()
const previous = loadSchedule()
console.log('cached fetchedAt:', previous.fetchedAt, 'stale:', isScheduleStale(previous, now.getTime()))
try {
  const result = await fetchOfficialSchedule(previous, { now, timeoutMs: 30000 })
  console.log('updated:', result.updated)
  for (const error of result.errors) console.log('warning:', error)
  if (result.updated) {
    const target = saveSchedule(result.schedule)
    console.log('saved:', target)
    console.log('pricing source:', result.schedule.sources.pricing)
    console.log('holiday sources:', result.schedule.sources.holidays)
  } else {
    console.log('no source updated; kept previous schedule')
  }
} catch (error) {
  console.error(error)
  process.exitCode = 1
}
