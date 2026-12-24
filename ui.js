/*
 * Universal Macro Bridge presentation module.
 * This module owns HTML templates and reusable markup; data/state/events stay in index.js.
 */
export function renderUiShell({ helpMarkup = '', contextCategories = [], version = '1.1.0', performanceLimits = {}, asyncCache = {} } = {}) {
  return `
    <section id="umb-root" class="umb-root">
      <div class="inline-drawer">
        <div class="inline-drawer-toggle inline-drawer-header">
          <b>Universal Macro Bridge｜通用宏接口连接器 <span class="umb-version">${version}</span></b>
          <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
        </div>
        <div class="inline-drawer-content">
          <p class="umb-intro">把其他扩展提供的数据接口与酒馆已注册的提示词注入连接到宏。每条宏都会独立记录自己的数据来源。</p>
          <div class="umb-inline umb-toolbar">
            <button id="umb-help-open" type="button" class="menu_button">打开使用说明 / 新手教程</button>
            <button id="umb-export-settings" type="button" class="menu_button">导出配置备份</button>
            <label class="umb-import-mode">导入方式<select id="umb-import-mode"><option value="replace">完整恢复（替换现有配置）</option><option value="merge">合并导入（跳过重名宏）</option></select></label>
            <button id="umb-import-settings" type="button" class="menu_button">导入配置备份</button>
            <input id="umb-import-file" type="file" accept=".json,application/json" hidden>
          </div>
          <div class="umb-notice"><b>安全提示：</b>全局扫描仅读取数据属性描述符，不主动调用 getter 或方法（特殊 Proxy 对象的反射陷阱仍可能执行）。方法只会在你点击「测试方法」或宏实际展开时执行。请只连接可信扩展；方法本身可能有副作用。</div>

          <details class="umb-main-fold umb-performance-fold" data-ui-state-key="main:limits">
            <summary class="umb-section-title">性能与资源限制 <small>可调整，但保留硬性安全范围</small></summary>
            <p class="umb-hint">这些限制用于避免大型数据拖慢酒馆页面。数值调高会增加 CPU、内存或 DOM 开销；如果不确定，建议保留默认值。输入后点击「保存限制」生效。配置会保存在扩展设置中，也会包含在配置备份里。</p>
            <div class="umb-grid umb-performance-grid">
              <label>宏输出最大字符数
                <input type="number" min="1000" max="1000000" step="1000" data-performance-limit="maxOutputChars" value="${Number(performanceLimits.maxOutputChars ?? 200000)}">
                <small>单条宏最终返回文本的上限；超过后会截断并附加提示。范围：1,000–1,000,000。</small>
              </label>
              <label>最大序列化节点数
                <input type="number" min="1000" max="200000" step="1000" data-performance-limit="maxSerializeNodes" value="${Number(performanceLimits.maxSerializeNodes ?? 50000)}">
                <small>数据预览 / JSON 序列化时最多转换的节点数。范围：1,000–200,000。</small>
              </label>
              <label>最大筛选递归深度
                <input type="number" min="4" max="128" step="1" data-performance-limit="maxFilterDepth" value="${Number(performanceLimits.maxFilterDepth ?? 24)}">
                <small>宏清洗对象时允许进入的嵌套层数。范围：4–128。</small>
              </label>
              <label>数据查看器最大节点数
                <input type="number" min="100" max="10000" step="100" data-performance-limit="maxViewerNodes" value="${Number(performanceLimits.maxViewerNodes ?? 2500)}">
                <small>树形查看器最多创建的界面节点数。范围：100–10,000。</small>
              </label>
            </div>
            <div class="umb-inline umb-performance-actions">
              <button id="umb-save-performance-limits" type="button" class="menu_button">保存限制</button>
              <button id="umb-reset-performance-limits" type="button" class="menu_button">恢复默认值</button>
            </div>
          </details>

          <details class="umb-main-fold umb-async-cache-fold" data-ui-state-key="main:async-cache">
            <summary class="umb-section-title">异步缓存管理 <small>缓存有效期、旧值宽限期与刷新状态</small></summary>
            <p class="umb-hint">酒馆宏必须同步返回文本，无法等待 Promise。本插件会在后台更新异步接口缓存。有效期内使用最新缓存；超过有效期后会尝试刷新，并在宽限期内暂时沿用旧值；超过宽限期则使用该宏的备用文本。设为 0 秒表示不允许使用过期缓存。</p>
            <div class="umb-grid umb-async-cache-grid">
              <label>缓存有效期（秒）
                <input type="number" min="5" max="3600" step="5" data-async-cache-setting="ttlSeconds" value="${Number(asyncCache.ttlSeconds ?? 60)}">
                <small>缓存保持为“新鲜”的时间。范围：5–3,600 秒，默认 60 秒。</small>
              </label>
              <label>过期旧值宽限期（秒）
                <input type="number" min="0" max="86400" step="30" data-async-cache-setting="staleSeconds" value="${Number(asyncCache.staleSeconds ?? 300)}">
                <small>缓存过期后，最多允许继续使用旧值多久。范围：0–86,400 秒，默认 300 秒。</small>
              </label>
            </div>
            <div class="umb-inline umb-performance-actions">
              <button id="umb-save-async-cache" type="button" class="menu_button">保存缓存设置</button>
              <button id="umb-reset-async-cache" type="button" class="menu_button">恢复默认值</button>
            </div>
          </details>

          <details class="umb-main-fold" data-ui-state-key="main:interface" open>
            <summary class="umb-section-title">1. 寻找接口 <small>点击展开 / 收起</small></summary>
          <label class="umb-label">全局对象路径</label>
          <div class="umb-inline">
            <input id="umb-global-path" type="text" spellcheck="false" placeholder="例如 qqj_v3_public_bridge_v1">
            <button id="umb-scan" type="button" class="menu_button">检测接口</button>
          </div>
          <div class="umb-hint">支持点路径，例如 <code>myExtension.memoryBridge</code>。也可以扫描 globalThis 自动寻找候选对象。</div>
          <div class="umb-inline umb-scan-controls">
            <label>扫描深度<select id="umb-global-depth"><option value="2">2 层</option><option value="3" selected>3 层</option><option value="4">4 层</option><option value="5">5 层</option></select></label>
            <button id="umb-global-scan" type="button" class="menu_button">扫描 globalThis</button>
          </div>
          <div class="umb-global-tools">
            <input id="umb-global-search" type="search" placeholder="搜索全部扫描结果：接口名、路径或方法名">
            <select id="umb-global-kind"><option value="all">全部候选对象</option><option value="bridges">可能的外部插件接口（含公开方法）</option></select>
          </div>
          <div class="umb-hint">「可能的外部插件接口」是按对象是否公开方法进行的辅助判断，不是酒馆官方插件注册清单；扫描不会调用这些方法。</div>
          <div id="umb-global-results" class="umb-global-results"><div class="umb-muted">尚未扫描 globalThis。</div></div>

          </details>

          <details class="umb-main-fold" data-ui-state-key="main:probe" open>
            <summary class="umb-section-title">2. 探测方法与数据 <small>点击展开 / 收起</small></summary>
          <label class="umb-label">发现的方法</label>
          <select id="umb-method"><option value="">请先检测接口…</option></select>
          <label class="umb-label">测试参数（JSON 数组）</label>
          <div class="umb-inline">
            <input id="umb-test-args" type="text" value="[]" spellcheck="false" placeholder='例如 [] 或 ["关键词"]'>
            <button id="umb-test" type="button" class="menu_button">测试方法</button>
          </div>
          <div class="umb-hint">方法扫描只发现函数，不代表它是只读接口。不要随意测试写入、删除等有副作用的方法。</div>
          <div class="umb-inline umb-preview-toolbar"><div id="umb-preview-meta" class="umb-hint">等待测试数据</div><button id="umb-view-test-data" type="button" class="menu_button">完整查看数据</button></div>
          <pre id="umb-preview" class="umb-preview">测试结果会显示在这里。</pre>

          </details>

          <details class="umb-main-fold" data-ui-state-key="main:create" open>
            <summary class="umb-section-title">3. 从返回数据创建宏 <small>点击展开 / 收起</small></summary>
          <div class="umb-hint">先在「探测方法与数据」中测试接口。这里会列出测试结果中的可用路径；选择 <code>@root</code> 可以映射整个返回值。</div>
          <label class="umb-label" for="umb-search">搜索当前测试结果的数据路径</label>
          <input id="umb-search" type="search" placeholder="搜索路径、字段名或值摘要，例如 recall、people、summary">
          <div class="umb-hint" id="umb-path-count">尚未测试接口；测试成功后会在这里显示可识别的数据路径数量。</div>
          <label class="umb-label" for="umb-path-select">选择数据路径</label>
          <select id="umb-path-select"><option value="">请先测试一个方法…</option></select>
          <label class="umb-label">数据路径（可手动修改）</label>
          <input id="umb-path-manual" type="text" spellcheck="false" placeholder="例如 recall.text 或 memory.floors[].summary">
          <label class="umb-label">自定义宏名称（不需要输入花括号）</label>
          <div class="umb-inline">
            <input id="umb-new-macro-name" type="text" spellcheck="false" placeholder="例如 memory_recall">
            <button id="umb-add-macro" type="button" class="menu_button">创建宏</button>
          </div>
          </details>

          <details class="umb-main-fold" data-ui-state-key="main:mappings" open>
            <summary class="umb-section-title">4. 已创建的宏与数据处理 <small>点击展开 / 收起</small></summary>

            <div id="umb-mappings" class="umb-mappings"></div>

            <div class="umb-inline umb-bottom-actions">
              <button id="umb-refresh-macros" type="button" class="menu_button">
                重新注册全部宏
              </button>
            </div>
          
            <div class="umb-hint">
              点击宏条目标题可以展开设置；点击来源接口分组标题可以折叠整组宏。
            </div>
          </details>

          <details class="umb-main-fold" data-ui-state-key="main:other-sources">
            <summary class="umb-section-title">其他数据来源 <small>没有公共 Bridge，或需要读取已注册的提示词时使用</small></summary>
            <p class="umb-hint">公共 Bridge 是主要工作流。如果来源扩展没有公开接口，但数据已保存到酒馆聊天 / 角色 / 扩展设置中，请浏览 SillyTavern Context；如果要读取已注册的扩展提示词，请查看提示词注入列表。</p>
            <details class="umb-main-fold" data-ui-state-key="main:context">
            <summary class="umb-section-title">浏览 SillyTavern 上下文 <small>按类别分组、按需展开</small></summary>
            <div class="umb-hint">可切换浏览 SillyTavern 全局 API 对象或 SillyTavern.getContext()。两者独立分类展示，不扫描整个 globalThis。聊天消息、角色信息、提示词注入、扩展设置、宏与运行时接口分组；对象与叶子字段分组显示；对象按层级进入，数组按每页 60 项浏览并可直接跳到最新页。Getter 不会被自动执行。</div>
            <div class="umb-inline umb-context-toolbar">
              <select id="umb-context-source"><option value="context">SillyTavern.getContext() 上下文</option><option value="global">SillyTavern 全局 API 对象</option></select>
              <select id="umb-context-category"><option value="all">全部分类</option>${contextCategories.map(item => `<option value="${item.id}">${item.label}</option>`).join('')}</select>
              <input id="umb-context-search" type="search" placeholder="搜索上下文字段名称或摘要">
              <button id="umb-refresh-context" type="button" class="menu_button">刷新 Context</button>
            </div>
            <div id="umb-context-count" class="umb-hint">正在读取上下文……</div>
            <div id="umb-context-roots" class="umb-context-roots"><div class="umb-muted">等待读取。</div></div>
            <div id="umb-context-path-panel" class="umb-context-path-panel" hidden>
              <div class="umb-context-path-head">
                <div class="umb-context-path-title-wrap"><b id="umb-context-path-title">字段路径</b><small id="umb-context-path-count"></small></div>
                <div class="umb-context-nav-buttons">
                  <button type="button" class="menu_button" data-action="context-nav-back" disabled>← 后退</button>
                  <button type="button" class="menu_button" data-action="context-nav-forward" disabled>前进 →</button>
                  <button type="button" class="menu_button" data-action="context-nav-root">回到根</button>
                </div>
              </div>
              <div id="umb-context-breadcrumb" class="umb-context-breadcrumb"></div>
              <input id="umb-context-path-search" type="search" placeholder="筛选当前层级的字段名、类型或摘要">
              <div id="umb-context-path-pager" class="umb-context-path-pager"></div>
              <div id="umb-context-paths" class="umb-context-paths"></div>
            </div>
            <details class="umb-chat-search" id="umb-chat-search">
              <summary><b>按内容查找聊天数据</b><small>适合不知道字段名、只记得提示词内容的情况</small></summary>
              <p class="umb-hint">从最新聊天记录向前搜索每条消息的元数据字段（包括 <code>extra</code> 和扩展直接附加在消息对象上的字段）；默认跳过较大的 <code>mes</code> 正文，可以按需勾选。同时搜索字段名 / 路径与字符串内容；大文本会分块搜索并定期让出界面响应时间。总扫描量设有安全上限。</p>
              <div class="umb-inline umb-chat-search-toolbar">
                <input id="umb-chat-search-query" type="search" placeholder="输入提示词里的实际词语或字段名，例如：回忆摘要 / relationship / injectionText">
                <select id="umb-chat-search-limit" aria-label="搜索消息范围"><option value="100">最近 100 条</option><option value="500" selected>最近 500 条</option><option value="2000">最近 2,000 条</option><option value="all">全部（最多 5,000 条）</option></select>
              </div>
              <label class="umb-chat-search-toggle"><input id="umb-chat-search-include-mes" type="checkbox"> 同时搜索聊天正文 <code>mes</code>（数据量可能很大）</label>
              <div class="umb-inline umb-chat-search-actions">
                <button id="umb-chat-search-start" type="button" class="menu_button">开始搜索</button>
                <button id="umb-chat-search-stop" type="button" class="menu_button" disabled>停止</button>
              </div>
              <div id="umb-chat-search-status" class="umb-hint">尚未搜索。支持多个关键词，所有关键词必须在同一个字段中命中。</div>
              <div id="umb-chat-search-results" class="umb-chat-search-results"></div>
            </details>
          </details>

            <details class="umb-main-fold" data-ui-state-key="main:prompts">
            <summary class="umb-section-title">从酒馆提示词注入创建宏 <small>点击展开 / 收起</small></summary>
            <div class="umb-hint">读取酒馆的 extensionPrompts 注册表。这里列出通过 setExtensionPrompt 注册的内容；有 filter 的条目可能只在特定条件下发送，列表不会主动执行第三方过滤函数。</div>
            <div class="umb-inline umb-prompt-toolbar">
              <input id="umb-prompt-search" type="search" placeholder="搜索提示词内容或注入 ID，例如：被召回的记忆正文">
              <select id="umb-prompt-search-mode" aria-label="提示词搜索范围"><option value="both">搜索 ID + 正文</option><option value="content">只搜索正文</option><option value="key">只搜索 ID</option></select>
              <button id="umb-refresh-prompts" type="button" class="menu_button">刷新注入列表</button>
            </div>
            <div id="umb-prompt-count" class="umb-hint">点击刷新，读取当前注册的提示词注入。</div>
            <div id="umb-prompt-list" class="umb-prompt-list"><div class="umb-muted">尚未读取提示词注入。</div></div>
          </details>
          </details>

          <details class="umb-main-fold" data-ui-state-key="main:tokens">
            <summary class="umb-section-title">辅助工具：Token 估算器 <small>点击展开 / 收起</small></summary>
            <label class="umb-label" for="umb-token-input">粘贴需要估算的提示词或文本</label>
            <textarea id="umb-token-input" rows="4" placeholder="粘贴文本后自动估算……"></textarea>
            <div class="umb-token-result" id="umb-token-result">0 字符 · 约 0 tokens</div>
            <div class="umb-inline umb-token-actions"><button id="umb-token-use-test" type="button" class="menu_button">填入最近测试结果</button><button id="umb-token-precise" type="button" class="menu_button">用当前 tokenizer 计算</button><button id="umb-token-clear" type="button" class="menu_button">清空</button></div>
            <div class="umb-hint">这是轻量估算器，不绑定特定模型 tokenizer。中文、英文、代码和特殊符号的实际 token 切分因模型而异，请将结果视为近似值。</div>
          </details>
          ${helpMarkup}
          <div id="umb-data-modal" class="umb-modal umb-data-modal" hidden>
            <div class="umb-help-backdrop" data-data-close></div>
            <section class="umb-data-dialog" role="dialog" aria-modal="true" aria-labelledby="umb-data-title">
              <header class="umb-data-dialog-head"><div><b id="umb-data-title">数据查看器</b><small id="umb-data-meta"></small></div><button type="button" class="menu_button" data-data-close>关闭</button></header>
              <div class="umb-data-toolbar"><button type="button" class="menu_button" data-view-mode="tree">树形视图</button><button type="button" class="menu_button" data-view-mode="raw">完整文本 / JSON</button><button type="button" class="menu_button" data-data-copy>复制完整内容</button><button type="button" class="menu_button" data-data-export>导出文件</button></div>
              <div id="umb-data-tree" class="umb-data-content"></div><pre id="umb-data-raw" class="umb-data-content umb-data-raw" hidden></pre>
            </section>
          </div>

          <div id="umb-status" class="umb-status" data-kind="info">就绪。先检测接口，或扫描 globalThis。</div>
          <div class="umb-hint">使用方法：在酒馆支持宏替换的位置输入 <code>{{your_macro_name}}</code>。宏名称由你在映射中自定义。</div>
        </div>
      </div>
    </section>
  `;
}


