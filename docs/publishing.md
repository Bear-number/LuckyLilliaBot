# 打包与发布

先检查包清单和产物，再发布到 npm，并按需要登记到插件市场。

## 包结构

一个插件包同时包含清单、后端产物，以及可选的 WebUI 和介绍素材：

```text
my-plugin/
  package.json
  src/index.ts
  lib/index.js
  test/index.test.ts
  tsconfig.json
  vitest.config.ts
  client/index.tsx     可选：WebUI 源码
  webui/index.js       可选：WebUI 产物
  assets/icon.png      可选：图标和演示图片
  docs/details.md      可选：WebUI 介绍
```

### 插件清单

在 `package.json` 中添加 `llbot` 字段，宿主才会将这个 npm 包识别为插件。下面是完整示例，未使用的字段可以省略：

```json
{
  "name": "luckylillia-plugin-my-plugin",
  "version": "0.1.0",
  "description": "问候和消息处理示例",
  "author": { "name": "作者", "url": "https://example.com" },
  "type": "module",
  "main": "lib/index.js",
  "files": ["lib", "webui", "assets", "docs"],
  "keywords": ["luckylillia-plugin"],
  "peerDependencies": { "@luckylillia-dev/plugin-sdk": "^1.0.0" },
  "llbot": {
    "title": { "zh": "问候示例", "en": "Greeting example" },
    "description": "演示配置、指令和跨平台消息",
    "category": "chat",
    "icon": "assets/icon.png",
    "details": "docs/details.md",
    "screenshots": [{ "src": "assets/demo.png", "caption": "群聊中的效果" }],
    "preview": false,
    "hidden": false,
    "service": { "required": ["bots", "commands"] },
    "webui": "webui/index.js"
  }
}
```

填写时区分 npm 包信息和 `llbot` 的宿主约定：

