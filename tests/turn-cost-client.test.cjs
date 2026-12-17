const fs = require('fs');
const vm = require('vm');
const assert = require('node:assert/strict');
const root = require('node:path').resolve(__dirname, '..');
const code = fs.readFileSync(root + '/turn-cost/client.js', 'utf8');
function load(open) {
  let definition;
  const sandbox = { window: { __ModuleLoader__: { load(d) { definition = d } } } };
  vm.runInNewContext(code, sandbox, { filename: 'client.js' });
  const React = {
    createElement(type, props, ...children) { return { type, props: props || {}, children: children.flat(Infinity) } },
    Fragment: Symbol('Fragment'),
    useState(initial) { return [open === undefined ? initial : open, () => {}] },
    useEffect() {},
    useRef(initial) { return { current: initial } },
  };
  const mod = definition.factory(() => React);
  return mod.__test;
}
function stringify(tree) { return JSON.stringify(tree, (key, value) => typeof value === 'function' ? `[fn ${value.name}]` : value); }
const T = load();
const t = (key, vars) => {
  let s = T.DICTS.zh[key] ?? key;
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.split('{' + k + '}').join(String(v));
  return s;
};
const time = Date.UTC(2026, 11, 14, 6, 30); // Mon 14:30 Shanghai: peak
const usage = {
  uncachedInputTokens: 1_000_000, outputTokens: 1_000_000, cacheReadTokens: 1_000_000,
  cacheWriteTokens: 0, reasoningTokens: 100, routes: [{ provider: 'deepseek-official', model: 'deepseek-flash' }],
};
const turn = { data: { get(key) { return key === 'turn-tail' ? { time, tokenUsage: usage } : undefined } } };
const closed = stringify(T.TurnCostView({ turn, t }));
assert.ok(closed.includes('dstc-summary'));
assert.ok(closed.includes('本轮'));
assert.ok(closed.includes('¥'));
assert.ok(!closed.includes('dstc-panel'));
const expected = T.formatCost(T.computeCost(usage, T.resolveRate('deepseek-flash').rate, 'peak').total);
assert.ok(closed.includes(expected), 'expected cost ' + expected + ' in ' + closed.slice(0, 500));
assert.ok(closed.includes('高峰'));
assert.ok(closed.includes('缓存命中 50.0%'));
const openTree = load(true).TurnCostView({ turn, t });
const open = stringify(openTree);
assert.ok(open.includes('dstc-panel'));
assert.ok(open.includes('未缓存输入'));
assert.ok(open.includes('缓存读取'));
assert.ok(open.includes('其中推理'));
assert.ok(open.includes('模型'));
assert.ok(open.includes('按 DeepSeek 公开价目估算'));
assert.ok(open.includes('1,000,000'));
// Warning notes for a multi-route, uncached, unknown model turn.
const oddUsage = { uncachedInputTokens: 10, outputTokens: 5, routes: [{ provider: 'x', model: 'mystery' }, { provider: 'x', model: 'other' }] };
const oddTurn = { data: { get() { return { time, tokenUsage: oddUsage } } } };
const odd = stringify(load(true).TurnCostView({ turn: oddTurn, t }));
assert.ok(odd.includes('本轮经过多个路由，金额按第一条路由估算。'));
assert.ok(odd.includes('价目表未收录该模型，暂按 deepseek-flash 价估算。'));
assert.ok(odd.includes('本轮未上报缓存读取量，金额可能偏低。'));
assert.equal(T.TurnCostView({ turn: { data: { get: () => undefined } }, t }), null);
// Session summary: main session plus one descendant subagent.
const mainUsage = { uncachedInputTokens: 1_000_000, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 0 };
const subUsage = { uncachedInputTokens: 1_000_000, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 0 };
const listState = { byId: { root: { id: 'root', origin: 'user' }, child: { id: 'child', origin: 'subagent', parentId: 'root' } }, projectionsBySession: {} };
const summaryProps = {
  sessionId: 'root', t,
  useProjection: (key) => key === 'tokenUsage' ? mainUsage : undefined,
  useSessions: (selector) => selector(listState),
};
const summary = stringify(T.TurnCostSummary(summaryProps));
assert.ok(summary.includes('本会话累计'));
assert.ok(summary.includes('1 个子代理'));
assert.ok(summary.includes('主会话'));
assert.ok(summary.includes('按 Flash 价与当前时段估算'));
const zero = { uncachedInputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 0 };
assert.equal(T.TurnCostSummary({ ...summaryProps, useProjection: () => zero }), null);
assert.equal(T.TurnCostSummary({ ...summaryProps, useProjection: () => undefined }), null);
// Catalog-only child projection: main + descendant usage are both counted.
const catState = { byId: { root: { id: 'root' } }, projectionsBySession: { root: { values: { subagentCatalog: [{ id: 'child' }] } }, child: { values: { tokenUsage: subUsage } } } };
const catSummary = stringify(T.TurnCostSummary({ ...summaryProps, useSessions: (selector) => selector(catState) }));
assert.ok(catSummary.includes('1 个子代理'));
assert.ok(catSummary.includes('¥2.00'));
console.log('RENDER TESTS PASSED');