export function uiEscape(value) {
  return String(value ?? '').replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character]);
}

export function renderContextRootsMarkup(items = []) {
  if (!items.length) return '<div class="umb-empty">没有匹配的上下文字段。可以切换分类或修改搜索词。</div>';
  const grouped = new Map();
  for (const item of items) {
    if (!grouped.has(item.categoryLabel)) grouped.set(item.categoryLabel, []);
    grouped.get(item.categoryLabel).push(item);
  }
  return [...grouped.entries()].map(([label, groupItems]) => `
    <section class="umb-context-category">
      <h4>${uiEscape(label)} <small>${groupItems.length} 个字段</small></h4>
      <div class="umb-context-root-grid">${groupItems.map(item => `
        <article class="umb-context-root" data-context-key="${uiEscape(item.key)}">
          <div class="umb-context-root-main"><code>${uiEscape(item.key)}</code><small>${uiEscape(item.type)} · ${uiEscape(item.preview)}</small></div>
          <div class="umb-context-root-actions">
            <button type="button" class="menu_button" data-action="browse-context-root" ${item.traversable ? '' : 'disabled'}>浏览</button>
            <button type="button" class="menu_button" data-action="add-context-macro" ${item.macroAvailable ? '' : 'disabled'}>创建宏</button>
          </div>
        </article>`).join('')}</div>
    </section>`).join('');
}

