# 配置、数据与 HTTP

## 配置与数据

配置由用户编辑；文件和数据表用于插件运行时保存数据。根据需要选择对应入口，并留意多个插件条目之间的共享规则。

### 配置

导出 `Config: Schema<Config>` 同时获得启动校验和 WebUI 表单。`description` 作为字段标题，没写时显示字段名。用户保存前，宿主校验完整生效值；失败时错误显示在字段旁，正在运行的实例保留旧配置。

配置变化后宿主会自动撤销旧挂载并以新配置重启。其他 Standard Schema 实现（例如 `zod`）同样支持校验，但在 WebUI 中以 JSON 编辑器展示。

#### 表单控件

表中省略 `Schema.` 前缀，例如 `string()` 实际写作 `Schema.string()`。

| 写法 | 表单控件 |
|---|---|
| `string()`；`.role('secret')` / `.role('textarea', { rows: [2, 4] })` / `.pattern(re)` | 输入框 / 密码框 / 多行 / 实时正则校验 |
| `number()` / `natural()`；`.min()` `.max()` `.step()` | 数字框；同时指定 `min`、`max` 和 `.role('slider')` 时为滑块 |
| `natural().role('ms')` | 数字 + 单位（毫秒 / 秒 / 分钟 / 小时 / 天），存毫秒 |
| `percent()` | `0`–`1` 滑块，显示百分比 |
| `boolean()` | 开关 |
| `union([const('a').description('甲'), 'b'])` | 下拉；`.role('radio')` 为单选 |
| `union([const(false), object({...})])` | 开关，打开后展开对象 |
| 各分支都是带同一个 `const` 键的 `object` | 顶部切换按钮 + 选中分支的字段 |
| `array(X)`；`array(object({...})).role('table')`；`array(union([const...]))` | 可增删排序的列表 / 表格 / 多选 |
| `dict(X)`、`dict(X, union([...]))` | 键值对列表（第二个参数限定可选的键） |
| `object()`（嵌套）、`intersect([object, object])`、`.collapse()` | 分组框，`collapse` 默认折叠 |
| `tuple()`、`bitset()` | 定长一行 / 多选 |
| `string().role('host')` | 监听地址：本机地址下拉，或手填 |
| `.role('xxx')`，且有插件用 `ctx.field('xxx', ...)` 注册了控件 | 该自定义控件，见[自定义配置与字段](webui.md#自定义配置与字段)（内置 `ms` / `table` / `radio` / `checkbox` / `secret` / `slider` / `textarea` / `host` 不能覆盖） |
| 其他（`any`、`is(...)`、无法判断的 `union`） | JSON 编辑框 |

`hidden` 字段不显示，但已有值仍保存、生效；`deprecated`、`experimental` 显示标签。

#### 密钥与保存语义

`role('secret')` 的已保存值在 WebUI 中会打码返回，原掩码或留空提交都保留旧值，删除时需点击「清空」再保存（数组中的密钥同理）。后端 `config` 收到的是明文密钥，界面脱敏不涉及磁盘加密。

配置存于当前 Bot 实例的 `plugins.json`，只记录相对默认值的差异。嵌套 `object` 逐字段比较，`array`、`dict`、`union` 和标量整体比较；升级后新的默认值会影响没有显式覆盖的字段。

**插件配置以条目为单位，不随消息的 Bot 自动切换。** 一个条目可处理多个 Bot，需要分账号行为时，使用生效范围或在配置中按 `sid` 区分。多个条目有独立配置，但文件目录的共享规则不同，见[多实例](#多实例)。

### 数据目录

`ctx.storage` 为当前插件提供数据目录，首次调用时创建，不需要等待 Bot 上线：

```ts
const shared = await ctx.storage.dir()
const sameShared = await ctx.storage.dir('global')
const crossInstance = await ctx.storage.dir('host')
const perBot = await ctx.storage.dir('bot', session.bot)
const explicit = await ctx.storage.dir('bot', 'qq:100001')
```

| 调用 | 实际路径 |
|---|---|
| `dir()`、`dir('global')` | `data/instances/<实例名>/plugin-data/<包键>/shared/`（当前 Bot 实例内独占） |
| `dir('host')` | `data/plugin-data/<包键>/`（同一 `data/` 下跨实例共享，仍按插件包隔离；需要 SDK `^1.1.0` 类型） |
| `dir('bot', bot或sid)` | `data/instances/<实例名>/plugin-data/<包键>/bots/<平台>+<selfId>/` |

`global` 表示当前 Bot 实例内该插件的共享目录；`host` 表示同一宿主 `data/` 下所有实例共用的插件目录，适合跨实例凭证、按账号分库的协议数据或大型共享缓存（避免把文件散落到根目录 `data/`）。包名中的 `/` 替换成 `+`，例如 `@scope/foo` 对应 `@scope+foo`。

同包的多个插件条目共用上述目录，不自动按条目 ID 分区；多条目写同一文件时需自行处理并发。卸载插件会保留数据目录。

`dir('bot', sid)` 接受尚未注册的 `sid`，不依赖登录状态。官方机器人的群聊、单聊和频道共用同一 `qq:<AppID>` 目录；需要按会话分区时可结合 `channelId`。

> **旧 NT 插件数据兼容：** 对 `ntqq:<QQ号>` 优先使用 `bots/ntqq+<QQ号>/`，不存在时依次沿用 `bots/luckylillia+<QQ号>/` 和 `<包键>/<QQ号>/`（旧 `luckylillia:` 入参同样归一），始终以返回路径为准即可。

`ctx.baseUrl` 指向共享目录的 `file:` URL，供按 URL 解析相对路径的生态插件使用，应在 `apply` 或构造阶段读取。`ctx.storage` 按定义代码的插件定位，在服务方法中调用也不会误用调用方的数据目录。

### 数据库

声明 `database` 服务依赖后，通过 `ctx.model` 定义数据表，通过 `ctx.database` 读写。数据位于当前 Bot 实例的 `database.db`，所有 Bot 共用，不依赖登录。插件使用自己的表名前缀和显式身份键；NT 协议内部消息库不属于该公共服务。

下面保存每个 Bot 上每个用户的偏好：

```ts
import { Context, h } from '@luckylillia-dev/plugin-sdk'

declare module '@cordisjs/database' {
  interface Tables {
    my_plugin_preferences: { key: string; value: string }
  }
}

export const inject = ['commands', 'database']

export function apply(ctx: Context) {
  ctx.model.extend('my_plugin_preferences', {
    key: 'string',
    value: 'string',
  }, { primary: 'key' })

  ctx.command('记住 <value:text>', '保存自己的偏好')
    .action(async ({ session }, value: string) => {
      if (!session.userId) return
      const key = JSON.stringify([session.bot.sid, session.userId])
      await ctx.database.upsert('my_plugin_preferences', [{ key, value }])
      return h.text('已保存')
    })

  ctx.command('回忆', '读取自己的偏好').action(async ({ session }) => {
    if (!session.userId) return
    const key = JSON.stringify([session.bot.sid, session.userId])
    const [row] = await ctx.database.get('my_plugin_preferences', { key })
    return h.text(row?.value ?? '还没有保存')
  })
}
```

常用操作为 `get`/`create`/`set`/`upsert`/`remove`。SDK 导出数据库类型，表定义合并到 `@cordisjs/database`（开发依赖需安装对应类型）。

### 多实例

| 层次 | 隔离内容 |
|---|---|
| 宿主全局（`data/`） | `manager.json`、`webui_token.txt`、`plugins/`（共享插件包）、`plugin-data/<包键>/`（`ctx.storage.dir('host')` 跨实例插件数据）、`logs/`、`state/` |
| Bot 实例（`data/instances/<实例名>/`） | `settings.json`、`plugins.json`、`database.db`、`plugin-data/<包键>/`（`global` / `bot`），每个实例由独立子进程运行 |
| 同一 Bot 实例内的插件条目 | 启停、配置、生效范围、排序和运行状态 |

默认通过管理器（`llbot-manager.js`）在同一进程树内统一拉起和管理所有实例：

- **统一网关与登录**：所有实例共用同一个 WebUI 网关端口（存于 `data/manager.json`，可用 `--webui-port` 或 `LLBOT_WEBUI_PORT` 覆盖）和同一套登录密码（`data/webui_token.txt`）。
- **路径与切换**：访问根路径 `/` 会自动进入当前实例（挂载在 `/i/<实例名>/`），通过侧边栏内置的「实例管理」页统一切换、新建、启停、查看终端日志和配置自启。
- **启动参数**：`--instance <名字>` 指定本次启动时附带拉起并接收单实例参数（如 `--ntqq-account`、`--plugin`）的目标实例；使用 `--no-manager` 或 `--no-supervisor` 时退回单进程单实例模式。

同一第三方插件包可添加多个条目，分别处理不同 Bot 或群；这些条目共享代码与数据目录，注册同名服务、监听同一端口或读写同一文件时需自行避免冲突。前端包级 hook 默认面向第一个条目，详见[页面与入口](webui.md#页面与入口)。不同 Bot 实例各自开放的协议端口（OneBot 11 / Milky / Satori 等）同样需要错开。

## HTTP 与代理

声明 `std:http` 服务依赖后，通过 `ctx.std.http` 使用 [@cordisjs/http](https://github.com/cordiverse/cordis) 发送请求。内置「代理」插件会自动为 `ctx.std.http` 应用代理规则；全局 `fetch` 不走这些规则。

```ts
import { Context, h } from '@luckylillia-dev/plugin-sdk'

export const inject = ['commands', 'std:http']

export function apply(ctx: Context) {
  const api = ctx.std.http.extend({
    baseUrl: 'https://api.example.com/v1/',
    timeout: 10_000,
    headers: { accept: 'application/json' },
  })
  ctx.command('天气 <city>', '查询天气').action(async (_, city: string) => {
    const data = await api.get<{ text: string }>('weather', { params: { city } })
    return h.text(data.text)
  })
}
```

| 方法（在 `ctx.std.http` 或 `api` 上调用） | 行为 |
|---|---|
| `get/delete(url, config?)` | 解析后的响应内容 |
| `post/put/patch(url, data?, config?)` | 对象、数组按 JSON 发送，返回解析结果 |
| `head(url, config?)` | `Headers` |
| `(url, config?)` | 直接调用服务，返回原始 `Response`，适合流和自定义处理 |
| `extend(config)` | 继承当前设置的新客户端，headers 合并 |
| `ws(url, config?)` | 随上下文清理的 WebSocket 连接 |

默认按 `Content-Type` 解析 JSON、文本或字节；`responseType` 可指定 `json`/`text`/`arraybuffer`/`blob`/`formdata`/`stream`/`headers`/`event-stream`。请求参数支持 `method`、`params`、`data`、`signal`、`redirect`、`timeout` 等；相对地址按 `baseUrl` 解析。直接调用服务也支持 `data:` 与 `file:` 地址。

除直接调用返回原始 `Response` 外，`get/post/put/patch/delete/head` 遇到状态码 ≥ 400 会抛出 `HttpError`（`code: 'STATUS_ERROR'`，`response` 为原始 `Response`）；超时抛出 `code: 'TIMEOUT'` 的 `HttpError`；网络失败时 `HttpError` 的 `message` 为 `fetch <url> failed`，具体原因（如 `ECONNREFUSED`、`ENOTFOUND`）在 `cause` 链中。SDK 导出 `HttpError` 类型，`@cordisjs/http` 提供 `HttpError.is(error)`。

`proxyAgent: ''` 表示直连，传入 HTTP(S) 或 SOCKS5 地址可覆盖默认代理（单次配置或 `extend()`）；`noProxy` 可列出绕过代理的主机（如 `localhost`、`.example.com`、`127.0.0.1:8080`、`*`）。停用内置「代理」插件时，未指定 `proxyAgent` 的请求全部直连；原生自行联网的客户端如需要代理，请读取插件自己的代理配置。

需要按请求调整原始请求或响应时，监听 `http/fetch` 事件（waterfall，可修改 `init`、`config` 后调用 `next()`）；全局 `fetch()` 不经过该事件。
