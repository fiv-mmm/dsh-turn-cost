import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'turn-cost', 'package.json'), 'utf8'));
assert.equal(manifest.name, '@local/dsh-turn-cost');
assert.equal(manifest.version, '1.1.0');
assert.equal(manifest.engines.dsh, '^0.4.0-rc.1');
const H = await import(pathToFileURL(root + '/turn-cost/index.js').href + '?t=' + Date.now());
const S = await import(pathToFileURL(root + '/turn-cost/schedule.js').href + '?t=' + Date.now());
const T = H.__test;
let definition;
vm.runInNewContext(fs.readFileSync(root + '/turn-cost/client.js', 'utf8'), { window: { __ModuleLoader__: { load(d) { definition = d } } } }, { filename: 'client.js' });
const React = { createElement: (type, props, ...children) => ({ type, props: props || {}, children: children.flat(Infinity) }), Fragment: Symbol('Fragment'), useState: (v) => [v, () => {}], useEffect() {}, useRef: (v) => ({ current: v }) };
const C = definition.factory(() => React).__test;
const utc = (y, m, d, h, min = 0) => Date.UTC(y, m - 1, d, h, min);
// ---- Holiday calendar ----
const activeSchedule = H.getActiveSchedule();
assert.equal(activeSchedule.holidays['2026'].length, 33);
assert.equal(activeSchedule.holidays['2027'].length, 29);
const at = (y, m, d, h, min = 0) => H.periodAt(utc(y, m, d, h - 8, min));
assert.equal(at(2026, 1, 1, 12), 'offPeak', 'New Year holiday Thursday noon');
assert.equal(at(2026, 1, 2, 10), 'offPeak');
assert.equal(at(2026, 1, 5, 10), 'peak');
assert.equal(at(2026, 2, 16, 10), 'offPeak', 'Spring Festival weekday');
assert.equal(at(2026, 2, 23, 10), 'offPeak', 'Spring Festival last day');
assert.equal(at(2026, 2, 24, 10), 'peak');
assert.equal(at(2026, 4, 6, 10), 'offPeak', 'Qingming Monday');
assert.equal(at(2026, 4, 7, 10), 'peak');
assert.equal(at(2026, 5, 1, 10), 'offPeak', 'Labour Day Friday');
assert.equal(at(2026, 5, 5, 10), 'offPeak');
assert.equal(at(2026, 5, 6, 10), 'peak');
assert.equal(at(2026, 6, 19, 10), 'offPeak', 'Dragon Boat Friday');
assert.equal(at(2026, 6, 22, 10), 'peak');
assert.equal(at(2026, 9, 25, 10), 'offPeak', 'Mid-Autumn Friday');
assert.equal(at(2026, 9, 28, 10), 'peak');
assert.equal(at(2026, 10, 1, 10), 'offPeak', 'National Day Thursday');
assert.equal(at(2026, 10, 7, 10), 'offPeak', 'National Day Wednesday');
assert.equal(at(2026, 10, 8, 10), 'peak');
assert.equal(at(2026, 5, 2, 10), 'offPeak', 'weekend');
assert.equal(at(2026, 12, 15, 10), 'peak', 'ordinary Tuesday morning');
assert.equal(at(2026, 12, 15, 12), 'offPeak');
assert.equal(at(2026, 12, 15, 14), 'peak');
assert.equal(at(2026, 12, 15, 18), 'offPeak');
assert.equal(at(2027, 1, 1, 10), 'offPeak', '2027 New Year holiday');
assert.equal(at(2027, 1, 4, 10), 'peak');
assert.equal(at(2027, 2, 8, 10), 'offPeak', '2027 Spring Festival');
assert.equal(at(2027, 2, 15, 10), 'peak');
assert.equal(at(2027, 4, 5, 10), 'offPeak', '2027 Qingming');
assert.equal(at(2027, 5, 4, 10), 'offPeak', '2027 Labour Day');
assert.equal(at(2027, 6, 9, 10), 'offPeak', '2027 Dragon Boat');
assert.equal(at(2027, 9, 15, 10), 'offPeak', '2027 Mid-Autumn');
assert.equal(at(2027, 10, 1, 10), 'offPeak', '2027 National Day');
assert.equal(at(2027, 10, 8, 10), 'peak');
assert.equal(C.hasHolidayCalendar(C.shanghaiParts(utc(2026, 5, 1, 2))), true);
assert.equal(C.hasHolidayCalendar(C.shanghaiParts(utc(2025, 5, 1, 2))), false);
// A schedule passed in at runtime changes the computation on both sides.
const customSchedule = {
  peakWindows: [{ start: 600, end: 660 }],
  weekdays: ['Tue'],
  holidays: { '2026': ['2026-12-15'] },
};
assert.equal(H.periodAt(utc(2026, 12, 15, 2), customSchedule), 'offPeak');
assert.equal(C.periodAt(utc(2026, 12, 15, 2), customSchedule), 'offPeak');
assert.equal(H.periodAt(utc(2026, 12, 22, 2), customSchedule), 'peak');
assert.equal(C.periodAt(utc(2026, 12, 22, 2), customSchedule), 'peak');
assert.equal(H.periodAt(utc(2026, 12, 21, 2), customSchedule), 'offPeak');
assert.equal(C.periodAt(utc(2026, 12, 21, 2), customSchedule), 'offPeak');
// Pricing-page parser accepts both language editions and yields Beijing minutes.
const zhPricing = '(2) 空闲时段价格为高峰时段价格的一半。北京时间周一至周五（不含中国法定节假日）9:00 - 12:00、14:00 - 18:00 为高峰时段；其余时段，包括周末及中国法定节假日全天均为空闲时段。';
const enPricing = '(2) Off-peak rates are half of the peak rates. Peak hours are 01:00 - 04:00 and 06:00 - 10:00 UTC, Monday through Friday, excluding Chinese public holidays. All other hours are off-peak, including weekends and Chinese public holidays in full.';
assert.equal(JSON.stringify(S.parsePricingMarkdown(zhPricing)), JSON.stringify([{ start: 540, end: 720 }, { start: 840, end: 1080 }]));
assert.equal(JSON.stringify(S.parsePricingMarkdown(enPricing)), JSON.stringify(S.parsePricingMarkdown(zhPricing)));
const notice = '<p>国务院办公厅关于2030年部分节假日安排的通知</p><p>一、元旦：1月1日（周二）至3日（周四）放假，共3天。1月5日（周六）上班。</p><p>二、劳动节：5月1日（周三）至5日（周日）放假调休，共5天。</p>';
const noticeDates = S.parseHolidayNotice(notice, 2030);
assert.ok(noticeDates.includes('2030-01-01'));
assert.ok(noticeDates.includes('2030-01-03'));
assert.ok(noticeDates.includes('2030-05-05'));
assert.ok(!noticeDates.includes('2030-01-05'));
// Host and client pricing parity across representative times/models.
for (const [ts, model, usage] of [
  [utc(2026, 12, 15, 2), 'deepseek-flash', { uncachedInputTokens: 750000, cacheReadTokens: 250000, cacheWriteTokens: 0, outputTokens: 12000 }],
  [utc(2026, 12, 15, 9), 'deepseek-v4-pro', { uncachedInputTokens: 1000, cacheReadTokens: 900000, cacheWriteTokens: 10, outputTokens: 5000 }],
  [utc(2026, 5, 1, 2), 'deepseek-v4-flash', { uncachedInputTokens: 1234567, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 76543 }],
  [utc(2026, 2, 16, 2), 'mystery-model', { uncachedInputTokens: 12, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 10 }],
]) {
  const cRate = C.resolveRate(model), hRate = H.resolveRate(model);
  const periodC = C.periodAt(ts), periodH = H.periodAt(ts);
  assert.equal(periodC, periodH);
  const a = C.computeCost(usage, cRate.rate, periodC).total, b = H.computeCost(usage, hRate.rate, periodH).total;
  assert.ok(Math.abs(a - b) < 1e-12, `parity ${a} ${b}`);
}
// ---- Fold synthetic events ----
let seq = 0;
const ev = (type, time, data = {}) => ({ type, time, seq: seq++, data });
function oneTurn(turn, model, usage, endTime, provider = 'deepseek-official') {
  const events = [
    ev('turn/start', endTime - 5000, { turn }),
    ev('step/start', endTime - 4000, { turn, step: 1 }),
    ev('assistant/message', endTime - 2000, {
      turn, step: 1, message: { source: { provider, model }, content: [] }, stream: [], usage,
    }),
    ev('step/end', endTime - 1000, { turn, step: 1 }),
    ev('turn/end', endTime, { turn, reason: { kind: 'completed' } }),
  ];
  return events;
}
const usage1 = { inputTokens: 1_000_000, outputTokens: 1_000_000, cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: 2_000_000 };
// Off-peak ordinary Tuesday 13:00 Shanghai.
let state = T.freshFold();
const t1 = utc(2026, 12, 15, 5, 0); // 13:00 CST
for (const e of oneTurn(1, 'deepseek-flash', usage1, t1)) state = T.foldTurnCost(state, e);
let view = T.viewOf(state);
assert.equal(view.pricedTurns, 1);
assert.equal(view.unpricedTurns, 0);
assert.ok(Math.abs(view.totalCostCny - 5) < 1e-12, '1M miss + 1M output = 5 CNY off-peak: ' + view.totalCostCny);
// Second turn: Pro at peak (Tuesday 10:00 Shanghai).
const t2 = utc(2026, 12, 15, 2, 0);
for (const e of oneTurn(2, 'deepseek-v4-pro', { inputTokens: 1_000_000, outputTokens: 1_000_000, cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: 2_000_000 }, t2)) state = T.foldTurnCost(state, e);
view = T.viewOf(state);
assert.equal(view.pricedTurns, 2);
assert.ok(Math.abs(view.totalCostCny - (5 + 36)) < 1e-12, 'second turn 9 + 27 = 36; got ' + view.totalCostCny);