export function renderContextPathsMarkup({ containers = [], values = [] } = {}) {
  const renderRows = (items, kind) => items.map(item => `
    <article class="umb-context-path ${kind === 'container' ? 'is-container' : 'is-value'}" data-context-path="${uiEscape(item.path)}">
      <div class="umb-context-path-main">
        <code>${uiEscape(item.keyLabel || item.path)}</code>
        <small>${uiEscape(item.path)} · ${uiEscape(item.type)} · ${uiEscape(item.preview)}</small>
      </div>
      <div class="umb-context-path-actions">
        ${kind === 'container' ? `<button type="button" class="menu_button" data-action="enter-context-path">进入</button>` : ''}
        <button type="button" class="menu_button" data-action="copy-context-path">复制路径</button>
        <button type="button" class="menu_button" data-action="add-context-path-macro" ${item.macroAvailable === false ? 'disabled' : ''}>${kind === 'container' ? '创建整个对象宏' : '创建宏'}</button>
      </div>
    </article>`).join('');
  if (!containers.length && !values.length) return '<div class="umb-empty">当前层级没有匹配字段。清除搜索词，或切换到其他页。</div>';
  return `${containers.length ? `<section class="umb-context-path-group"><h4>可进入的对象与数组 <small>${containers.length} 项</small></h4>${renderRows(containers, 'container')}</section>` : ''}
    ${values.length ? `<section class="umb-context-path-group"><h4>单个数据值 <small>${values.length} 项</small></h4>${renderRows(values, 'value')}</section>` : ''}`;
}

