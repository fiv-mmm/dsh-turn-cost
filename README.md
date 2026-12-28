# dsh-turn-cost

DeepSeek Harness（DSH）本地插件：在每轮回复末尾显示本轮估算费用，并在输入框下方显示本会话累计（含子代理）。按 DeepSeek 公开价目（人民币）估算；峰谷窗口从 DeepSeek 官方定价页解析，节假日日期从中国政府网年度通知解析并缓存，离线时使用随包快照。

如果某轮因自动重试中的失败尝试未上报 usage 而拿不到精确 `tokenUsage`，插件会用成功落盘的 `assistant/message` usage 估算，并在明细中标注“按成功步骤估算”。

插件版本 `1.1.0`，适配 DSH `^0.4.0-rc.1`（当前验证版本 `0.4.0-rc.1`）。

## 安装

1. 克隆或下载本仓库到本地固定目录。
2. 打开 DeepSeek Harness，进入 **Plugins / 插件** 页面。
3. 点击 **Add plugin / 添加插件**，选择仓库内的 `turn-cost` 文件夹（包含 `package.json` 的目录）。
4. 确认插件已启用；如果未生效，重启 DSH。
5. 完成一轮对话，检查回复末尾的「本轮 ¥…」和输入框下方的「本会话累计 ¥…」。

安装后不要移动或删除该插件目录，否则需要重新添加。

## 测试与维护

```powershell
node tests/turn-cost-host.test.mjs
node tests/turn-cost-client.test.cjs
node scripts/update-schedule.mjs
```

若系统 PATH 没有 Node，可使用 DSH 运行时自带的 Node。
