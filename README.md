# ruiwchat

两位数房间号（00–99）的**双人聊天室**。用 Cloudflare Workers + Durable Object + WebSocket 实现，每个房间号对应一个独立的 Durable Object，房里最多 2 人。

现在**页面和 WebSocket 由同一个 Worker 提供**，一次部署全部上线，不用再单独放 Pages。

## 目录

```
public/index.html       前端页面（由 Worker 的静态资源托管）
worker/src/index.js     Worker：路由 /ws + Durable Object 房间逻辑
worker/wrangler.jsonc   部署配置
```

## 部署

```bash
cd worker
npx wrangler login      # 只需一次
npx wrangler deploy
```

部署完成后访问：

```
https://ruiwchat-ws.<你的-workers-子域>.workers.dev
```

打开即是聊天页，`/health` 返回健康状态，`/ws?room=00` 是 WebSocket 入口。

## 改域名

`public/index.html` 顶部：

```js
const WS_ORIGIN = "";
```

- 留空：页面和 Worker 同域，自动用当前域名（默认，推荐）。
- 填值：页面和 Worker 分开部署时，填 Worker 地址，例如 `https://ruiwchat-ws.ruiw28997.workers.dev`。

## 行为说明

- 房间号 `00`–`99`，共 100 个房间，每个房间最多 2 人，第 3 个人会收到 `4001 room full`。
- 有人加入 / 离开时双方会收到 `presence`，界面显示「对方在线 / 等待对方加入」。
- 对方不在时输入框会被锁住，避免消息发出去丢失。
- 心跳用 `__hb__ / __ok__`（平台自动应答，不唤醒 Durable Object），不会和你手打的聊天内容冲突。
- 限速：单连接每秒最多 5 条，超过断开（`4008`）。
- 单条消息最多 1000 字符。

## 已知限制

- **消息不持久化**：Durable Object 休眠或双方都断开后，聊天记录就没了。
- **房间号可枚举**：任何人顺序试 `00`–`99` 都能进别人的房间。别用它传敏感内容；需要私密性就改成 4–6 位房间号或加口令。
- 免费计划即可运行（Durable Object 使用 SQLite 存储类）。
