# Universal Macro Bridge

面向 SillyTavern 的第三方 UI 扩展。它可以探索其他扩展暴露在 `globalThis` 上的 JavaScript Bridge，把用户选中的数据路径注册成自定义宏，并在宏输出前执行路径过滤、正则清洗和文本格式化。

## 安装

1. 解压扩展压缩包。
2. 将整个 `Universal-Macro-Bridge` 文件夹放入 `SillyTavern/data/<你的用户目录>/extensions/`。也可以放入 `SillyTavern/public/scripts/extensions/third-party/` 供所有用户使用。
3. 确保 `manifest.json` 直接位于 `Universal-Macro-Bridge` 文件夹内。
4. 刷新 SillyTavern，在「扩展」设置中找到 **Universal Macro Bridge｜通用宏接口连接器**。

## 快速开始：连接 千千结 Bridge

给出的接口示例可以这样连接：

1. 在「全局对象路径」中填写 `qqj_v3_public_bridge_v1`。
2. 点击「检测接口」，应该能发现 `getPromptSnapshot()` 、 `getSnapshot()` 和 `readMemory()` 等公开方法。
3. 选择 `readMemory()`，测试参数保持 `[]`，点击「测试方法」。
4. 在数据路径下拉框中选择 `text`。
5. 自定义宏名称填写 `qqj_memory`，点击「创建宏」。
6. 在酒馆支持宏替换的位置使用 `{{qqj_memory}}`。

其他字段也可以按同样方式创建宏：

| 方法 | 数据路径 | 宏名称示例 |
| --- | --- | --- |
| `getPromptSnapshot()` | `recall.text` | `memory_recall` |
| `getPromptSnapshot()` | `prequel.text` | `memory_prequel` |
| `getSnapshot()` | `memory.floors` | `memory_summaries` |
| `getSnapshot()` | `cse.currentSubjects` | `memory_current_states` |
| `getSnapshot()` | `cse.floors` | `memory_cse_history` |
| `getSnapshot()` | `people.items` | `memory_people` |

## 功能说明

### 1. 接口发现

- 手动输入全局对象路径，例如 `myExtension.memoryBridge`。
- 点击「扫描 globalThis」搜索可见的全局对象路径。扫描深度可设为 2–5 层。
- 扫描只读取数据属性描述符，不会主动执行 getter 或发现的方法；不过特殊 Proxy 对象的反射陷阱可能在读取描述符时执行。
- 点击候选对象的「连接」按钮，可直接切换到该对象并扫描公开方法。
- 方法探测支持原型链上的公开方法；以下划线开头的私有风格属性会被跳过。

### 2. 数据路径与关键词搜索

测试方法后，扩展递归分析返回对象，并列出可选数据路径。关键词搜索会同时过滤已扫描的全局对象路径、方法名称、数据路径和数据预览内容。

路径写法：

- 整个方法返回值：`@root`
- 对象字段：`recall.text`
- 数组整体：`memory.floors`
- 数组中每个对象的字段：`memory.floors[].summary`
- 指定数组索引：`memory.floors[0].summary`

### 3. 就绪状态检查

许多 Bridge 在数据之外还会返回状态字段。例如：

```json
{
  "status": "ready",
  "recall": { "text": "检索结果" }
}
```

此时可以在宏的「状态检查与数据过滤」中设置：

- 就绪状态路径：`status`
- 状态判断：`等于指定值`
- 预期状态值：`ready`

状态路径留空表示不检查状态。其他判断方式包括不等于指定值、路径存在、为真值、为假值、非空和为空。注意：接口调用成功不代表返回数据已经就绪。

### 4. 保留 / 排除数据路径

在每个宏的「状态检查与数据过滤」中配置。路径相对于该宏选中的数据节点，而不是相对于整个 Bridge 返回对象。

例如宏选择的数据本身是一个对象数组：

- `*.internalId`：排除数组每项的 `internalId` 字段。
- `*.metadata`：排除数组每项的 `metadata` 子树。
- `**.debug`：排除任意嵌套层级中的 `debug` 字段。
- `summary`：保留名称为 `summary` 的字段；单段字段名会匹配任意嵌套层级（等价于 `**.summary`）。

过滤路径以当前选中的数据节点为根，因此选择 `memory.floors` 后，规则从数组项开始匹配，而不需要再写入 `memory.floors` 前缀。Template 格式同样应用路径过滤；只有启用「提取字段」将记录投影为新值结构时，才跳过原记录路径规则。

路径规则每行一条。保留路径留空时不启用白名单过滤。支持 `*` 单层通配符、`**` 跨层通配符和 `[]` 数组通配符。