export function renderContextPagerMarkup({ page = 0, total = 0, pageSize = 60, truncated = false } = {}) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  return `<div class="umb-context-pager-info">第 ${page + 1} / ${pages} 页 · ${Number(total).toLocaleString()} 项${truncated ? ' · 已达到枚举上限，结果可能不完整' : ''}</div>
    <div class="umb-context-pager-actions">
      <button type="button" class="menu_button" data-action="context-page-prev" ${page <= 0 ? 'disabled' : ''}>上一页</button>
      <button type="button" class="menu_button" data-action="context-page-next" ${(page + 1) * pageSize >= total ? 'disabled' : ''}>下一页</button>
      <button type="button" class="menu_button" data-action="context-page-last" ${total <= pageSize || page >= pages - 1 ? 'disabled' : ''}>最新 / 最后一页</button>
    </div>`;
}

export function renderChatSearchResultsMarkup(results = []) {
  if (!results.length) return '';
  return results.map(result => `
    <article class="umb-chat-search-result" data-chat-path="${uiEscape(result.path)}" data-chat-wildcard-path="${uiEscape(result.wildcardPath || result.path)}">
      <div class="umb-chat-search-result-head"><code>${uiEscape(result.path)}</code><small>${uiEscape(result.messageLabel || '')}</small></div>
      <div class="umb-chat-search-wildcard"><small>跨消息路径：</small><code>${uiEscape(result.wildcardPath || result.path)}</code></div>
      <pre>${uiEscape(result.snippet || '')}</pre>
      <div class="umb-chat-search-result-actions">
        <button type="button" class="menu_button" data-action="copy-chat-path">复制通配路径</button>
        <button type="button" class="menu_button" data-action="browse-chat-path">定位到此消息</button>
        <button type="button" class="menu_button" data-action="add-chat-path-macro">创建通配宏</button>
      </div>
    </article>`).join('');
}


export function renderMethodsOptionsMarkup(methods = [], selected = '') {
  return '<option value="">选择一个接口方法…</option>' + methods.map(item =>
    `<option value="${uiEscape(item.name)}" ${item.name === selected ? 'selected' : ''}>${uiEscape(item.name)}()</option>`
  ).join('');
}

export function renderDataPathOptionsMarkup(paths = [], selectedPath = '') {
  return '<option value="">选择返回数据字段…</option>' + paths.map(item => {
    const label = `${item.path}  [${item.type}]`;
    return `<option value="${uiEscape(item.path)}" ${item.path === selectedPath ? 'selected' : ''}>${uiEscape(label)}</option>`;
  }).join('');
}

