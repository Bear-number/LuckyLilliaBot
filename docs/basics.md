# 插件基础与服务

## 插件基础

先了解插件如何挂载、何时获得服务，以及停用时怎样释放资源。

### 后端入口

后端支持 cordis 原生插件形状：命名导出的 `apply`、默认导出函数、带 `apply` 的对象，或 `Service` 子类。通常采用 [TypeScript 示例](getting-started.md#带配置和指令的示例)的命名导出：

| 导出 | 用途 |
|---|---|
| `name` | cordis 插件名称；WebUI 展示名由清单控制 |
| `inject` | 插件启动时必须就绪的服务 |
| `Config` | 运行时配置 Schema |
| `apply(ctx, config)` | 挂载逻辑，`config` 已补默认值并校验 |

`Context` 连接服务、事件和生命周期。通过自己的 `ctx` 注册的监听器、指令、子插件和资源，在插件卸载时会自动撤销。模块顶层应以声明为主，避免在 `import` 阶段建立连接或启动后台任务。

`ctx.use(plugin, config)` 用于挂载随当前插件生命周期管理的子插件。复用其他独立插件的能力时，通过服务注入访问其运行时服务，不要直接 `import` 入口去重复挂载；如需使用依赖插件在 `exports` 中公开的辅助模块或类型，先按[声明插件包依赖](#声明插件包依赖)声明后再导入。

### 声明服务依赖

例如要访问 `ctx.bots` 和 `ctx.std.http`，在后端入口声明：

```ts
export const inject = ['bots', 'std:http']
```

在 `package.json` 的 `llbot.service` 中填写相同的必需服务：

```json
{
  "llbot": {
    "service": {
      "required": ["bots", "std:http"],
      "optional": ["greetings"],
      "implements": []
    }
  }
}
```

`inject` 决定运行时等待哪些服务；清单中的 `required`、`optional`、`implements` 供 WebUI 在不执行代码的情况下展示依赖关系、定位提供者并提示冲突，需与 `inject` 保持一致。

可选能力使用局部 `ctx.inject(['服务名'], callback)` 挂载：服务就绪时执行回调，服务消失时自动清理。不要把可选服务放进顶层 `inject`，也不要将仅用于可选功能的插件写入 `llbot.dependencies`：

```ts
export function apply(ctx: Context) {
  ctx.inject(['ffmpeg'], (ctx) => {
    // 仅在 ffmpeg 服务可用时注册相关逻辑，服务停止时自动撤销
    ctx.command('media-info <path>', '查看媒体信息').action(async (_, file) => {
      const info = await ctx.ffmpeg.probe(file)
      return `${info.format} ${info.width}x${info.height}`
    })
  })
}
```

如果为可选插件的服务类型在 `peerDependencies` 中声明了该包，需同时在 `peerDependenciesMeta` 中标注 `optional: true`，避免市场安装器将其作为必需依赖装入 `node_modules`。

### 生命周期与清理

`inject` 中的服务全部就绪后宿主才会调用 `apply()`；依赖服务消失时插件会随之卸载，服务恢复后重新挂载。平台短暂离线仅表现为 `bot.status` 变化，不会重启通用插件。

通过 `ctx` 注册的事件、指令、定时器和子插件会自动清理，其他资源（文件监听、子进程、端口、WebSocket、需要取消的 `AbortController` 等）通过 `ctx.effect` 登记清理函数：

```ts
import { watch } from 'node:fs'
import type { Context } from '@luckylillia-dev/plugin-sdk'

export function watchFile(ctx: Context, filename: string) {
  ctx.effect(() => {
    const watcher = watch(filename, () => ctx.logger('my-plugin').info('文件已变化'))
    return () => watcher.close()
  })
}
```

`ctx.interval(task, delay)`、`ctx.timeout(task, delay)`、`ctx.throttle()` 和 `ctx.debounce()` 由 `std:timer` 服务提供，会随插件自动清理；使用时在 `inject` 中声明 `std:timer`。

> 新插件请统一使用 `std:http` 与 `std:timer`。宿主当前保留旧服务名 `http` / `timer` 的运行时兼容层（仅用于让既有插件平稳运行，启动时会输出弃用告警），计划在后续大版本移除。

**后端不要依赖 `apply` 的返回值做清理。** cordis 会对可构造函数采用构造调用，函数声明形式的 `apply` 返回值不会作为 disposer 执行。普通插件用 `ctx.effect`，`Service` 子类可在 `[Service.init]` 返回清理函数（前端 `WebUIPlugin` 支持直接返回 cleanup）。

停用、改配置和热重载都会重复触发挂载，不要把单次挂载的 `Context`、`Bot` 或连接缓存在无法清理的模块级单例中。

## 依赖与提供的服务

访问服务统一通过 `ctx`。内置服务的声明见[声明服务依赖](#声明服务依赖)；需要其他独立插件提供能力时，还要声明插件包关系。

| 你需要声明什么 | 放在哪里 |
|---|---|
| 运行时要等待的服务 | 后端 `inject`，清单 `llbot.service.required` |
| 必须安装的独立插件 | `llbot.dependencies`，填写包名和版本范围 |
| SDK 或插件 API 的兼容版本 | `peerDependencies` |
| 插件自己使用的普通 npm 库 | 包顶层 `dependencies` |

### 声明插件包依赖

依赖另一个外部插件时，在 `llbot.dependencies` 里写它的完整 npm 包名和 semver 版本范围。例如 `@luckylillia-dev/plugin-aiimgdetector` 需要 AI 服务插件 `@luckylillia-dev/plugin-aiprovider`：

```json
{
  "peerDependencies": {
    "@luckylillia-dev/plugin-sdk": "^1.0.0",
    "@luckylillia-dev/plugin-aiprovider": "^1.0.0"
  },
  "llbot": {
    "dependencies": {
      "@luckylillia-dev/plugin-aiprovider": "^1.0.0"
    },
    "service": { "required": ["bots", "ai", "std:http"] }
  }
}
```

`llbot.dependencies` 声明必需的独立插件依赖，字段只能填完整 npm 包名和 semver 范围（不接受 Git、路径、URL 或 npm 别名）。宿主按扫描到的插件包校验版本，缺包或不匹配时不启动消费方；内置服务（`bots`、`database` 等）则按[声明服务依赖](#声明服务依赖)声明。

消费方也可以直接 `import` `llbot.dependencies` 中声明插件通过 `exports` 公开的辅助子路径：宿主会将其解析到提供者已安装的同一份包实例（共享模块状态，不复制进消费方的 `node_modules`），并在提供者重载时自动刷新消费方。

市场如何解析和安装这些依赖，见[市场兼容性](publishing.md#市场兼容性)。

- **`peerDependencies`**：声明 SDK 与兼容的外部包版本。市场安装器会跳过宿主共享包和 `llbot.dependencies` 中的插件包，但**会安装其他非可选的 `peerDependencies`**；若只为可选插件的类型声明了 `peerDependencies`（未写入 `llbot.dependencies`），需同时添加 `"peerDependenciesMeta": { "<包名>": { "optional": true } }`。
- **顶层 `dependencies`**：声明插件自用的普通 npm 库，安装在插件自己的 `node_modules` 中，不要用它代替 `llbot.dependencies`。

### 提供服务

一个完整的服务插件入口：

```ts
import { Context, Service } from '@luckylillia-dev/plugin-sdk'

declare module 'cordis' {
  interface Context {
    greetings: Greetings
  }
}

export default class Greetings extends Service {
  constructor(ctx: Context) {
    super(ctx, 'greetings')
  }

  greet(name: string) {
    return '你好，' + name
  }
}
```

清单声明 `"implements": ["greetings"]`，可用 `"labels": { "greetings": "问候服务" }` 提供面向用户的名称。消费者导入对应类型后 `inject` `greetings`，调用 `ctx.greetings.greet('小明')`。

同一服务域不能注册同名服务。两个启用条目提供同名服务时，WebUI 提示冲突，后注册者可能失败。服务需要多实例时，应设计服务域或自己的实例 API，不能仅复制同名提供者。

### 读取最近的日志

宿主启动时就提供 `logs` 服务，不依赖 WebUI。它随 SDK `^1.3.0` 加入：把 `peerDependencies` 写成 `^1.3.0`，自带更早 SDK 的 Bot 会把插件标为「版本不兼容」而不加载。在 `inject` 中声明 `logs` 后，`ctx.logs.recent(query?)` 返回内存中最近的日志（最多 800 条），旧的在前；返回的是副本，修改不会影响宿主的缓存：

```ts
export const inject = ['commands', 'logs']

export function apply(ctx: Context) {
  ctx.command('近期错误', '最近 5 条错误日志', { authority: 'owner' }).action(() => {
    const records = ctx.logs.recent({ types: ['error'], limit: 5 })
    return records.map(record => `${record.dateTimeStr} ${record.content}`).join('\n') || '没有错误'
  })
}
```

| `query` 字段 | 作用 |
|---|---|
| `plugin` | 插件条目 id 或包名（内置插件为 `builtin:<名称>`），只保留该插件写的日志 |
| `types` | 只保留这些级别，如 `['warn', 'error']` |
| `since` | 只保留该时间戳（毫秒）之后的，不含等于 |
| `limit` | 最多返回多少条，保留最新的 |

每条记录（`LogRecord`）含 `timestamp`、`type`（级别）、`source`（`ctx.logger()` 的名称）、`plugin`（写这条日志的插件条目 `{ id, name, title }`，宿主自身的日志没有）、`content` 和 `dateTimeStr`。新日志还会触发 `llob/log` 事件，参数结构相同。日志可能含有其他插件或账号的信息，不要原样发到群聊或公开接口。

### 可选媒体转换

安装并启用 `@luckylillia-dev/plugin-ffmpeg` 后可通过 `ctx.ffmpeg` 调用媒体能力：`version()` / `silkVersion?.()`（插件 1.1+ 原生 SILK 能力）、`probe()` 读取媒体信息、`decodeAudio()` / `encodeAudio()` / `transcodeAudio()` 转换音频（1.1+ 支持 QQ/Skype SILK 解码）、`thumbnail()` 生成 PNG 封面，SDK 导出对应的 `FFmpegAPI`、`FFmpegAudioFormat` 和 `FFmpegMediaInfo` 类型。该插件非内置，仅部分功能需要时建议用局部 `ctx.inject(['ffmpeg'], ...)` 挂载，核心功能完全依赖时再写入顶层 `inject` 和 `llbot.dependencies`。

### 使用外部 AI 服务

AI 由独立插件提供。需要调用时安装服务提供者、声明插件包依赖和 `ai` 服务依赖，再通过 `ctx.ai` 使用；类型、依赖写法和调用示例见 [`@luckylillia-dev/plugin-aiprovider` 的说明](https://github.com/LuckyLilliaDev/lucky-lillia-plugin-aiprovider#readme)中的「给其他插件使用」。