// ---- Provisional value while a turn is still open ----
state = T.freshFold();
const openEvents = oneTurn(1, 'deepseek-flash', usage1, t1);
for (const e of openEvents.slice(0, 3)) state = T.foldTurnCost(state, e);
view = T.viewOf(state);
assert.equal(view.pricedTurns, 0);
assert.equal(view.unpricedTurns, 0);
assert.ok(Math.abs(view.totalCostCny - 5) < 1e-12, 'provisional open-turn view should show 5 CNY, got ' + view.totalCostCny);
for (const e of openEvents.slice(3)) state = T.foldTurnCost(state, e);
assert.ok(Math.abs(T.viewOf(state).totalCostCny - 5) < 1e-12);
assert.equal(T.viewOf(state).pricedTurns, 1);

// ---- Two attempts in one turn: failed attempt via stream usage + retry then message ----
state = T.freshFold();
const retryTurn = 7;
const rtStart = utc(2026, 12, 15, 5, 0);
const attemptUsage = { inputTokens: 500_000, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: 500_000 };
const messageUsage = { inputTokens: 0, outputTokens: 1_000_000, cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: 1_000_000 };
const retryEvents = [
  ev('turn/start', rtStart - 5000, { turn: retryTurn }),
  ev('step/start', rtStart - 4000, { turn: retryTurn, step: 1 }),
  ev('assistant/attempt', rtStart - 3000, { turn: retryTurn, step: 1, stream: [{ type: 'chunk', chunk: { type: 'usage', usage: attemptUsage } }] }),
  ev('llm/retry', rtStart - 2000, { turn: retryTurn, step: 1 }),
  ev('llm/retry-started', rtStart - 1500, { turn: retryTurn, step: 1 }),
  ev('assistant/message', rtStart - 500, { turn: retryTurn, step: 1, message: { source: { provider: 'deepseek-official', model: 'deepseek-flash' }, content: [] }, stream: [], usage: messageUsage }),
  ev('step/end', rtStart - 100, { turn: retryTurn, step: 1 }),
  ev('turn/end', rtStart, { turn: retryTurn, reason: { kind: 'completed' } }),
];
for (const e of retryEvents) state = T.foldTurnCost(state, e);
view = T.viewOf(state);
assert.ok(Math.abs(view.totalCostCny - 4.5) < 1e-12, '500k miss (0.5) + 1M out (4) = 4.5: ' + view.totalCostCny);
assert.equal(view.pricedTurns, 1);
assert.equal(view.unpricedTurns, 0);