export function renderGlobalResultsMarkup({ visible = [], total = 0, remaining = 0, truncated = false, hasScanned = false, maxResults = 1000, maxNodes = 5000 } = {}) {
  if (!hasScanned) return '<div class="umb-muted">尚未扫描 globalThis。</div>';
  if (!visible.length) return '<div class="umb-muted">没有匹配的全局对象路径。可以切换为「全部对象」或修改搜索词。</div>';
  const rows = visible.map(item => `
    <div class="umb-global-item">
      <div class="umb-global-copy"><code>${uiEscape(item.path)}</code><small>${item.methods.length} 个公开方法 · ${item.keyCount} 个自有字段${item.likelyExtensionBridge ? ' · 可能是扩展接口' : ''}</small></div>
      <button type="button" class="menu_button" data-action="connect-global" data-path="${uiEscape(item.path)}">连接</button>
    </div>`).join('');
  const more = remaining > 0 ? `<button type="button" class="menu_button umb-global-more" data-action="show-more-global">继续显示（还剩 ${remaining} 项）</button>` : '';
  const capNote = truncated ? `<div class="umb-hint">扫描已达到保护上限（最多 ${maxResults} 个候选项 / ${maxNodes} 个对象）。可缩小扫描深度，或直接填写已知接口路径。</div>` : '';
  return `<div class="umb-global-count">匹配 ${total} 项，当前显示 ${visible.length} 项</div>${rows}${more}${capNote}`;
}

export function renderFilterRowsMarkup(filters = []) {
  if (!filters.length) return '<div class="umb-muted">尚未添加筛选条件。添加后可选择 AND（全部满足）或 OR（满足任一）。</div>';
  const ops = [
    ['equals', '等于'], ['not_equals', '不等于'], ['contains', '包含文本 / 数组含成员'],
    ['starts_with', '开头是'], ['ends_with', '结尾是'],
    ['exists', '存在'], ['not_exists', '不存在'],
    ['truthy', '为真值'], ['falsy', '为假值'], ['nonempty', '非空（含数据）'], ['empty', '为空（无数据）'],
    ['gt', '大于'], ['gte', '大于等于'], ['lt', '小于'], ['lte', '小于等于'],
    ['regex', '正则匹配'],
  ];
  const types = [['string', '文本'], ['number', '数字'], ['boolean', '布尔值'], ['null', 'Null']];
  return filters.map(filter => `
    <div class="umb-filter" data-filter-id="${uiEscape(filter.id)}">
      <label>字段路径<input type="text" data-filter-field="key" value="${uiEscape(filter.key)}" placeholder="例如 role；标量数组用 $value"></label>
      <label>比较方式<select data-filter-field="op">${ops.map(([value, label]) => `<option value="${value}" ${filter.op === value ? 'selected' : ''}>${label}</option>`).join('')}</select></label>
      <label>值类型<select data-filter-field="valueType">${types.map(([value, label]) => `<option value="${value}" ${filter.valueType === value ? 'selected' : ''}>${label}</option>`).join('')}</select></label>
      <label>比较值<input type="text" data-filter-field="value" value="${uiEscape(filter.value)}" placeholder="例如 user、照片、true"></label>
      <button type="button" class="menu_button umb-small-danger" data-action="remove-filter" aria-label="删除此筛选条件" title="删除此筛选条件">×</button>
    </div>`).join('');
}