### 5. 正则清洗

每个宏可以添加多条正则规则，按界面显示顺序执行：

- `Value`：清洗字符串内容。
- `Key`：清洗对象字段名称。
- `Key + Value`：同时处理字段名称和字符串内容。

例如：目标选 `Value`，匹配 `^\\[记忆\\]\\s*`，替换为空，标志使用 `g`，可以移除字符串开头的 `[记忆]` 前缀。支持 `g`、`i`、`m`、`s`、`u`、`y` 标志。无效正则会在预览或宏运行时显示错误。正则表达式由浏览器同步执行；复杂或存在灾难性回溯风险的表达式可能阻塞界面。请优先使用简单规则，并先用较短文本测试来源不明的表达式。

### 6. Object / Array 输出格式

每个宏单独设置输出格式：

- **自动**：字符串直接输出；对象和数组输出格式化 JSON，保持 0.1.x 的默认行为。
- **文本**：字符串直接输出；数组逐项转文本；对象仍输出 JSON。
- **结构化文本**：对象字段按 `key: value` 转成文本，数组按分隔符连接。
- **格式化 JSON**：输出缩进后的 JSON。
- **自定义模板**：对对象应用对象模板；对数组逐项应用数组项目模板（数组项目模板为空时使用对象模板）。

模板占位符示例：

```text
姓名：{{name}}
描述：{{description}}
关系：{{relationship}}
```

支持嵌套路径（如 `{{profile.name}}`）、当前项目 `{{this}}` 和数组序号 `{{@index}}`（从 1 开始）。数组示例：

```text
第{{@index}}项：{{summary}}
```

分隔符字段中可以输入 `\\n` 表示换行、`\\n\\n` 表示空一行、`\\t` 表示制表符。开启「忽略 null / undefined / 空值」后，会省略空字段。

每张宏卡片提供「用最近一次测试数据预览」。预览只有在方法与参数和最近一次测试匹配时才有数据。

### 7. 界面展开 / 收起状态

- 四个主功能区域、每条宏配置、宏内的高级设置面板，以及来源接口 / 自定义分类分组，都会分别记忆展开状态。
- 状态保存在 SillyTavern 的扩展设置中；页面刷新、酒馆重启或插件重新渲染后会恢复。
- 删除宏时，会同时清理该宏关联的折叠状态。界面状态属于本地显示偏好，不影响宏输出。

## 异步接口限制

SillyTavern 的宏 handler 必须同步返回文本，不能等待 Promise。因此：

- 同步 Bridge 方法会在宏展开时实时调用。
- 异步 Bridge 方法可在面板中测试，扩展会等待结果并缓存最近一次返回值。
- 异步宏读取缓存；需要更新结果时，重新选择方法并点击「测试方法」。

## 安全与兼容性

- 全局扫描不会执行 getter 或方法；测试和宏展开会执行所选方法。
- 只连接你信任的扩展。即使方法被命名为 `get...`，也不能保证其内部没有副作用。
- 不支持通过输入任意 JavaScript 代码来创建接口路径；仅支持点分隔属性名。
- 目前仅支持 JavaScript Bridge，不包含 HTTP API 连接器。
- 宏通过 SillyTavern `getContext().macros.register()` 注册，并使用 `macros.registry.unregisterMacro()` 注销；较旧构建尝试回退到 legacy `registerMacro()`。宏名称遵循酒馆规则：必须以英文字母开头，后续允许字母、数字、下划线和短横线。新宏 API 注册失败时会报告错误，而不会记为已注册。
- SillyTavern 新宏系统相关能力及补全行为取决于当前安装版本和宏引擎设置。官方扩展文档说明自定义宏通过 `macros.register()` 注册，宏 handler 同步执行。

## 已知限制

- 全局扫描有深度与节点数量上限，以避免遍历浏览器整个对象图造成卡顿。
- 有些扩展通过闭包、模块导出或非全局机制暴露接口，这类接口不会出现在 globalThis 扫描结果中。
- 复杂的循环数据会在清洗过程中以 `[Circular]` 标记；非常深的结构会受到预览/格式化深度限制。

## 界面使用说明

扩展内的完整操作指南单独维护在 `help.html`，并由 `index.js` 在初始化界面时从扩展目录加载。

## License

Copyright © 2026 OpenAI & 24ginGa

This work is free. You can redistribute it and/or modify it under the terms of the Do What The Fuck You Want To Public License, Version 2, as published by Sam Hocevar. See the COPYING file for more details.