// ---- Host projection (localTurnCost) exact path ----
const exactMainUsage = { uncachedInputTokens: 1_000_000, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 0 };
const exactMainView = { totalCostCny: 2.5, pricedTurns: 2, unpricedTurns: 0, unknownModelTurns: 0 };
const exactChildView = { totalCostCny: 0.5, pricedTurns: 1, unpricedTurns: 0, unknownModelTurns: 0 };
const exactList = {
  byId: { root: { id: 'root', origin: 'user' }, child: { id: 'child', origin: 'subagent', parentId: 'root' } },
  projectionsBySession: { child: { values: { tokenUsage: { uncachedInputTokens: 1_000_000, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 0 }, localTurnCost: exactChildView } } },
};
const exact = stringify(T.TurnCostSummary({
  sessionId: 'root', t,
  useProjection: (key) => key === 'tokenUsage' ? exactMainUsage : key === 'localTurnCost' ? exactMainView : undefined,
  useSessions: (selector) => selector(exactList),
}));
assert.ok(exact.includes('¥3.00'), exact);
assert.ok(exact.includes('按每轮实际时段与模型逐笔累加'), exact);
assert.ok(exact.includes('主会话 ¥2.50'), exact);
assert.ok(exact.includes('子代理（1）¥0.50'), exact);
// An unpriced child forces the Flash/current-period fallback estimate.
const badChildList = {
  byId: exactList.byId,
  projectionsBySession: { child: { values: { tokenUsage: exactMainUsage, localTurnCost: { totalCostCny: 0.5, pricedTurns: 0, unpricedTurns: 1, unknownModelTurns: 0 } } } },
};
const fallback = stringify(T.TurnCostSummary({
  sessionId: 'root', t,
  useProjection: (key) => key === 'tokenUsage' ? exactMainUsage : key === 'localTurnCost' ? exactMainView : undefined,
  useSessions: (selector) => selector(badChildList),
}));
assert.ok(fallback.includes('按 Flash 价与当前时段估算'), fallback);
assert.ok(!fallback.includes('¥3.00'), fallback);
console.log('EXACT TESTS PASSED');


// ---- The client per-turn view uses the synced schedule carried by the projection ----
const customSchedule = { peakWindows: [{ start: 600, end: 630 }], weekdays: ['Mon'], holidays: { '2026': [] } };
const customView = load(true).TurnCostView({
  turn, t,
  useProjection: (key) => key === 'localTurnCost' ? { schedule: customSchedule } : undefined,
});
const customText = stringify(customView);
assert.ok(customText.includes('空闲'), customText);
assert.ok(!customText.includes('高峰'), customText);
console.log('SCHEDULE-UX TESTS PASSED');