export function renderMappingCardMarkup({
  mapping, rulesMarkup = '', preview = '', previewBadgeText = '', previewOk = false,
  previewMeta = '', origin = '', categoryChip = '', previewButtonLabel = '切换到此接口并测试', asyncStatus = null,
} = {}) {
  const liveSource = ['prompt_registry', 'st_context', 'st_global'].includes(mapping.sourceType);
  const sourceFields = mapping.sourceType === 'prompt_registry'
    ? `<label>数据来源<input type="text" value="酒馆提示词注入注册表" readonly></label><label>注入 ID<input type="text" value="${uiEscape(mapping.sourceKey)}" readonly></label>`
    : mapping.sourceType === 'st_context'
      ? `<label>数据来源<input type="text" value="SillyTavern.getContext()（实时上下文）" readonly></label><label>上下文分组<input type="text" value="${uiEscape(mapping.category || '酒馆上下文')}" readonly></label>`
      : mapping.sourceType === 'st_global'
        ? `<label>数据来源<input type="text" value="SillyTavern 全局 API 对象（实时）" readonly></label><label>API 对象路径<input type="text" value="SillyTavern" readonly></label>`
        : `<label>来源接口路径<input type="text" data-field="bridgePath" value="${uiEscape(mapping.bridgePath)}" placeholder="例如 qqj_v3_public_bridge_v1"></label>`;
  const methodField = liveSource ? '' : `<label>接口方法<input type="text" data-field="method" value="${uiEscape(mapping.method)}" placeholder="例如 getPromptSnapshot"></label>`;
  const argsField = liveSource ? '' : `<label class="umb-wide">方法参数（JSON 数组）<input type="text" data-field="argsText" value="${uiEscape(mapping.argsText)}" placeholder="[]"></label>`;
  const promptFilterNotice = mapping.sourceType === 'prompt_registry' && mapping.promptFilterAcknowledged
    ? '<div class="umb-notice"><b>条件注入提醒：</b>此条目原本带有 filter。当前宏读取注册表的原始 value，不执行来源插件的过滤条件；请只在确认需要时使用。</div>'
    : '';
  const previewBadge = `<span class="umb-preview-badge ${previewOk ? 'umb-preview-ok' : 'umb-preview-warn'}">${uiEscape(previewBadgeText)}</span>`;
  return `
    <details class="umb-mapping" data-id="${uiEscape(mapping.id)}" data-ui-state-key="mapping:${uiEscape(mapping.id)}">
      <summary class="umb-mapping-summary">
        <code>{{${uiEscape(mapping.name || 'macro_name')}}}</code>
        ${!liveSource ? `<small class="umb-async-summary-status" data-role="async-cache-summary" data-kind="${uiEscape(asyncStatus?.kind || '')}" ${asyncStatus ? '' : 'hidden'}>${uiEscape(asyncStatus?.shortText || '')}</small>` : ''}
        <span class="umb-map-origin">${uiEscape(origin)}</span>
        <small class="umb-category-chip">${uiEscape(categoryChip)}</small>
      </summary>
      <div class="umb-mapping-body">
        <div class="umb-mapping-head">
          <label class="umb-check"><input type="checkbox" data-field="enabled" ${mapping.enabled ? 'checked' : ''}> 启用此宏</label>
          <button type="button" class="menu_button umb-remove" data-action="remove">删除宏</button>
        </div>
        ${!liveSource ? `<div class="umb-async-status" data-role="async-cache-status" data-kind="${uiEscape(asyncStatus?.kind || '')}" ${asyncStatus ? '' : 'hidden'}>${uiEscape(asyncStatus?.text || '')}</div>` : ''}
        <div class="umb-grid">
          <label>宏名称<input type="text" data-field="name" value="${uiEscape(mapping.name)}" placeholder="例如 memory_recall"></label>
          ${sourceFields}
          <label>自定义分类（可选）<input type="text" data-field="category" value="${uiEscape(mapping.category)}" placeholder="留空则按来源自动归类"></label>
          ${methodField}
          <label class="umb-wide">数据路径<input type="text" data-field="path" value="${uiEscape(mapping.path)}" placeholder="例如 recall.text 或 memory.floors[].summary"></label>
          <details class="umb-advanced umb-wide umb-record-query" data-ui-state-key="records:${uiEscape(mapping.id)}" ${mapping.elementFilters.length || mapping.elementPositionMode !== 'none' || mapping.elementSelection !== 'all' || mapping.elementValuePath ? 'open' : ''}>
            <summary>记录筛选与集合处理（可选）</summary>
            <div class="umb-record-flow">
              <div class="umb-record-stage">
                <div class="umb-record-stage-head">
                  <b>1. 按字段筛选</b>
                  <small>先决定哪些记录符合条件</small>
                </div>
                <div class="umb-filter-list">${renderFilterRowsMarkup(mapping.elementFilters)}</div>
                <div class="umb-record-controls">
                  <label>条件组合<select data-field="elementFilterMode">
                    <option value="all" ${mapping.elementFilterMode === 'all' ? 'selected' : ''}>AND（全部条件都满足）</option>
                    <option value="any" ${mapping.elementFilterMode === 'any' ? 'selected' : ''}>OR（满足任一条件）</option>
                  </select></label>
                  <button type="button" class="menu_button umb-small" data-action="add-filter">+ 添加筛选条件</button>
                </div>
              </div>

              <div class="umb-record-stage">
                <div class="umb-record-stage-head">
                  <b>2. 按位置截取</b>
                  <small>按数组当前顺序保留或移除记录</small>
                </div>
                <div class="umb-grid">
                  <label>位置处理<select data-field="elementPositionMode">
                    <option value="none" ${mapping.elementPositionMode === 'none' ? 'selected' : ''}>不处理位置</option>
                    <option value="keep_first" ${mapping.elementPositionMode === 'keep_first' ? 'selected' : ''}>只保留开头 N 条</option>
                    <option value="keep_last" ${mapping.elementPositionMode === 'keep_last' ? 'selected' : ''}>只保留结尾 N 条</option>
                    <option value="remove_first" ${mapping.elementPositionMode === 'remove_first' ? 'selected' : ''}>移除开头 N 条</option>
                    <option value="remove_last" ${mapping.elementPositionMode === 'remove_last' ? 'selected' : ''}>移除结尾 N 条</option>
                  </select></label>
                  <label>数量 N<input type="number" min="0" step="1" data-field="elementPositionCount" value="${uiEscape(mapping.elementPositionCount)}"></label>
                </div>
              </div>

              <div class="umb-record-stage">
                <div class="umb-record-stage-head">
                  <b>3. 选择最终结果</b>
                  <small>确定返回全部记录、某一条记录或其中一个字段</small>
                </div>
                <div class="umb-grid">
                  <label>保留结果<select data-field="elementSelection">
                    <option value="all" ${mapping.elementSelection === 'all' ? 'selected' : ''}>全部匹配记录</option>
                    <option value="first" ${mapping.elementSelection === 'first' ? 'selected' : ''}>第一条匹配记录</option>
                    <option value="last" ${mapping.elementSelection === 'last' ? 'selected' : ''}>最后一条匹配记录（按数组顺序）</option>
                    <option value="firstValue" ${mapping.elementSelection === 'firstValue' ? 'selected' : ''}>第一个非空值（按数组顺序）</option>
                    <option value="lastValue" ${mapping.elementSelection === 'lastValue' ? 'selected' : ''}>最后一个非空值（按数组顺序）</option>
                    <option value="latest" ${mapping.elementSelection === 'latest' ? 'selected' : ''}>按时间字段选最新一条</option>
                    <option value="latestValue" ${mapping.elementSelection === 'latestValue' ? 'selected' : ''}>按时间选最新的非空值</option>
                  </select></label>
                  <label>提取字段路径（可选）<input type="text" data-field="elementValuePath" value="${uiEscape(mapping.elementValuePath)}" placeholder="例如 name、$value、@lastNonEmpty"></label>
                </div>
                <details class="umb-advanced umb-record-latest" data-ui-state-key="latest-time:${uiEscape(mapping.id)}">
                  <summary>仅当选择「按时间选最新」时设置比较字段</summary>
                  <label>排序 / 时间字段路径<input type="text" data-field="elementSortPath" value="${uiEscape(mapping.elementSortPath)}" placeholder="例如 updatedAt 或 meta.timestamp"></label>
                  <div class="umb-hint">读取每条记录的这个字段并比较大小，选择值最大的记录。支持数字、数字字符串和可解析的日期字符串。它不看数组排列顺序；若数组本来就是按时间排序，使用上面的「最后一条」通常更简单。</div>
                </details>
              </div>
            </div>
            <div class="umb-record-note">执行顺序：字段筛选 → 位置截取 → 选择结果 → 提取字段。通配路径（如 <code>chat[].extra.prompt</code>）通常会得到字符串数组；筛选标量数组时，字段路径填写 <code>$value</code>。可使用「非空（含数据）」跳过空字符串，再选「最后一个非空值」。如果每条记录内部还是数组，提取字段可用 <code>@last</code> 或 <code>@lastNonEmpty</code> 取其末项。</div>
          </details>
          <label>输出格式<select data-field="format">
            <option value="auto" ${mapping.format === 'auto' ? 'selected' : ''}>自动（标量直出；数组 / 对象为 JSON）</option>
            <option value="text" ${mapping.format === 'text' ? 'selected' : ''}>文本（对象转 JSON；数组拼接元素）</option>
            <option value="structured" ${mapping.format === 'structured' ? 'selected' : ''}>结构化文本（键值分行）</option>
            <option value="json" ${mapping.format === 'json' ? 'selected' : ''}>格式化 JSON</option>
            <option value="template" ${mapping.format === 'template' ? 'selected' : ''}>自定义模板</option>
          </select></label>
          ${argsField}
        </div>
        ${promptFilterNotice}
        <div class="umb-hint"><b>输出格式怎么选：</b>「自动」会直接输出字符串 / 数字，数组和对象输出 JSON。「文本」会拼接数组元素，顶层对象输出 JSON；数组里的对象元素会排成键值文本。「结构化文本」会把顶层对象也递归展开为“字段名：字段值”，适合给模型阅读。「格式化 JSON」保留明确的 JSON 结构。</div>
        <details class="umb-advanced" data-ui-state-key="status:${uiEscape(mapping.id)}"><summary>状态检查与数据过滤</summary>
          <div class="umb-grid">
            <label>就绪状态路径<input type="text" data-field="statusPath" value="${uiEscape(mapping.statusPath)}" placeholder="例如 status；留空则不检查"></label>
            <label>状态判断<select data-field="statusOperator">
              <option value="equals" ${mapping.statusOperator === 'equals' ? 'selected' : ''}>等于指定值</option>
              <option value="not_equals" ${mapping.statusOperator === 'not_equals' ? 'selected' : ''}>不等于指定值</option>
              <option value="exists" ${mapping.statusOperator === 'exists' ? 'selected' : ''}>路径存在</option>
              <option value="truthy" ${mapping.statusOperator === 'truthy' ? 'selected' : ''}>为真值</option>
              <option value="falsy" ${mapping.statusOperator === 'falsy' ? 'selected' : ''}>为假值</option>
              <option value="nonempty" ${mapping.statusOperator === 'nonempty' ? 'selected' : ''}>非空</option>
              <option value="empty" ${mapping.statusOperator === 'empty' ? 'selected' : ''}>为空</option>
            </select></label>
            <label>预期状态值<input type="text" data-field="readyValue" value="${uiEscape(mapping.readyValue)}" placeholder="ready"></label>
            <label class="umb-wide">保留路径（每行一条；留空表示不过滤）<textarea data-field="includePaths" rows="2" placeholder="例如：\nsummary\npeople.*.name">${uiEscape(mapping.includePaths)}</textarea></label>
            <label class="umb-wide">排除路径（每行一条）<textarea data-field="excludePaths" rows="2" placeholder="例如：\n*.internalId\n**.metadata">${uiEscape(mapping.excludePaths)}</textarea></label>
            <label class="umb-wide">未获取到数据时返回<input type="text" data-field="fallback" value="${uiEscape(mapping.fallback)}" placeholder="留空则返回空文本"></label>
          </div>
          <div class="umb-hint">路径相对于当前选中的数据节点，而不是整个 Bridge。支持点分隔、数组通配符 <code>[]</code>、单层通配符 <code>*</code> 和跨层通配符 <code>**</code>。例如 <code>*.internalId</code> 或 <code>**.debug</code>。这些规则也会应用于自定义模板的输入数据。<b>单段路径（如 <code>name</code>）会自动匹配任意深度下的同名字段</b>，等价于 <code>**.name</code>，所以数据是 <code>items[].name</code> 时写 <code>name</code> 即可。</div>
        </details>
        <details class="umb-advanced" data-ui-state-key="regex:${uiEscape(mapping.id)}"><summary>正则清洗规则（Key / Value）</summary>
          <div class="umb-hint">规则按显示顺序依次执行。Key 清洗对象字段名（模板模式下，仅当对象字段名被结构化输出时生效；模板变量仍使用原始字段路径）；Value 清洗字符串、数字和布尔值的显示文本。模板模式下，Value 会在模板渲染完成后处理整段输出。标志支持 g、i、m、s、u、y。</div>
          <div class="umb-rules">${rulesMarkup || '<div class="umb-muted">尚未添加正则规则。</div>'}</div>
          <button type="button" class="menu_button" data-action="add-rule">添加正则规则</button>
        </details>
        <details class="umb-advanced" data-ui-state-key="format:${uiEscape(mapping.id)}" ${mapping.format === 'template' ? 'open' : ''}><summary>Object / Array 文本格式化</summary>
          <div class="umb-grid">
            <label class="umb-wide">对象模板<textarea data-field="objectTemplate" rows="2" placeholder="例如：姓名：{{name}}\n描述：{{description}}">${uiEscape(mapping.objectTemplate)}</textarea></label>
            <label class="umb-wide">数组项目模板<textarea data-field="arrayItemTemplate" rows="2" placeholder="例如：第{{@index}}项：{{summary}}">${uiEscape(mapping.arrayItemTemplate)}</textarea></label>
            <div class="umb-hint">支持 <code>{{字段}}</code>、<code>{{a.b}}</code>、<code>{{this}}</code>、<code>{{@index}}</code>、<code>{{字段 || '默认值'}}</code>。不做条件判断；筛选请用上方"数组查询"。</div>
            <label>数组元素分隔符<input type="text" data-field="arraySeparator" value="${uiEscape(mapping.arraySeparator)}" placeholder="\n\n"></label>
            <label>对象字段分隔符<input type="text" data-field="fieldSeparator" value="${uiEscape(mapping.fieldSeparator)}" placeholder="\n"></label>
            <label class="umb-check"><input type="checkbox" data-field="omitNull" ${mapping.omitNull ? 'checked' : ''}>忽略 null / undefined / 空值</label>
          </div>
          <div class="umb-hint">模板支持 <code>{{name}}</code>、嵌套路径 <code>{{profile.name}}</code>、当前项 <code>{{this}}</code> 和序号 <code>{{@index}}</code>。分隔符可输入 <code>\\n</code> 表示换行、<code>\\n\\n</code> 表示空一行。</div>
        </details>
        <div class="umb-preview-actions">${previewBadge}<button type="button" class="menu_button" data-action="configure-preview">${uiEscape(previewButtonLabel)}</button><button type="button" class="menu_button" data-action="view-mapping-output">完整查看</button></div>
        <div class="umb-preview-meta" data-role="mapping-preview-meta">${uiEscape(previewMeta)}</div>
        <pre class="umb-mapping-preview" data-role="mapping-preview">${uiEscape(preview || '尚无可预览的匹配测试数据。')}</pre>
        <div class="umb-mapping-foot">在提示词中使用 <code>{{${uiEscape(mapping.name || 'macro_name')}}}</code></div>
      </div>
    </details>`;
}