// ---- Malformed turn is counted, does not poison later turns ----
state = T.freshFold();
const badTurn = [
  ev('turn/start', t1 - 3000, { turn: 1 }),
  ev('step/start', t1 - 2000, { turn: 1, step: 1 }),
  ev('assistant/message', t1 - 1000, { turn: 1, step: 1, message: { source: { provider: 'x', model: 'deepseek-flash' }, content: [] }, stream: [] }),
  ev('step/end', t1 - 500, { turn: 1, step: 1 }),
  ev('turn/end', t1, { turn: 1, reason: { kind: 'completed' } }),
];
for (const e of badTurn) state = T.foldTurnCost(state, e);
view = T.viewOf(state);
assert.equal(view.pricedTurns, 0);
assert.equal(view.unpricedTurns, 1);
assert.equal(view.totalCostCny, 0);
for (const e of oneTurn(2, 'deepseek-flash', usage1, t1 + 60000)) state = T.foldTurnCost(state, e);
view = T.viewOf(state);
assert.equal(view.pricedTurns, 1);
assert.equal(view.unpricedTurns, 1);
assert.ok(Math.abs(view.totalCostCny - 5) < 1e-12);

// ---- Unknown model uses Flash fallback rate and is counted ----
state = T.freshFold();
for (const e of oneTurn(1, 'mystery-model', usage1, t1)) state = T.foldTurnCost(state, e);
view = T.viewOf(state);
assert.ok(Math.abs(view.totalCostCny - 5) < 1e-12);
assert.equal(view.unknownModelTurns, 1);