// ---- Recovered per-turn footer when the exact tokenUsage is unavailable ----
// The exact TurnTokenUsage is absent after a retry whose failed attempt
// reported no usage. The settled assistant-step data still carries usage.
const recoveredTime = Date.UTC(2026, 11, 15, 2, 0); // Tue 10:00 Shanghai: peak
const rawStep1 = { inputTokens: 1000, outputTokens: 300, cacheReadTokens: 2000, cacheWriteTokens: 0, totalTokens: 3300 };
const rawStep2 = { inputTokens: 200, outputTokens: 100, cacheReadTokens: 4000, cacheWriteTokens: 0, totalTokens: 4300 };
const stepData = (usage, model) => ({
  data: {
    get(key) {
      if (key !== 'assistant-step') return undefined;
      return { usage, finalNode: model ? { providerMetadata: { provider: 'deepseek-account', model } } : {} };
    },
  },
});
const recoveredTurn = {
  turn: 9,
  data: { get(key) { return key === 'turn-tail' ? { time: recoveredTime } : undefined; } },
  steps: [stepData(rawStep1, 'deepseek-flash'), stepData(rawStep2, 'deepseek-flash')],
};
const recoveredTree = load(true).TurnCostView({ turn: recoveredTurn, t });
const recoveredText = stringify(recoveredTree);
assert.ok(recoveredText.includes('dstc-summary'), 'recovered footer should render: ' + recoveredText.slice(0, 400));
assert.ok(recoveredText.includes('¥0.0058'), 'expected aggregated peak cost: ' + recoveredText.slice(0, 600));
assert.ok(recoveredText.includes('缓存命中 83.3%'), recoveredText.slice(0, 600));
assert.ok(recoveredText.includes('按成功步骤的用量估算'), 'estimate note should appear');
assert.ok(recoveredText.includes('deepseek-flash'), 'model metadata from finalNode should be used');
assert.ok(!recoveredText.includes('价目表未收录'), 'known flash model must not be flagged unknown');
assert.ok(!recoveredText.includes('本轮未上报缓存读取量'), 'cache read is present');
// A recovered footer without any model metadata still renders with a clear note.
const noMetaTurn = {
  turn: 10,
  data: { get(key) { return key === 'turn-tail' ? { time: recoveredTime } : undefined; } },
  steps: [stepData(rawStep1)],
};
const noMetaText = stringify(load(true).TurnCostView({ turn: noMetaTurn, t }));
assert.ok(noMetaText.includes('本轮未记录模型'), 'missing-model note expected: ' + noMetaText.slice(0, 600));
assert.ok(noMetaText.includes('本轮有尝试未上报用量'), 'estimate note expected');
// Host-provided recovered usage wins over client-side step aggregation.
const hostRecovered = {
  uncachedInputTokens: 1_000_000, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0,
  routes: [{ provider: 'deepseek-account', model: 'deepseek-v4-pro' }],
};
const hostRecoveredView = load(true).TurnCostView({
  turn: recoveredTurn, t,
  useProjection: (key) => key === 'localTurnCost'
    ? { schedule: undefined, unpricedUsage: { 9: hostRecovered } }
    : undefined,
});
const hostRecoveredText = stringify(hostRecoveredView);
assert.ok(hostRecoveredText.includes('¥9.00'), 'pro model peak price expected: ' + hostRecoveredText.slice(0, 600));
assert.ok(hostRecoveredText.includes('deepseek-v4-pro'), 'host route should be shown');
// Session total: a view whose unpriced turns are all recovered estimates is usable.
const estimatedMainView = {
  totalCostCny: 1.25, pricedTurns: 1, unpricedTurns: 1, estimatedTurns: 1, unknownModelTurns: 0,
  unpricedUsage: { 9: hostRecovered },
};
const estimatedSummary = stringify(T.TurnCostSummary({
  ...summaryProps,
  useProjection: (key) => key === 'tokenUsage' ? mainUsage
    : key === 'localTurnCost' ? estimatedMainView : undefined,
}));
assert.ok(estimatedSummary.includes('¥1.25'), estimatedSummary);
assert.ok(estimatedSummary.includes('含按成功步骤用量估算的轮次'), estimatedSummary);
console.log('RECOVERED TURN TESTS PASSED');