export function renderMappingGroupsMarkup(groups = []) {
  return groups.map(({ groupName, cards = [], collapsed = false }) => `
    <section class="umb-category-group" data-ui-state-key="group:${uiEscape(groupName)}" data-group-key="${uiEscape(groupName)}" data-collapsed="${collapsed}">
      <button type="button" class="umb-category-toggle" data-action="toggle-category" aria-expanded="${!collapsed}">
        <span>${uiEscape(groupName)} <small>· ${cards.length} 条宏</small></span>
        <span class="umb-category-toggle-state">${collapsed ? '展开＋' : '收起－'}</span>
      </button>
      <div class="umb-category-items" ${collapsed ? 'hidden' : ''}>${cards.join('')}</div>
    </section>`).join('');
}

export function renderPromptItemsMarkup(items = []) {
  const rows = items.map(item => `
    <article class="umb-prompt-item" data-prompt-key="${uiEscape(item.key)}">
      <div class="umb-prompt-item-main">
        <code>${uiEscape(item.key)}</code>
        <small>${uiEscape(item.position)} · depth ${uiEscape(item.depth ?? '—')} · role ${uiEscape(item.role ?? '—')}</small>
        <small>${Number(item.chars).toLocaleString()} 字符 · ${item.tokens === null ? '超长文本，跳过同步估算' : `约 ${Number(item.tokens).toLocaleString()} tokens`} · ${uiEscape(item.flags)}</small>
        ${item.hitSnippet ? `<small class="umb-prompt-hit">正文命中：${uiEscape(item.hitSnippet)}</small>` : ''}
      </div>
      <div class="umb-prompt-item-actions">
        <button type="button" class="menu_button" data-action="view-prompt">查看</button>
        <button type="button" class="menu_button" data-action="add-prompt-macro" ${item.actionDisabled ? 'disabled' : ''}>${uiEscape(item.actionLabel)}</button>
      </div>
    </article>`).join('');
  const more = items.remaining > 0 ? `<button type="button" class="menu_button umb-prompt-more" data-action="show-more-prompts">继续显示（还有 ${items.remaining} 条）</button>` : '';
  return rows + more;
}