- `name` 使用合法的 npm 包名。脚手架默认生成 `luckylillia-plugin-*`，也可使用 npm scope，例如 `@luckylillia-dev/plugin-aiprovider`。
- `main` 或 `exports["."]` 指向后端入口。ESM 的 `.js` 文件需要 `"type": "module"`。
- SDK 的 `peerDependencies` 用于兼容性检查。插件包依赖和服务依赖的声明见[依赖与提供的服务](basics.md#依赖与提供的服务)。
- `llbot.hidden` 从 WebUI 列表隐藏条目，`llbot.preview` 显示开发中标记。
- `llbot.launch` 声明写入配置的启动参数和环境变量，见[声明启动参数和环境变量](#声明启动参数和环境变量)。

### 分类

`llbot.category` 决定安装后的插件在 WebUI「插件列表」中的分类：

| 值 | WebUI 分类 | 用途 |
|---|---|---|
| `protocol` | 协议端 | 登录平台、注册 Bot 的消息源 |
| `adapter` | 适配器 | 对外提供 OneBot、Satori、Milky 等协议 |
| `chat` | 消息互动 | 自动回复、复读、游戏 |
| `tool` | 工具 | 通知、黑名单、独立工具 |
| `service` | 依赖组件 | 为其他插件提供共享服务 |
| `theme` | 主题 | WebUI 配色、背景和界面样式 |
| `other` | 其他 | 其他或未指定分类 |

分类按表中顺序展示；未知值会记录警告并归入「其他」。登记到插件市场时也会从以上七项中选择 `category`，建议与包内 `llbot.category` 保持一致。

### 名字、作者、图标和详情

#### 名字与作者

`llbot.title` 是卡片、配置弹窗和详情中显示的名字，支持字符串或语言映射，WebUI 使用中文。未设置时取去掉插件前缀的包名。

`llbot.description` 可以直接填写字符串，例如 `"description": "自动回复消息"`，脚手架默认使用这种写法。需要多语言时，也支持 `{ "zh": "自动回复消息", "en": "Auto-reply to messages" }`。未填写时使用包顶层的 `description`。

包顶层的 `author` 支持 npm 的字符串 `名字 <邮箱> (https://主页)`，也支持对象 `{ name, email, url }`。作者显示在卡片元数据行和详情中，仅为 HTTP(S) URL 生成链接。卡片上的仓库链接来自包顶层的 `repository`。

#### 图标与详情素材

| 字段 | 支持的内容 | 显示方式 |
|---|---|---|
| `llbot.icon` | 支持的 lucide 图标名，或包内 `.png`、`.jpg`、`.jpeg`、`.gif`、`.webp`、`.svg` 图片 | 建议正方形、至少 96px，插件未运行时变灰 |
| `llbot.details` | 包内 Markdown 路径 | 展示在详情弹窗默认折叠的「完整说明」中 |
| `llbot.screenshots` | 路径或 `{ src, caption }` 数组 | 展示在简介之后、完整说明之前，点击可放大 |
| `CHANGELOG.md`（可选） | 包根目录下的版本变更日志（如 `## [1.2.0] - 2026-12-23`） | 插件市场扫描与本地安装详情都会自动解析并在详情弹窗「更新日志」中展示；包内未附带时市场会回退读取对应 GitHub tag / Release 说明 |

详情弹窗依次展示 `llbot.title`、`description` 简介、截图和默认折叠的「完整说明」。详情 Markdown 支持标题、段落、列表、表格、代码、引用、HTTP(S)/`mailto` 链接及包内相对路径或 HTTP(S) 图片（保留段落内换行，不执行 HTML）；若首个内容块是一级标题会自动省略，避免与主标题重复。

素材必须位于包内且加入 `files`，缺失或类型错误会记录警告并忽略。修改清单或图片后需重新扫描生效，详情 Markdown 在下次打开时重新读取；图片通过需登录的 `/plugin-assets/` 提供。安装前的市场预览字段见[市场图标和预览图](#市场图标和预览图)。

#### 可用图标名

`llbot.icon` 可使用下列图标名；未知名字回退为拼图图标：

```text
bell              book            book-open       bot         brain       calendar    clock
cloud             code            cpu             database    dice-5      file-text   gamepad-2
gift              globe           hand            heart       image       info        languages
layout-dashboard  mail            message-square  messages-square  milk    music       network     puzzle
radio             repeat          scroll-text     search      send        server      settings    shield-ban
sliders           smartphone      smile           sparkles    star        store       terminal
timer             trophy          users           wrench      zap
```

## 构建

### 后端

模板使用 `tsc`，将 `src` 编译到 `lib`。保持 `moduleResolution: Bundler`：4.0.0-rc.11 及更早的 cordis 声明里有不带后缀的相对导入，`NodeNext` 无法解析。

自己的相对导入仍写 `.js`，例如 `import { format } from './format.js'`。TypeScript 会定位到 `format.ts`，生成的 Node ESM 也能正常解析；`Bundler` 模式不会替产物补扩展名。

使用打包工具时，下列共享包及其子路径必须设为 `external`：

```text
@luckylillia-dev/plugin-sdk
cordis
cosmokit
schemastery
@standard-schema/spec
@satorijs/element
@satorijs/protocol
```

宿主会将上述共享包统一解析到自身副本，避免多份 `Context`、`Service` 或元素运行时冲突；其他第三方依赖可自行打包，或写在 `dependencies` 中由安装器安装。

浏览器模块有另一组 `external`，见[打包、样式和文件边界](webui.md#打包样式和文件边界)。有独立前端构建时，将其加入插件的 `build` 脚本，避免发布旧的 WebUI 产物。

### 检查发布产物

在插件目录执行：

```sh
npm test
npm run build
npm pack --dry-run
```

确认打包结果包含后端/前端入口以及 `files` 中声明的静态资源；由于市场不执行依赖的生命周期脚本，建议发布前在干净目录验证完整产物可直接运行（依赖规则见[市场兼容性](#市场兼容性)）。

## 发布

### 发布到 npm 和插件市场

通过 `npm publish` 将插件发布到 npm（公共 scoped 包需配置公开访问权限）。模板中的 `luckylillia-plugin` keyword 可保留，但不作为市场收录条件。

默认市场从 npm 包 `@luckylillia-dev/market` 读取目录。让插件出现在 Bot 市场中的步骤：

1. 完成[产物检查](#检查发布产物)，发布插件到 npm。
2. 到 [LuckyLillia.Market](https://github.com/LuckyLilliaDev/LuckyLillia.Market) 提交「注册插件」Issue，填写 npm 包名并选择分类；自动检查会从发布包读取 `llbot`、标题、简介、作者和公开 GitHub 仓库地址。
3. 检查通过后生成登记 PR，维护者合并并发布目录包后即可在市场中搜索到。

目录的 `plugins.json` 记录每个插件的展示信息和审核通过的精确版本（必须是完整版本号，不能写 `latest` 或范围）。发布新版本后需同步更新目录版本，Bot 才会提示更新。

### 市场图标和预览图

市场目录中的 `icon` 和 `screenshots` 为可选字段，接受包内相对路径或 HTTP(S) URL，`screenshots` 格式与 `llbot.screenshots` 一致。登记时 `LuckyLillia.Market` 会原样保存包中的 `llbot.icon` 和 `llbot.screenshots`（填写 Issue 时需与 `package.json` 保持一致）。

使用包内图片时，目录只保存相对路径，Bot 会按包名和精确版本拼接 jsDelivr 地址读取，因此图片必须包含在对应 npm 版本的发布产物中。无图片时可省略字段，或设为 `icon: ""`、`screenshots: []`。

### 市场兼容性

#### 目录与版本

从市场安装时只安装目录锁定的精确版本，并校验 SDK 的 `peerDependencies`（不满足时中止安装，不回退历史版本）。市场主包及自动补装的插件依赖均需收录在配置的市场目录中，且包内含 `llbot` 清单；安装期间使用同一份目录快照。本地压缩包的主包不要求收录，见[从本地压缩包安装](#从本地压缩包安装)。

#### npm 源、镜像与 GitHub 来源

「插件市场」设置区分主源、下载候选源和 GitHub 镜像：

- **主源（`registry`）**：默认是 `https://registry.npmjs.org`。查询插件目录、检查更新时优先询问主源，避免镜像同步延迟；主源连不上时再并发询问健康镜像源，采用 `latest` 版本最新的结果。
- **下载候选源（`mirrors`）**：默认包含 `https://registry.npmmirror.com`、`https://mirrors.huaweicloud.com/repository/npm`、`https://mirrors.cloud.tencent.com/npm` 以及 LuckyLillia CNB 制品库（`https://npm.cnb.cool/luckylillia/i/-/packages`）。安装插件和依赖时按顺序优先从候选源查找并下载所需版本，都没有才回退主源；自定义列表时需保留 CNB 源，才能安装仅在 CNB 发布的包。连不上的源 5 分钟内排到最后再试。
- **GitHub 下载源与镜像（`githubMirrors`）**：目录条目若声明了 `github` 来源（包含 `tag`、`asset` 和 SHA-512 `integrity`），当 npm 源未提供该版本压缩包或下载失败时，会回退到 GitHub Release 下载；默认先按顺序尝试 GitHub 镜像前缀（`https://gh-proxy.com/`、`https://ghfast.top/`、`https://eo.gh-proxy.cn/github/`），最后直连 GitHub，留空则仅直连。

所有下载的压缩包都会按元数据或目录中的完整性校验值（`integrity` / `shasum`）核对，不同镜像不能替换包内容。

#### 插件包依赖

`llbot.dependencies` 使用完整 npm 包名和 semver 范围，声明要独立安装的插件。它只接受插件包名和版本范围，不接受 Git、文件路径、URL 或 npm 别名。具体填写方式见[声明插件包依赖](basics.md#声明插件包依赖)。

安装器先检查整棵插件依赖树，再安装缺少的包：

- 先复用已扫描到且版本兼容的插件包，包括本地开发的目录联接，并递归检查它们声明的依赖。
- 缺少的包必须能在配置的市场目录中按完整包名找到；目录指定的精确版本必须同时满足依赖范围和宿主 SDK。不会下载未收录版本或回退 npm 历史版本。
- 目录缺包、目录版本不满足依赖范围、已安装版本不匹配、循环依赖或版本要求冲突，都会中止安装。安装器不会为满足依赖自动替换已有插件。
- 插件依赖与消费者安装在插件根目录下的同一层，作为独立插件管理。从市场在线安装的新插件及其补装的在线依赖会自动信任并启用（已存在旧条目时保留原状态）。

#### 普通 npm 依赖与安装脚本

| 声明 | 市场的处理方式 |
|---|---|
| `dependencies` | 安装到插件自己的 `node_modules` |
| `peerDependencies`（非可选） | 跳过宿主共享包和 `llbot.dependencies` 中列出的插件；其余自动安装到插件依赖树。若只为可选插件的类型声明 `peerDependencies`，需同时在 `peerDependenciesMeta` 中设 `optional: true` |
| `optionalDependencies` | 按当前系统的 `os`/`cpu`/`libc` 匹配；不适用或安装失败时可跳过 |
| `bundleDependencies` | 使用包内已有内容 |
| SDK、`cordis` 等共享包 | 使用宿主提供的副本，不安装第二份替代运行时 |

普通 npm 依赖只支持 npm 源版本和 npm 别名，不支持 Git、本地路径或任意 URL。用于本地开发的 `file:` 依赖不能变成发布包的运行时依赖。

市场不执行 `install`、`postinstall`。需要现场编译或通过脚本下载原生二进制的依赖，应调整为随包提供产物，或按平台提供预编译的 `optionalDependencies`。

#### 更新与卸载

- **手动更新**：目录版本高于已装版本且兼容时提示更新（本地开发链接不参与市场更新）；点击「更新」会替换插件包并重载已启用的条目。
- **官方内置插件**：随附内置插件拥有独立的 npm 包名和版本，参与同一套检查更新；更新后需重启 Bot（界面同时显示已下载版本与当前运行版本），不可卸载或用本地包覆盖。普通插件不要使用内置包保留名或声明 `llbot.builtin`。NTQQ、OneBot 11 和 Milky 均为普通插件。
- **下架与卸载**：插件从目录移除后已安装包保留。点击卸载会弹出确认弹窗，默认勾选「保留配置」：
  - 勾选「保留配置」：删除插件文件并移除条目，重装后恢复各条目配置与生效范围（恢复条目保持停用，手动启用需重新信任）。
  - 取消勾选：同时删除当前实例中该插件的配置。
  - 两种方式都会清除信任、消息处理顺序和界面布局偏好，并**保留插件数据目录**。

### 从本地压缩包安装

- **打包格式**：在 WebUI「插件」筛选栏右侧点击「本地安装」，选择或拖入 ZIP、`.tgz` 或 `.tar.gz`。可先构建再执行 `npm pack`（文件在 `package/` 下），或直接将 `package.json`、构建产物和素材压成 ZIP（顶层即 `package.json`，不要多套一层目录）。
- **信任与依赖**：勾选信任确认后点击「安装插件」上传。本地包不受市场收录限制，但仍校验 SDK 兼容性；缺少的插件依赖从市场目录补装（无缺少插件依赖时不访问目录）。支持 `bundleDependencies`，不执行安装脚本。
- **覆盖与启用**：同名包会替换市场管理目录中的旧版本并重载已启用条目（开发目录和链接不被覆盖）。新上传的本地包默认停用，安装完成后会自动弹出确认启用引导（顺带从市场补装的在线依赖会自动启用）。
- **流式写入**：上传与解压均流式落盘，不设固定文件大小或条目数上限。

### 手动安装与脚手架

手动安装时，将完整插件包（包含清单、构建产物与运行时依赖）放进 Bot 的插件目录（默认 `data/plugins/`，以「本地安装」弹窗显示的路径为准，支持一层 npm scope 目录），点击目录旁的「扫描」即可进入确认启用引导；目录查询和扫描均不依赖市场插件。

使用脚手架创建新插件见[独立目录开发](getting-started.md#独立目录开发推荐)。

## 部署与启动参数

### 启动时安装并启用插件

无头部署时，可以用启动参数安装并启用插件，不用打开 WebUI：

```sh
node llbot.js --plugin @luckylillia-dev/plugin-nt-protocol --plugin @luckylillia-dev/plugin-onebot11
node llbot.js --instance second --plugin=@luckylillia-dev/plugin-nt-protocol,@luckylillia-dev/plugin-milky
```

- `--plugin` 可重复，也可用逗号分隔多个包。只接受包名，不接受版本、标签、URL 或路径；本地开发目录用 `--plugin-dir`。
- 已安装的包直接信任并启用，不联网、不升级；缺少的包和在 WebUI 插件市场里安装一样，只装市场目录锁定的版本（不是 npm 的 latest），必需插件（`llbot.dependencies`）也按目录版本一起安装。市场目录没有收录的包、目录版本不能在当前 Bot 上运行，或者目录加载失败时，都不会安装。
- 只影响当前实例，保留已有条目和配置。全部条目都停用时启用第一个，没有条目时新建一个。
- 任何一个包安装、信任或初始化失败，Bot 记录原因后以退出码 1 结束。等待 QQ 登录等服务的 `pending` 状态不算失败。
- 参数产生的信任和启用状态会保存，之后去掉参数也不会撤销。

Docker 镜像把参数直接写在镜像名之后：`docker run ... <镜像> --plugin @luckylillia-dev/plugin-nt-protocol`；Compose 写作 `command: ["--plugin", "@luckylillia-dev/plugin-nt-protocol"]`。

### 启动时传入插件配置

可以用 `--plugin-config` 在启动时给内置插件或第三方 npm 插件写入配置，并自动安装（如尚未安装）与启用对应插件，无需再重复写 `--plugin`：

```sh
# 路径键值写法（推荐，免 JSON 转义，自动按插件 Schema 转换数字 / 布尔 / 数组类型）
node llbot.js \
  --plugin-config qq-official:appId=102000001 \
  --plugin-config qq-official:secret=your_secret \
  --plugin-config qq-official:sandbox=true

# 多层嵌套对象与数组下标（支持任意层级，也可在子路径直接传局部 JSON/JSON5 对象合并）
# connect[type=ws] 选中列表里第一个 type 为 ws 的项，没有就新增一项
node llbot.js \
  --plugin-config ntqq-offline-email:smtp.host=smtp.gmail.com \
  --plugin-config ntqq-offline-email:smtp.port=465 \
  --plugin-config ntqq-offline-email:smtp.auth.user=bot@example.com \
  --plugin-config "milky:http={port:3020}" \
  --plugin-config onebot11:connect.0.url=ws://127.0.0.1:8080/onebot \
  --plugin-config onebot11:connect[type=ws].port=3001

# JSON / JSON5 对象局部合并（未提及的字段保持原值）
node llbot.js --plugin-config 'satori={"port":5500,"token":"abc"}'

# 先配好代理再安装其它插件（proxy / market 会优先于 npm 插件安装生效）
node llbot.js \
  --plugin-config proxy:proxyAgent=http://127.0.0.1:7890 \
  --plugin-config telegram-protocol:token=123456:ABC
```

- 插件名支持**短名**（如 `qq-official`、`proxy`、`satori`、`onebot11`、`milky`、`telegram-protocol`）、`builtin:<名称>` 及完整 npm 包名（如 `@luckylillia-dev/plugin-onebot11`）。
- 同一插件可重复传多个 `--plugin-config`，按命令行顺序依次应用；配置会局部合并并持久化到实例的 `plugins.json`（保留未提及字段与已有密钥），并按插件 Schema 校验，字段名写错时会提示可用字段列表。
- 启动日志会自动脱敏 `--plugin-config` 的值，避免泄露密钥或 Token。

### 声明启动参数和环境变量

`--plugin-config` 要写出插件名和字段路径。插件可以在 `llbot.launch`（类型定义需要 SDK `^1.1.0`）里为配置字段声明更短的启动参数和环境变量，宿主启动时把它们的值写进配置，效果和对应的 `--plugin-config` 一样：

```json
"llbot": {
  "launch": [
    { "field": "port", "arg": "--satori-port", "env": "SATORI_PORT" },
    { "field": "protocol", "arg": "--ntqq-protocol", "env": "NTQQ_PROTOCOL", "aliases": { "mac": "macos" } },
    { "field": "connect[type=ws].port", "arg": "--onebot-ws-port", "set": { "connect[type=ws].enable": true } }
  ]
}
```

这样 `--satori-port=5500`、`--satori-port 5500` 和环境变量 `SATORI_PORT=5500` 都会把 5500 写进 Satori 的 `port`。每项对应一个配置字段，`arg` 和 `env` 至少写一个。

- `field` 是字段路径，写法与 `--plugin-config` 相同，`name[key=value]` 选中列表中第一个 `key` 为 `value` 的项，不存在时自动新增。
- `aliases` 定义值的别名（例如将 `mac` 映射为 `macos`，未列出的值原样写入）；`set` 可顺带写入其他关联字段（例如同时启用该连接）。
- 写入的配置会持久化保存，对应插件会自动信任并启用。
- 优先级从低到高依次为：环境变量 → 命令行声明参数 → `--plugin-config`（后者覆盖前者）。空字符串环境变量视为未设置，便于 Docker Compose 留空占位。
- 仅识别已安装插件的声明；插件尚未安装时需同时传入 `--plugin <包名>`，安装完成后宿主会读取声明、写入配置再启用。
- 参数名格式为 `--` 加小写字母、数字和 `-`（不可与 `--plugin*`、`--instance`、`--webui-port` 等宿主参数冲突）；环境变量名格式为大写字母、数字和 `_`（不可使用 `LLBOT_`、`NODE_`、`NPM_` 前缀及 `PATH`、`HOME` 等系统变量）。非法声明会被忽略并记录警告。
- 不同插件声明重名时仅记录警告，实际使用该参数或变量时启动会报错退出。
- 以 `-token`、`-secret`、`-password`、`-key` 结尾的参数值在启动日志中自动脱敏为 `***`。

内置和官方插件声明的名字：

| 插件 | 启动参数 | 环境变量 |
|---|---|---|
| NTQQ 协议 | `--ntqq-mode`（`native` / `direct`）、`--ntqq-protocol`、`--ntqq-sign-cdn`（`cf` / `china`）、`--ntqq-account`、`--ntqq-qq-path`、`--ntqq-hook-mode` | `NTQQ_MODE`、`NTQQ_PROTOCOL`、`NTQQ_SIGN_CDN`、`NTQQ_ACCOUNT`、`NTQQ_QQ_PATH`、`NTQQ_HOOK_MODE` |
| OneBot 11 | `--onebot-ws-host` / `-port` / `-token`、`--onebot-http-host` / `-port` / `-token`、`--onebot-ws-reverse-url` / `-token`、`--onebot-http-post-url` / `-token` | 对应的 `ONEBOT_WS_PORT` 等 |
| Milky | `--milky-host`、`--milky-port`、`--milky-token`、`--milky-webhook-url`（逗号分隔）、`--milky-webhook-token` | `MILKY_HOST` 等 |
| Satori | `--satori-host`、`--satori-port`、`--satori-token` | `SATORI_HOST`、`SATORI_PORT`、`SATORI_TOKEN` |

OneBot 11 的参数改的是该类型的第一条连接，没有就新建一条，并启用它。