// ---- State survives JSON checkpoint round-trip and schema checks ----
const round = JSON.parse(JSON.stringify(state));
const parsed = H.stateSchema.parse(round);
assert.deepEqual(T.viewOf(parsed), T.viewOf(state));
H.viewSchema.parse(T.viewOf(parsed));
assert.throws(() => H.stateSchema.parse({}));
assert.equal(T.foldTurnCost(state, { type: 'user/message', time: t1, data: {} }), state);

// ---- Recovered estimate: a retried attempt reported no usage ----
// This is the shape that used to leave the per-turn footer blank: the first
// assistant/attempt finishes with a transport error and no usage chunk, then
// the retry succeeds with a normal assistant/message usage.
state = T.freshFold();
const recTurn = 12;
const recAt = utc(2026, 12, 15, 2, 0); // Tue 10:00 Shanghai: peak
const successUsage = { inputTokens: 156, outputTokens: 163, cacheReadTokens: 18176, cacheWriteTokens: 0, totalTokens: 18495 };
const noUsageRetry = [
  ev('turn/start', recAt - 5000, { turn: recTurn }),
  ev('step/start', recAt - 4000, { turn: recTurn, step: 1 }),
  ev('assistant/attempt', recAt - 3500, {
    turn: recTurn, step: 1,
    stream: [{ type: 'chunk', chunk: { type: 'finish', reason: { kind: 'error', failure: { message: 'DeepSeek Messages transport failed', code: 'TRANSPORT' } } } }],
  }),
  ev('llm/retry', recAt - 3000, { turn: recTurn, step: 1 }),
  ev('llm/retry-started', recAt - 2500, { turn: recTurn, step: 1 }),
  ev('assistant/message', recAt - 500, {
    turn: recTurn, step: 1,
    message: { source: { provider: 'deepseek-account', model: 'deepseek-flash' }, content: [] },
    stream: [], usage: successUsage,
  }),
  ev('step/end', recAt - 100, { turn: recTurn, step: 1 }),
  ev('turn/end', recAt, { turn: recTurn, reason: { kind: 'completed' } }),
];
for (const e of noUsageRetry) state = T.foldTurnCost(state, e);
view = T.viewOf(state);
const expectedRecovered = (156 * 1 + 18176 * 0.02 + 163 * 4) * 2 / 1e6;
assert.equal(view.pricedTurns, 0, 'strict accounting stays unavailable');
assert.equal(view.unpricedTurns, 1);
assert.equal(view.estimatedTurns, 1);
assert.ok(Math.abs(view.totalCostCny - expectedRecovered) < 1e-12, 'recovered peak estimate: ' + view.totalCostCny);
assert.ok(view.unpricedUsage !== undefined && view.unpricedUsage[recTurn] !== undefined, 'recovered usage map should carry the turn');
assert.equal(view.unpricedUsage[recTurn].uncachedInputTokens, 156);
assert.equal(view.unpricedUsage[recTurn].cacheReadTokens, 18176);
assert.equal(view.unpricedUsage[recTurn].outputTokens, 163);
assert.deepEqual(JSON.parse(JSON.stringify(view.unpricedUsage[recTurn].routes)), [{ provider: 'deepseek-account', model: 'deepseek-flash' }]);
H.viewSchema.parse(view);
// A following exact turn still accounts normally while keeping the estimate.
for (const e of oneTurn(recTurn + 1, 'deepseek-flash', usage1, recAt + 60000)) state = T.foldTurnCost(state, e);
view = T.viewOf(state);
assert.equal(view.pricedTurns, 1);
assert.equal(view.unpricedTurns, 1);
assert.equal(view.estimatedTurns, 1);
// usage1 (1M miss + 1M output) at peak costs 10 CNY.
assert.ok(Math.abs(view.totalCostCny - (expectedRecovered + 10)) < 1e-12, 'estimate + exact: ' + view.totalCostCny);
// Survives JSON checkpoint round-trip and schema validation.
const recRound = JSON.parse(JSON.stringify(state));
const recParsed = H.stateSchema.parse(recRound);
assert.deepEqual(T.viewOf(recParsed), view);
// Without recoverable assistant/message usage the estimate is not fabricated.
state = T.freshFold();
for (const e of badTurn) state = T.foldTurnCost(state, e);
view = T.viewOf(state);
assert.equal(view.unpricedTurns, 1);
assert.ok((view.estimatedTurns || 0) === 0);
assert.ok(view.unpricedUsage === undefined);
console.log('HOST TESTS PASSED');