export function renderCleanRulesMarkup(rules = []) {
  if (!rules.length) return '';
  return rules.map(rule => `
    <div class="umb-rule" data-rule-id="${uiEscape(rule.id)}">
      <label class="umb-rule-enable"><input type="checkbox" data-rule-field="enabled" ${rule.enabled ? 'checked' : ''}>启用</label>
      <select data-rule-field="target"><option value="value" ${rule.target === 'value' ? 'selected' : ''}>Value</option><option value="key" ${rule.target === 'key' ? 'selected' : ''}>Key</option><option value="both" ${rule.target === 'both' ? 'selected' : ''}>Key + Value</option></select>
      <input type="text" data-rule-field="pattern" value="${uiEscape(rule.pattern)}" placeholder="正则表达式">
      <input type="text" data-rule-field="replacement" value="${uiEscape(rule.replacement)}" placeholder="替换为">
      <input class="umb-flags" type="text" data-rule-field="flags" value="${uiEscape(rule.flags)}" placeholder="g">
      <button type="button" class="menu_button umb-small-danger" data-action="remove-rule">删除</button>
    </div>`).join('');
}

export function renderViewerLeafMarkup(label, type, text) {
  return `<div class="umb-tree-leaf-line"><span>${uiEscape(label)}</span><small>${uiEscape(type)}</small><code>${uiEscape(text)}</code></div>`;
}
export function renderViewerLimitMarkup(label, message) {
  return `<div class="umb-tree-limit">${uiEscape(label)}${label ? '：' : ''}${uiEscape(message)}</div>`;
}
export function renderViewerNodeMarkup(id, label, kindLabel) {
  return `<details class="umb-tree-node" data-viewer-node="${uiEscape(id)}"><summary><b>${uiEscape(label)}</b> <small>${uiEscape(kindLabel)} · 展开时加载</small></summary><div class="umb-tree-children" data-viewer-children="${uiEscape(id)}"></div></details>`;
}
export function renderViewerStartMarkup(maxNodes = 2500) {
  return `<div class="umb-viewer-start"><b>数据已就绪</b><p>为避免大型对象一次性生成大量 DOM 节点，树形视图会在展开字段时逐批加载，并最多在页面中显示 ${Number(maxNodes).toLocaleString()} 个节点；更大的数据请使用导出文件。</p><button type="button" class="menu_button" data-viewer-load-tree>加载树形结构</button></div>`;
}
export function renderViewerEmptyMarkup() {
  return '<div class="umb-muted">没有可枚举的数据字段。</div>';
}
export function renderViewerNodeLimitMarkup(maxNodes = 2500) {
  return `<div class="umb-tree-limit">为保护界面响应，树形视图最多显示 ${Number(maxNodes).toLocaleString()} 个节点。其余内容请使用「导出文件」或完整 JSON。</div>`;
}
