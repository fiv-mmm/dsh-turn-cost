# 轮次费用 / Turn cost

本地 DSH 插件 `@local/dsh-turn-cost`，版本 `1.1.0`，适配 DSH `^0.4.0-rc.1`
（当前验证版本 `0.4.0-rc.1`）。

- 每个已完成的轮次末尾显示本轮估算费用；点击可展开时段、缓存命中率、
  未缓存输入、缓存读取、缓存写入、输出、推理 token 和所用模型。
- 输入框下方显示本会话累计（包含所有层级的子代理会话），悬停可看到主会话
  与子代理的拆分。
- Host 端注册了 `localTurnCost` 会话投影：按**每轮结束时刻的峰谷时段**和
  **该轮首条路由的模型**逐轮计价后累加。尚未结束的本轮按最近一次事件时间
  预估，轮次结束时定稿。累计投影不随刷新或分页丢失。
- 价目按 DeepSeek 公开列表价（人民币 / 百万 token）：`deepseek-flash` 与
  `deepseek-v4-flash` 使用 Flash 价，`deepseek-v4-pro` 使用 Pro 价；未收录的
  模型暂按 Flash 价估算并在明细中提示。
- 峰谷规则自动同步：Host 启动后会读取缓存并在过期（24 小时）时从
  [DeepSeek 定价页](https://api-docs.deepseek.com/zh-cn/quick_start/pricing.md)
  解析高峰时间窗口，并从中国政府网的年度节假日通知解析放假日期（用搜索引擎
  定位该年度的 gov.cn 通知，数据本身取自 gov.cn）。当前已带 2026、2027
  年节假日快照，离线或源站暂时不可达时继续使用上次成功的数据。
- 时段固定按 `Asia/Shanghai`：周一至周五 09:00–12:00、14:00–18:00 为高峰，
  其余为空闲；高峰价为空闲价的 2 倍。周末与法定节假日全天空闲；调休补班的
  周末按 DeepSeek 定价页口径仍算空闲。不在已同步节假日表内的日期会提示未按
  法定节假日调整。
- 若 Host 投影暂时不可用或某一轮缺少精确用量，会话累计会回退到按累计
  `tokenUsage` 投影、Flash 价与当前时段的估算，并在提示文字中说明。
- 轮次恢复：若某一轮因某次尝试未上报 usage（例如传输失败后自动重试成功）
  而拿不到精确的 `turn-tail.tokenUsage`，Host 会把该轮成功落盘的
  `assistant/message` usage 与路由保留在投影的 `unpricedUsage` 中，精确性
  仍计为“未精确计价”，但该轮仍按自己的结束时段与模型估算并**照常显示轮尾**
  （明细中注明是按成功步骤估算）。会话累计在全部未精确轮次都有恢复值时
  使用逐轮累计，否则才回退到整会话的 `tokenUsage` 估算。
- `index.js` 是 Host 投影，`schedule.js` 是官方时段/节假日同步器，
  `schedule-fallback.json` 是随插件携带的快照，`client.js` 是客户端界面。
- 手动立即刷新可运行仓库根的 `node scripts/update-schedule.mjs`；运行时缓存
  位于 `$DSH_HOME/cache/turn-cost-schedule.json`。
