/*
 * This program is free software. It comes without any warranty, to
 * the extent permitted by applicable law. You can redistribute it
 * and/or modify it under the terms of the Do What The Fuck You Want
 * To Public License, Version 2, as published by Sam Hocevar. See
 * http://www.wtfpl.net/ for more details. 
 */

/*
 * Universal Macro Bridge 1.1.0
 * Discover JavaScript Bridge objects on globalThis and expose selected data
 * paths as user-defined SillyTavern macros.
 *
 * Safety model:
 * - Global scanning reads data property descriptors and never intentionally invokes getters.
 *   Proxy reflection traps cannot be guaranteed side-effect-free by JavaScript.
 * - Method scanning never executes methods.
 * - A method is invoked only by an explicit Test action or a macro expansion.
 * - User-provided templates are simple path substitutions; no eval/Function().
 */

import { renderUiShell, renderContextRootsMarkup, renderContextPathsMarkup, renderContextPagerMarkup, renderChatSearchResultsMarkup, renderMethodsOptionsMarkup, renderDataPathOptionsMarkup, renderGlobalResultsMarkup, renderMappingCardMarkup, renderMappingGroupsMarkup, renderPromptItemsMarkup, renderCleanRulesMarkup, renderViewerLeafMarkup, renderViewerLimitMarkup, renderViewerNodeMarkup, renderViewerStartMarkup, renderViewerEmptyMarkup, renderViewerNodeLimitMarkup } from './ui.js';

const EXTENSION_KEY = 'universal_macro_bridge';
// SillyTavern loads extension entry points as ES modules; import.meta.url is the
// stable way to resolve sibling assets for both user-scoped and global installs.
const EXTENSION_BASE_URL = new URL('.', import.meta.url).href;
const DEFAULT_SETTINGS = {
    globalPath: 'qqj_v3_public_bridge_v1',
    mappings: [],
    performanceLimits: {
        maxOutputChars: 200000,
        maxSerializeNodes: 50000,
        maxFilterDepth: 24,
        maxViewerNodes: 2500,
    },
    asyncCache: { ttlSeconds: 60, staleSeconds: 300 },
    uiState: {
        details: {},
        groups: {},
    },
};

// User-adjustable limits remain bounded by conservative hard ranges. Raising
// them can increase CPU / memory use, so values can never disable protection.
const PERFORMANCE_LIMIT_RANGES = Object.freeze({
    maxOutputChars: { min: 1000, max: 1000000, step: 1000, default: 200000 },
    maxSerializeNodes: { min: 1000, max: 200000, step: 1000, default: 50000 },
    maxFilterDepth: { min: 4, max: 128, step: 1, default: 24 },
    maxViewerNodes: { min: 100, max: 10000, step: 100, default: 2500 },
});

const MAX_PREVIEW_CHARS = 24000;
// Macro output has a higher independent safety cap; the viewer itself is not truncated.
const MAX_ARRAY_PATH_SAMPLES = 30;
const MAX_CONTEXT_PATHS = 900;
const CONTEXT_PATH_PAGE_SIZE = 60;
const MAX_CONTEXT_CHILDREN = 6000;
const CHAT_SEARCH_YIELD_NODES = 120;
const CHAT_SEARCH_MAX_RESULTS = 300;
const CHAT_SEARCH_MAX_MESSAGES = 5000;
const CHAT_SEARCH_MAX_NODES = 180000;
const CHAT_SEARCH_ARRAY_SAMPLES = 30;
const CHAT_SEARCH_MAX_NODES_PER_MESSAGE = 12000;
const CHAT_SEARCH_MAX_CHILDREN_PER_OBJECT = 3000;
const CHAT_SEARCH_UI_UPDATE_INTERVAL = 100;
const CHAT_SEARCH_MAX_CHARS = 20_000_000;
const VIEWER_CHILD_PAGE_SIZE = 60;
const EXPORT_YIELD_EVERY = 500;
const PROMPT_LIST_PAGE_SIZE = 120;
const MAX_SERIALIZE_NODES = PERFORMANCE_LIMIT_RANGES.maxSerializeNodes.default;
// Separate fixed budget prevents a shallow but extremely wide object from
// monopolizing the synchronous macro handler.
const MAX_FILTER_NODES = 100000;
const MAX_FILTER_ARRAY_ITEMS = 100000;
const MAX_DISCOVERED_PATHS = 1500;
const MAX_GLOBAL_NODES = 5000;
const MAX_GLOBAL_RESULTS = 1000;
const GLOBAL_RESULTS_PAGE_SIZE = 80;
const ASYNC_REFRESH_INTERVAL_MS = 1000;
const ASYNC_CACHE_RANGES = Object.freeze({
    ttlSeconds: { min: 5, max: 3600, step: 5, default: 60 },
    staleSeconds: { min: 0, max: 86400, step: 30, default: 300 },
});
const FORBIDDEN_KEYS = new Set(['__proto__', 'prototype', 'constructor']);
const SKIP_GLOBAL_KEYS = new Set([
    'window', 'self', 'globalThis', 'document', 'location', 'navigator', 'history',
    'localStorage', 'sessionStorage', 'indexedDB', 'caches', 'performance',
    'crypto', 'customElements', 'frames', 'parent', 'top', 'opener',
    'webkit', 'chrome', 'browser', 'process', 'require', 'module', 'exports',
    'SillyTavern', 'jQuery', '$', 'toastr', 'console', 'Intl', 'Reflect', 'Proxy',
    'Math', 'JSON', 'Object', 'Array', 'String', 'Number', 'Boolean', 'Function',
    'Date', 'RegExp', 'Map', 'Set', 'WeakMap', 'WeakSet', 'Promise', 'Symbol',
    'BigInt', 'Error', 'TypeError', 'SyntaxError', 'RangeError', 'URIError',
    'EvalError', 'AggregateError', 'ReferenceError', 'URL', 'URLSearchParams', 'Blob', 'File',
    'EventTarget', 'Node', 'Element', 'HTMLElement', 'ArrayBuffer', 'SharedArrayBuffer', 'DataView',
    'Int8Array', 'Uint8Array', 'Uint8ClampedArray', 'Int16Array', 'Uint16Array', 'Int32Array',
    'Uint32Array', 'Float32Array', 'Float64Array', 'BigInt64Array', 'BigUint64Array',
    'Atomics', 'WebAssembly', 'Iterator', 'AsyncIterator', 'FinalizationRegistry', 'WeakRef',
    'FileReader', 'XMLHttpRequest', 'fetch', 'queueMicrotask', 'setTimeout',
    'clearTimeout', 'setInterval', 'clearInterval', 'requestAnimationFrame',
    'cancelAnimationFrame', 'AbortController', 'Event', 'CustomEvent', 'Element',
    'Node', 'HTMLElement', 'MutationObserver', 'ResizeObserver', 'IntersectionObserver',
    'screen', 'speechSynthesis', 'visualViewport', 'external',
]);

// Built-in prototypes whose methods should never be treated as bridge methods.
// Skipping these keeps scans focused on user/extension objects instead of
// reporting push/pop/apply/call/then/etc. for every array, function and promise.
const BUILTIN_PROTOTYPES = new Set([
    Object.prototype, Function.prototype, Array.prototype, String.prototype,
    Number.prototype, Boolean.prototype, Date.prototype, RegExp.prototype,
    Map.prototype, Set.prototype, WeakMap.prototype, WeakSet.prototype,
    Promise.prototype, Error.prototype, EvalError.prototype, RangeError.prototype,
    ReferenceError.prototype, SyntaxError.prototype, TypeError.prototype, URIError.prototype,
    Event.prototype, EventTarget.prototype, Node.prototype, Element.prototype, HTMLElement.prototype,
    globalThis.ArrayBuffer?.prototype, globalThis.SharedArrayBuffer?.prototype, globalThis.DataView?.prototype,
    globalThis.Int8Array?.prototype, globalThis.Uint8Array?.prototype, globalThis.Uint8ClampedArray?.prototype,
    globalThis.Int16Array?.prototype, globalThis.Uint16Array?.prototype, globalThis.Int32Array?.prototype,
    globalThis.Uint32Array?.prototype, globalThis.Float32Array?.prototype, globalThis.Float64Array?.prototype,
    globalThis.BigInt64Array?.prototype, globalThis.BigUint64Array?.prototype,
    globalThis.FinalizationRegistry?.prototype, globalThis.WeakRef?.prototype,
    globalThis.Iterator?.prototype, globalThis.AsyncIterator?.prototype,
    globalThis.WebAssembly?.Module?.prototype, globalThis.WebAssembly?.Instance?.prototype,
].filter(Boolean));

let context;
let settings;
let macrosApi;
let registeredMacroNames = new Set();
let scanMethods = [];
let activeBridgePath = DEFAULT_SETTINGS.globalPath;
let lastTestResult = null;
let testRequestSequence = 0;
let lastTestMethod = '';
let lastTestBridgePath = '';
let lastTestArgsText = '[]';
let lastTestPaths = [];
let lastTestPathsTruncated = false;
let promptRegistryEntries = [];
let promptListPage = 0;
let viewerRawText = null;
let viewerValue = null;
let viewerNodeStore = new Map();
let viewerNodeSerial = 0;
let viewerRenderedCount = 0;
let viewerPreviousBodyOverflow = '';
let contextRootEntries = [];
let contextPathEntries = [];
let contextSelectedRoot = '';
let contextSourceMode = 'context';
let contextPathPage = 0;
// State for the active path, pagination totals and large-object enumeration.
let contextCurrentPath = '';
let contextPathTotal = 0;
let contextPathTruncated = false;
// Browser-like history for the hierarchical context explorer.
let contextPathHistory = [];
let contextPathHistoryIndex = -1;
let contextPathPageByPath = new Map();
let chatSearchRunId = 0;
let chatSearchActive = false;
let asyncResultCache = new Map(); // signature -> { value, updatedAt }
let knownAsyncSignatures = new Set();
let asyncRequestStates = new Map(); // signature -> { requestId, promise, isRefreshing, lastRequestedAt, lastError }
let globalScanResults = [];
let globalScanPage = 0;
let globalScanTruncated = false;
let globalScanHasRun = false;
let uiRoot = null;

function makeId() {
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
}

function cloneDefaultSettings() {
    return {
        globalPath: DEFAULT_SETTINGS.globalPath,
        mappings: [],
        performanceLimits: { ...DEFAULT_SETTINGS.performanceLimits },
        asyncCache: { ...DEFAULT_SETTINGS.asyncCache },
        uiState: { details: {}, groups: {} },
    };
}

function normalizePerformanceLimits(value) {
    const source = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
    const normalized = {};
    for (const [key, range] of Object.entries(PERFORMANCE_LIMIT_RANGES)) {
        const parsed = Number(source[key]);
        const candidate = Number.isFinite(parsed) ? Math.floor(parsed) : range.default;
        const clamped = Math.min(range.max, Math.max(range.min, candidate));
        normalized[key] = Math.round(clamped / range.step) * range.step;
        normalized[key] = Math.min(range.max, Math.max(range.min, normalized[key]));
    }
    return normalized;
}

function getPerformanceLimit(key) {
    const range = PERFORMANCE_LIMIT_RANGES[key];
    if (!range) return undefined;
    const configured = settings?.performanceLimits?.[key];
    return Number.isFinite(Number(configured)) ? Number(configured) : range.default;
}

function syncPerformanceLimitControls() {
    if (!uiRoot) return;
    const limits = normalizePerformanceLimits(settings?.performanceLimits);
    for (const key of Object.keys(PERFORMANCE_LIMIT_RANGES)) {
        const input = uiRoot.querySelector(`[data-performance-limit="${key}"]`);
        if (input) input.value = String(limits[key]);
    }
}

function applyPerformanceLimits(values = null, { reset = false } = {}) {
    const source = reset ? DEFAULT_SETTINGS.performanceLimits : values || {};
    settings.performanceLimits = normalizePerformanceLimits(source);
    syncPerformanceLimitControls();
    saveSettings();
    const limits = settings.performanceLimits;
    setStatus(`性能限制已保存：输出 ${limits.maxOutputChars.toLocaleString()} 字符、序列化 ${limits.maxSerializeNodes.toLocaleString()} 节点、筛选深度 ${limits.maxFilterDepth}、查看器 ${limits.maxViewerNodes.toLocaleString()} 节点。`, 'success');
}

function normalizeAsyncCacheSettings(value) {
    const source = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
    const normalized = {};
    for (const [key, range] of Object.entries(ASYNC_CACHE_RANGES)) {
        const number = Number(source[key]);
        normalized[key] = Number.isFinite(number)
            ? Math.max(range.min, Math.min(range.max, Math.round(number / range.step) * range.step))
            : range.default;
    }
    return normalized;
}

function syncAsyncCacheControls() {
    if (!uiRoot) return;
    const options = normalizeAsyncCacheSettings(settings?.asyncCache);
    for (const key of Object.keys(ASYNC_CACHE_RANGES)) {
        const input = uiRoot.querySelector(`[data-async-cache-setting="${key}"]`);
        if (input) input.value = String(options[key]);
    }
}

function applyAsyncCacheSettings(values = null, { reset = false } = {}) {
    settings.asyncCache = normalizeAsyncCacheSettings(reset ? DEFAULT_SETTINGS.asyncCache : values || {});
    syncAsyncCacheControls();
    saveSettings();
    updateAsyncStatusLabels();
    const options = settings.asyncCache;
    setStatus(`异步缓存设置已保存：有效期 ${options.ttlSeconds} 秒，过期后旧缓存最多继续使用 ${options.staleSeconds} 秒。`, 'success');
}

function normalizeUiState(value) {
    const source = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
    const detailsSource = source.details && typeof source.details === 'object' && !Array.isArray(source.details)
        ? source.details : {};
    const groupsSource = source.groups && typeof source.groups === 'object' && !Array.isArray(source.groups)
        ? source.groups : {};
    const details = {};
    const groups = {};

    for (const [key, open] of Object.entries(detailsSource)) {
        if (typeof key === 'string' && typeof open === 'boolean') details[key] = open;
    }
    for (const [key, collapsed] of Object.entries(groupsSource)) {
        if (typeof key === 'string' && typeof collapsed === 'boolean') groups[key] = collapsed;
    }
    return { details, groups };
}

function normalizeMapping(item, fallbackBridgePath = DEFAULT_SETTINGS.globalPath) {
    const cleanRules = Array.isArray(item.cleanRules) ? item.cleanRules : [];
    const elementFilters = Array.isArray(item.elementFilters) ? item.elementFilters : [];
    const filterOperators = [
        'equals', 'not_equals', 'contains', 'starts_with', 'ends_with',
        'exists', 'not_exists', 'truthy', 'falsy', 'nonempty', 'empty',
        'gt', 'gte', 'lt', 'lte', 'regex',
    ];

    return {
        id: String(item.id || makeId()),
        name: String(item.name || ''),
        sourceType: ['prompt_registry', 'st_context', 'st_global'].includes(item.sourceType) ? item.sourceType : 'bridge',
        sourceKey: typeof item.sourceKey === 'string' ? item.sourceKey : '',
        promptFilterAcknowledged: item.promptFilterAcknowledged === true,
        bridgePath: String(item.bridgePath || fallbackBridgePath || DEFAULT_SETTINGS.globalPath),
        category: String(item.category || ''),
        method: String(item.method || ''),
        path: String(item.path || ''),
        argsText: typeof item.argsText === 'string' ? item.argsText : '[]',

        format: ['auto', 'text', 'structured', 'json', 'template'].includes(item.format)
            ? item.format : 'auto',

        fallback: typeof item.fallback === 'string' ? item.fallback : '',
        statusPath: typeof item.statusPath === 'string' ? item.statusPath : '',

        statusOperator: [
            'equals', 'not_equals', 'exists', 'truthy',
            'falsy', 'nonempty', 'empty'
        ].includes(item.statusOperator) ? item.statusOperator : 'equals',

        readyValue: typeof item.readyValue === 'string' ? item.readyValue : 'ready',

        includePaths: typeof item.includePaths === 'string' ? item.includePaths : '',
        excludePaths: typeof item.excludePaths === 'string' ? item.excludePaths : '',

        objectTemplate: typeof item.objectTemplate === 'string' ? item.objectTemplate : '',
        arrayItemTemplate: typeof item.arrayItemTemplate === 'string' ? item.arrayItemTemplate : '',

        arraySeparator: typeof item.arraySeparator === 'string' ? item.arraySeparator : '\\n',
        fieldSeparator: typeof item.fieldSeparator === 'string' ? item.fieldSeparator : '\\n',

        omitNull: item.omitNull !== false,

        // 数组数组查询。保留旧版本 key/op/value 数据，同时补充类型与选择策略。
        elementFilters: elementFilters
            .filter(f => f && typeof f === 'object')
            .map(f => {
                const rawOp = String(f.op || 'equals');
                const aliases = { eq: 'equals', neq: 'not_equals', gte: 'gte', lte: 'lte' };
                const op = aliases[rawOp] || rawOp;
                return {
                    id: String(f.id || makeId()),
                    key: String(f.key ?? f.path ?? ''),
                    op: filterOperators.includes(op) ? op : 'equals',
                    valueType: ['string', 'number', 'boolean', 'null'].includes(f.valueType)
                        ? f.valueType : 'string',
                    value: f.value ?? '',
                };
            }),

        elementFilterMode: item.elementFilterMode === 'any' ? 'any' : 'all',
        elementSelection: ['all', 'first', 'last', 'firstValue', 'lastValue', 'latest', 'latestValue'].includes(item.elementSelection)
            ? item.elementSelection : 'all',
        elementSortPath: typeof item.elementSortPath === 'string' ? item.elementSortPath : '',
        elementPositionMode: ['none', 'keep_first', 'keep_last', 'remove_first', 'remove_last'].includes(item.elementPositionMode)
            ? item.elementPositionMode : 'none',
        elementPositionCount: Math.max(0, Math.min(100000, Number.isFinite(Number(item.elementPositionCount)) ? Math.floor(Number(item.elementPositionCount)) : 1)),
        elementValuePath: typeof item.elementValuePath === 'string' ? item.elementValuePath : '',

        // 正则清洗规则
        cleanRules: cleanRules
            .filter(rule => rule && typeof rule === 'object')
            .map(rule => ({
                id: String(rule.id || makeId()),
                target: ['key', 'value', 'both'].includes(rule.target)
                    ? rule.target : 'value',
                pattern: String(rule.pattern || ''),
                replacement: String(rule.replacement ?? ''),
                flags: String(rule.flags || 'g').replace(/[^gimsuy]/g, '').slice(0, 6),
                enabled: rule.enabled !== false,
            })),

        enabled: item.enabled !== false,
    };
}
function getSettings() {
    const { extensionSettings } = context;
    if (!extensionSettings[EXTENSION_KEY] || typeof extensionSettings[EXTENSION_KEY] !== 'object') {
        extensionSettings[EXTENSION_KEY] = cloneDefaultSettings();
    }
    const current = extensionSettings[EXTENSION_KEY];
    if (typeof current.globalPath !== 'string') current.globalPath = DEFAULT_SETTINGS.globalPath;
    if (!Array.isArray(current.mappings)) current.mappings = [];
    current.performanceLimits = normalizePerformanceLimits(current.performanceLimits);
    current.asyncCache = normalizeAsyncCacheSettings(current.asyncCache);
    current.mappings = current.mappings.filter(item => item && typeof item === 'object').map(item => normalizeMapping(item, current.globalPath));
    current.uiState = normalizeUiState(current.uiState);
    return current;
}

function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, character => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    })[character]);
}

function notify(message, type = 'info') {
    if (globalThis.toastr && typeof globalThis.toastr[type] === 'function') {
        globalThis.toastr[type](message, 'Universal Macro Bridge');
    } else {
        console[type === 'error' ? 'error' : 'log'](`[Universal Macro Bridge] ${message}`);
    }
}

function saveSettings() {
    context.saveSettingsDebounced();
}

function bindPersistentDetails(root) {
    if (!root) return;
    for (const detail of root.querySelectorAll('details[data-ui-state-key]')) {
        // Replace a previous handler if the extension is re-initialized in-place.
        if (typeof detail.__umbUiStateToggleHandler === 'function') {
            detail.removeEventListener('toggle', detail.__umbUiStateToggleHandler);
        }
        const handler = () => {
            // Ignore queued toggle events from nodes that have since been replaced.
            if (!detail.isConnected || !root.contains(detail)) return;
            const key = detail.dataset.uiStateKey;
            if (!key) return;
            settings.uiState.details[key] = Boolean(detail.open);
            saveSettings();
        };
        detail.__umbUiStateToggleHandler = handler;
        detail.addEventListener('toggle', handler);
    }
}

function restorePersistentDetails(root) {
    if (!root) return;
    for (const detail of root.querySelectorAll('details[data-ui-state-key]')) {
        const key = detail.dataset.uiStateKey;
        if (Object.prototype.hasOwnProperty.call(settings.uiState.details, key)) {
            detail.open = settings.uiState.details[key];
        }
    }
    bindPersistentDetails(root);
}

function clearMappingUiState(mappingId) {
    const suffix = `:${mappingId}`;
    for (const key of Object.keys(settings.uiState.details)) {
        if (key === `mapping:${mappingId}` || key.endsWith(suffix)) {
            delete settings.uiState.details[key];
        }
    }
}

function safeOwnDescriptor(object, key) {
    try { return object == null ? undefined : Object.getOwnPropertyDescriptor(object, key); }
    catch { return undefined; }
}

function safeDescriptorValue(object, key) {
    if (object == null || FORBIDDEN_KEYS.has(String(key))) return undefined;
    let cursor = Object(object);
    let depth = 0;
    while (cursor && depth < 8) {
        let descriptor;
        try {
            descriptor = Object.getOwnPropertyDescriptor(cursor, key);
        } catch {
            return undefined;
        }
        if (descriptor) return Object.prototype.hasOwnProperty.call(descriptor, 'value') ? descriptor.value : undefined;
        try {
            cursor = Object.getPrototypeOf(cursor);
        } catch {
            return undefined;
        }
        depth += 1;
    }
    return undefined;
}

function normalizeGlobalPath(path) {
    let normalized = String(path || '').trim();
    normalized = normalized.replace(/^(globalThis|window)\./, '');
    if (!normalized) throw new Error('请填写全局对象路径。');
    const parts = normalized.split('.');
    if (parts.some(part => !/^[A-Za-z_$][\w$]*$/.test(part) || FORBIDDEN_KEYS.has(part))) {
        throw new Error('对象路径格式无效。请使用点分隔的属性路径，例如 myExtension.memoryBridge。');
    }
    return parts;
}

function resolveGlobalObject(path = settings.globalPath) {
    const parts = normalizeGlobalPath(path);
    let current = globalThis;
    for (const part of parts) {
        current = safeDescriptorValue(current, part);
        if (current === undefined || current === null) {
            throw new Error(`找不到可安全读取的全局对象路径：${parts.join('.')}（属性不存在，或为 accessor 属性，出于安全未读取）`);
        }
    }
    if ((typeof current !== 'object' && typeof current !== 'function') || current === null) {
        throw new Error(`路径 ${parts.join('.')} 指向的值不是对象。`);
    }
    if (current === globalThis) {
        throw new Error('路径指向 globalThis 自身，请填写具体的全局对象路径，例如 myExtension.memoryBridge。');
    }
    return current;
}

function discoverMethods(object) {
    const discovered = new Map();
    let prototype = object;
    let depth = 0;
    while (prototype && !BUILTIN_PROTOTYPES.has(prototype) && depth < 5) {
        let keys = [];
        try { keys = Object.getOwnPropertyNames(prototype); } catch { break; }
        for (const key of keys) {
            if (FORBIDDEN_KEYS.has(key) || key === 'constructor' || key.startsWith('_') || discovered.has(key)) continue;
            try {
                const descriptor = Object.getOwnPropertyDescriptor(prototype, key);
                if (descriptor && Object.prototype.hasOwnProperty.call(descriptor, 'value') && typeof descriptor.value === 'function') {
                    discovered.set(key, { name: key, depth });
                }
            } catch { /* proxy or exotic property: ignore */ }
        }
        try { prototype = Object.getPrototypeOf(prototype); } catch { break; }
        depth += 1;
    }
    return [...discovered.values()].sort((a, b) => a.name.localeCompare(b.name));
}

function scanGlobalThis(maxDepth = 3) {
    const results = [];
    const visited = new WeakSet();
    let inspected = 0;

    function walk(value, path, depth) {
        if (inspected >= MAX_GLOBAL_NODES || results.length >= MAX_GLOBAL_RESULTS || depth > maxDepth) return;
        if ((typeof value !== 'object' && typeof value !== 'function') || value === null) return;
        if (visited.has(value)) return;
        visited.add(value);
        inspected += 1;

        let methods = [];
        try { methods = discoverMethods(value); } catch { methods = []; }
        let ownKeys = [];
        try { ownKeys = Object.keys(value); } catch { ownKeys = []; }
        if (path && (methods.length > 0 || (depth <= 2 && ownKeys.length > 0))) {
            results.push({ path, methods: methods.map(item => item.name), keyCount: ownKeys.length, depth, likelyExtensionBridge: typeof value === 'object' && value !== null && methods.length > 0 });
        }
        if (depth >= maxDepth) return;

        let descriptors;
        try { descriptors = Object.getOwnPropertyDescriptors(value); } catch { return; }
        for (const [key, descriptor] of Object.entries(descriptors)) {
            if (inspected >= MAX_GLOBAL_NODES || results.length >= MAX_GLOBAL_RESULTS) break;
            if (SKIP_GLOBAL_KEYS.has(key) || FORBIDDEN_KEYS.has(key) || key.startsWith('_')) continue;
            if (!descriptor || !Object.prototype.hasOwnProperty.call(descriptor, 'value')) continue; // never invoke getters
            const child = descriptor.value;
            if ((typeof child !== 'object' && typeof child !== 'function') || child === null) continue;
            if (!/^[A-Za-z_$][\w$]*$/.test(key)) continue;
            walk(child, path ? `${path}.${key}` : key, depth + 1);
        }
    }

    let descriptors;
    try { descriptors = Object.getOwnPropertyDescriptors(globalThis); } catch (error) {
        throw new Error(`无法枚举 globalThis：${error.message || error}`);
    }
    for (const [key, descriptor] of Object.entries(descriptors)) {
        if (inspected >= MAX_GLOBAL_NODES || results.length >= MAX_GLOBAL_RESULTS) break;
        if (SKIP_GLOBAL_KEYS.has(key) || FORBIDDEN_KEYS.has(key) || key.startsWith('_')) continue;
        if (!descriptor || !Object.prototype.hasOwnProperty.call(descriptor, 'value')) continue;
        const value = descriptor.value;
        if ((typeof value !== 'object' && typeof value !== 'function') || value === null) continue;
        if (!/^[A-Za-z_$][\w$]*$/.test(key)) continue;
        walk(value, key, 1);
    }
    const truncated = inspected >= MAX_GLOBAL_NODES || results.length >= MAX_GLOBAL_RESULTS;
    return { results, inspected, truncated };
}

function parseArgs(text) {
    const parsed = JSON.parse(text || '[]');
    if (!Array.isArray(parsed)) throw new Error('方法参数必须是 JSON 数组，例如 [] 或 ["关键词"]。');
    return parsed;
}

function callBridgeMethod(methodName, args = [], bridgePath = settings.globalPath) {
    const bridge = resolveGlobalObject(bridgePath);
    const method = safeDescriptorValue(bridge, methodName);
    if (typeof method !== 'function') throw new Error(`接口方法 ${methodName} 不存在或不是可安全读取的函数。`);
    return method.apply(bridge, args);
}

function asyncSignature(methodName, argsText, bridgePath = settings.globalPath) {
    return `${bridgePath}::${methodName}|${argsText}`;
}

function parsePath(path) {
    const text = String(path || '').trim();
    if (!text) return [];
    return text.replace(/\[(\d+)\]/g, '.$1').replace(/\[\]/g, '.*').split('.').filter(Boolean);
}

function readPath(source, path) {
    if (String(path || '').trim() === '@root') return source;
    const tokens = parsePath(path);
    function visit(current, index) {
        if (index >= tokens.length) return current;
        const token = tokens[index];
        if (token === '*' || token === '[]') {
            if (Array.isArray(current)) {
                const length = Number(safeDescriptorValue(current, 'length')) || 0;
                const values = [];
                for (let i = 0; i < length; i += 1) {
                    const descriptor = safeOwnDescriptor(current, String(i));
                    values.push(descriptor && Object.prototype.hasOwnProperty.call(descriptor, 'value')
                        ? visit(descriptor.value, index + 1) : undefined);
                }
                return values;
            }
            if (current && typeof current === 'object') {
                let keys = [];
                try { keys = Object.keys(current); } catch { return undefined; }
                return keys.map(key => visit(safeDescriptorValue(current, key), index + 1));
            }
            return undefined;
        }
        const next = safeDescriptorValue(current, token);
        return visit(next, index + 1);
    }
    return visit(source, 0);
}

function snapshotForDisplay(value, state = { active: new WeakMap(), nextId: 1, nodes: 0, maxNodes: getPerformanceLimit('maxSerializeNodes') }, depth = 0) {
    state.nodes = (state.nodes || 0) + 1;
    const nodeLimit = Number(state.maxNodes) || MAX_SERIALIZE_NODES;
    if (state.nodes > nodeLimit) return '[节点上限]';
    if (value === null || typeof value === 'string' || typeof value === 'boolean' || typeof value === 'number') return value;
    if (value === undefined) return '[undefined]';
    if (typeof value === 'bigint') return `${value}n`;
    if (typeof value === 'symbol') return String(value);
    if (typeof value === 'function') return `[Function${value.name ? `: ${value.name}` : ''}]`;
    if (depth > 40) return '[深度限制]';
    if (typeof value !== 'object') return String(value);

    if (state.active.has(value)) return `[Circular → ${state.active.get(value)}]`;
    const id = `#${state.nextId++}`;
    state.active.set(value, id);
    let result;
    try {
        if (value instanceof Date) {
            const time = Date.prototype.getTime.call(value);
            return Number.isFinite(time) ? `Date(${new Date(time).toISOString()})` : 'Date(Invalid)';
        }
        if (value instanceof Map) {
            const entries = [];
            const iterator = Map.prototype.entries.call(value);
            while (state.nodes < nodeLimit) {
                const next = iterator.next();
                if (next.done) break;
                entries.push([
                    snapshotForDisplay(next.value[0], state, depth + 1),
                    snapshotForDisplay(next.value[1], state, depth + 1),
                ]);
            }
            if (entries.length < value.size) entries.push(`[其余 ${value.size - entries.length} 项省略]`);
            result = { '[Map entries]': entries };
        } else if (value instanceof Set) {
            const values = [];
            const iterator = Set.prototype.values.call(value);
            while (state.nodes < nodeLimit) {
                const next = iterator.next();
                if (next.done) break;
                values.push(snapshotForDisplay(next.value, state, depth + 1));
            }
            if (values.length < value.size) values.push(`[其余 ${value.size - values.length} 项省略]`);
            result = { '[Set values]': values };
        } else if (value instanceof Error) {
            result = { name: safeDescriptorValue(value, 'name') || 'Error', message: safeDescriptorValue(value, 'message') || '', stack: safeDescriptorValue(value, 'stack') || '' };
        } else if (Array.isArray(value)) {
            result = [];
            const actualLength = Number(safeDescriptorValue(value, 'length')) || 0;
            const length = Math.min(actualLength, nodeLimit);
            for (let index = 0; index < length && state.nodes < nodeLimit; index += 1) {
                const descriptor = safeOwnDescriptor(value, String(index));
                result.push(!descriptor ? '[empty]' : Object.prototype.hasOwnProperty.call(descriptor, 'value')
                    ? snapshotForDisplay(descriptor.value, state, depth + 1) : '[Getter]');
            }
            if (actualLength > result.length) result.push(`[其余 ${actualLength - result.length} 项省略]`);
        } else {
            result = {};
            let hitNodeLimit = false;
            try {
                for (const key in value) {
                    if (!Object.prototype.hasOwnProperty.call(value, key) || FORBIDDEN_KEYS.has(key) || key === 'toJSON') continue;
                    if (state.nodes >= nodeLimit) {
                        result['…'] = '[节点上限]';
                        hitNodeLimit = true;
                        break;
                    }
                    const descriptor = safeOwnDescriptor(value, key);
                    if (!descriptor) continue;
                    result[key] = Object.prototype.hasOwnProperty.call(descriptor, 'value')
                        ? snapshotForDisplay(descriptor.value, state, depth + 1) : '[Getter]';
                }
            } catch {
                if (!Object.keys(result).length) return '[无法枚举的对象]';
                result['[枚举失败]'] = '对象字段无法继续读取';
            }
            if (hitNodeLimit && !Object.prototype.hasOwnProperty.call(result, '…')) result['…'] = '[节点上限]';
        }
    } finally {
        state.active.delete(value);
    }
    return result;
}

function safeSnapshotForDisplay(value, maxNodes = getPerformanceLimit('maxSerializeNodes')) {
    try { return snapshotForDisplay(value, { active: new WeakMap(), nextId: 1, nodes: 0, maxNodes }); }
    catch (error) { return `[无法安全读取对象：${error?.message || error}]`; }
}

function serializeForDisplay(value) {
    if (typeof value === 'string') return value;
    try { return JSON.stringify(safeSnapshotForDisplay(value), null, 2); }
    catch (error) { return `[无法序列化：${error?.message || error}]`; }
}

const MAX_SYNC_TOKEN_ESTIMATE_CHARS = 200000;

function estimateTokens(text) {
    const source = String(text ?? '');
    if (!source) return 0;
    if (source.length > MAX_SYNC_TOKEN_ESTIMATE_CHARS) return null;
    // Lightweight estimate, not a model-specific tokenizer: CJK characters are
    // counted individually; Latin/digit runs use roughly four characters/token;
    // punctuation and symbols count individually.
    const parts = source.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]|[A-Za-z0-9_]+|[^\s]/gu) || [];
    let count = 0;
    for (const part of parts) {
        if (/^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]$/u.test(part)) count += 1;
        else if (/^[A-Za-z0-9_]+$/.test(part)) count += Math.max(1, Math.ceil(part.length / 4));
        else count += 1;
    }
    return count;
}

function tokenEstimateLabel(text) {
    const source = String(text ?? '');
    const count = estimateTokens(source);
    return count === null ? '超长文本，跳过同步估算' : `约 ${count.toLocaleString()} tokens`;
}

function previewValue(value, limit = MAX_PREVIEW_CHARS) {
    if (value !== null && typeof value === 'object') {
        const described = describePathValue(value);
        return `${described.preview}\n（对象预览采用摘要；使用「完整查看」或「导出文件」读取完整内容）`;
    }
    const text = typeof value === 'string' ? value : value === undefined ? '[undefined]' : String(value);
    return text.length > limit ? `${text.slice(0, limit)}\n…（预览已截断；使用「完整查看」查看全部内容）` : text;
}

function describePathValue(value) {
    if (value === null) return { type: 'null', preview: 'null' };
    if (Array.isArray(value)) {
        const length = Number(safeDescriptorValue(value, 'length')) || 0;
        return { type: 'array', preview: `Array(${length.toLocaleString()})` };
    }
    if (typeof value === 'string') return { type: 'string', preview: value.length > 180 ? `${value.slice(0, 180)}…` : value };
    if (typeof value === 'function') return { type: 'function', preview: `[Function${value.name ? `: ${value.name}` : ''}]` };
    if (typeof value !== 'object') return { type: typeof value, preview: value === undefined ? '[undefined]' : String(value) };
    // Do not enumerate every key merely to render a summary: a method may return a
    // very large object, and Object.keys() itself can allocate a huge array.
    return { type: 'object', preview: 'Object · 展开后按需读取字段' };
}

function sampledArrayIndexes(length, maxSamples = MAX_ARRAY_PATH_SAMPLES) {
    if (length <= maxSamples) return Array.from({ length }, (_, index) => index);
    const headCount = Math.min(3, Math.ceil(maxSamples / 5));
    const tailCount = Math.max(0, maxSamples - headCount);
    const indexes = new Set();
    for (let index = 0; index < headCount; index += 1) indexes.add(index);
    for (let index = Math.max(headCount, length - tailCount); index < length; index += 1) indexes.add(index);
    return [...indexes].sort((a, b) => a - b);
}

function mergeDiscoveredPathDescription(entry, described, observations) {
    // A wildcard path such as chat[].extra.foo can refer to different runtime
    // types in different messages. Keep the observed type set instead of letting
    // the first sampled message permanently determine the displayed type.
    let state = observations.get(entry.path);
    if (!state) {
        state = { types: new Set([entry.type]), previews: new Map([[entry.type, entry.preview]]) };
        observations.set(entry.path, state);
    }
    if (!state.types.has(described.type)) {
        state.types.add(described.type);
        state.previews.set(described.type, described.preview);
    }
    const types = [...state.types];
    entry.type = types.length > 1 ? `mixed (${types.join(' / ')})` : types[0];
    entry.preview = types.map(type => `${type}: ${state.previews.get(type)}`).join('；');
}

function flattenDataPaths(value, basePath = '', output = [], depth = 0, ancestors = new WeakSet(), options = {}) {
    const maxPaths = Number(options.maxPaths) || MAX_DISCOVERED_PATHS;
    const maxDepth = Number.isFinite(options.maxDepth) ? options.maxDepth : 9;
    const maxArraySamples = Number(options.maxArraySamples) || MAX_ARRAY_PATH_SAMPLES;
    const pathIndex = options.pathIndex || (options.pathIndex = new Map(output.map(item => [item.path, item])));
    const observations = options.pathTypeObservations || (options.pathTypeObservations = new Map());
    if (output.length >= maxPaths || depth > maxDepth) return output;
    if (basePath) {
        const described = describePathValue(value);
        const existing = pathIndex.get(basePath);
        if (existing) {
            mergeDiscoveredPathDescription(existing, described, observations);
        } else if (output.length < maxPaths) {
            const entry = { path: basePath, type: described.type, preview: described.preview };
            output.push(entry);
            pathIndex.set(basePath, entry);
        }
    }
    if (value === null || typeof value !== 'object') return output;
    if (ancestors.has(value)) return output;
    ancestors.add(value);

    if (Array.isArray(value)) {
        const length = Number(safeDescriptorValue(value, 'length')) || 0;
        for (const index of sampledArrayIndexes(length, maxArraySamples)) {
            const descriptor = safeOwnDescriptor(value, String(index));
            if (!descriptor || !Object.prototype.hasOwnProperty.call(descriptor, 'value')) continue;
            flattenDataPaths(descriptor.value, `${basePath}[]`, output, depth + 1, ancestors, options);
            if (output.length >= maxPaths) break;
        }
    } else {
        // for...in avoids allocating a second, potentially huge Object.keys() array.
        // The own-property check excludes inherited enumerable members.
        try {
            for (const key in value) {
                if (!Object.prototype.hasOwnProperty.call(value, key) || FORBIDDEN_KEYS.has(key)) continue;
                const descriptor = safeOwnDescriptor(value, key);
                if (!descriptor || !Object.prototype.hasOwnProperty.call(descriptor, 'value')) continue;
                flattenDataPaths(descriptor.value, basePath ? `${basePath}.${key}` : key, output, depth + 1, ancestors, options);
                if (output.length >= maxPaths) break;
            }
        } catch { /* Proxy enumeration may fail; keep the paths found so far. */ }
    }
    ancestors.delete(value);
    return output;
}

function normalizePattern(pattern) {
    return String(pattern || '').trim().replace(/\[\]/g, '.*').replace(/\[(\d+)\]/g, '.$1').replace(/^\./, '');
}

function globRegex(pattern) {
    const segments = normalizePattern(pattern).split('.').filter(Boolean);
    if (segments.length === 1 && segments[0] === '**') return /^.*$/;
    let source = '';
    for (let index = 0; index < segments.length; index += 1) {
        const segment = segments[index];
        if (segment === '**') {
            // A leading ** consumes zero or more complete path segments and
            // their trailing dots. A middle/trailing ** consumes dot-prefixed
            // path segments, including zero segments.
            source += index === 0 ? '(?:[^.]+\\.)*' : '(?:\\.[^.]+)*';
            continue;
        }
        if (index > 0 && !(segments[index - 1] === '**' && index - 1 === 0)) source += '\\.';
        if (segment === '*') source += '[^.]*';
        else source += segment.split('*').map(part => part.replace(/[|\\{}()[\]^$+?.]/g, '\\$&')).join('[^.]*');
    }
    return new RegExp(`^${source}$`);
}

function pathMatches(pattern, path) {
    try {
        if (globRegex(pattern).test(path)) return true;
        const normalized = normalizePattern(pattern);
        // 单段模式（如 name）自动视为任意深度同名字段（等价 **.name），
        // 这样 include/exclude 里写 name 就能匹配 items[].name、items.0.name。
        if (normalized && !/[.*[\]]/.test(normalized)) {
            return globRegex(`**.${normalized}`).test(path);
        }
        return false;
    } catch { return false; }
}

function includeCouldMatchBelow(pattern, currentPath) {
    const normalized = normalizePattern(pattern);
    // 单段模式可能在任意层级出现，不能按段数剪枝，否则父容器会被误删。
    if (normalized && !/[.*[\]]/.test(normalized)) return true;

    const pat = normalized.split('.').filter(Boolean);
    const cur = String(currentPath || '').split('.').filter(Boolean);
    const starIndex = pat.indexOf('**');

    if (starIndex !== -1) {
        const limit = Math.min(cur.length, starIndex);
        for (let index = 0; index < limit; index += 1) {
            if (pat[index] !== '*' && pat[index] !== cur[index]) return false;
        }
        return true;
    }

    if (cur.length > pat.length) return false;
    for (let index = 0; index < cur.length; index += 1) {
        if (pat[index] !== '*' && pat[index] !== cur[index]) return false;
    }
    return true;
}

function parsePathRules(text) {
    return String(text || '').split(/\r?\n/).map(line => line.trim()).filter(Boolean);
}

function passesPathFilters(path, includePatterns, excludePatterns, isLeaf = false) {
    if (excludePatterns.some(pattern => pathMatches(pattern, path))) return false;
    if (!includePatterns.length) return true;
    if (includePatterns.some(pattern => pathMatches(pattern, path))) return true;
    // 叶节点必须直接匹配。只有容器节点才允许"可能是匹配项的祖先"。
    if (isLeaf) return false;
    return includePatterns.some(pattern => includeCouldMatchBelow(pattern, path));
}

function buildRegexRules(mapping) {
    return (mapping.cleanRules || []).filter(rule => rule.enabled && rule.pattern).map(rule => {
        const flags = [...new Set((rule.flags || 'g').replace(/[^gimsuy]/g, '').split(''))].join('');
        try {
            return { ...rule, regex: new RegExp(rule.pattern, flags) };
        } catch (error) {
            throw new Error(`正则规则「${rule.pattern}」无效：${error.message}`);
        }
    });
}

function cleanText(text, target, rules) {
    let result = String(text);
    for (const rule of rules) {
        if (rule.target !== target && rule.target !== 'both') continue;
        // Re-create the regex so a global regex does not retain lastIndex between values.
        const flags = rule.regex.flags;
        result = result.replace(new RegExp(rule.pattern, flags), rule.replacement);
    }
    return result;
}

const FILTERED = Symbol('filtered');

function getCurrentContext() {
    try {
        const api = globalThis.SillyTavern;
        if (api && typeof api.getContext === 'function') return api.getContext();
    } catch (error) {
        console.warn('[Universal Macro Bridge] 读取酒馆上下文失败：', error);
    }
    return context;
}

function getPromptRegistry() {
    const current = getCurrentContext();
    const registry = current?.extensionPrompts;
    return registry && typeof registry === 'object' ? registry : null;
}

function getPromptRegistryEntry(key) {
    const registry = getPromptRegistry();
    return safeDescriptorValue(registry, key);
}

function getPromptEntryValue(entry) {
    if (entry === null || entry === undefined) return undefined;
    if (typeof entry === 'string') return entry;
    return safeDescriptorValue(entry, 'value');
}

function isLiveSourceType(sourceType) {
    return sourceType === 'prompt_registry' || sourceType === 'st_context' || sourceType === 'st_global';
}

function getSillyTavernApi() {
    const api = safeDescriptorValue(globalThis, 'SillyTavern');
    return api && (typeof api === 'object' || typeof api === 'function') ? api : null;
}

function getLiveMappingSource(mapping) {
    if (mapping.sourceType === 'prompt_registry') return getPromptRegistryEntry(mapping.sourceKey);
    if (mapping.sourceType === 'st_context') return getCurrentContext();
    if (mapping.sourceType === 'st_global') return getSillyTavernApi();
    return null;
}

function describeMappingOrigin(mapping) {
    if (mapping.sourceType === 'prompt_registry') return `酒馆注入 ${mapping.sourceKey} → ${mapping.path}`;
    if (mapping.sourceType === 'st_context') return `SillyTavern.getContext() → ${mapping.path}`;
    if (mapping.sourceType === 'st_global') return `SillyTavern API → ${mapping.path}`;
    return `${mapping.bridgePath} :: ${mapping.method} → ${mapping.path}`;
}

function promptFilterNeedsAcknowledgement(mapping, entry = getPromptRegistryEntry(mapping.sourceKey)) {
    return typeof safeDescriptorValue(entry, 'filter') === 'function' && mapping.promptFilterAcknowledged !== true;
}

function getPromptRegistrySnapshot() {
    const registry = getPromptRegistry();
    if (!registry) return [];
    let keys = [];
    try { keys = Object.keys(registry); } catch { return []; }
    return keys.filter(key => !FORBIDDEN_KEYS.has(key)).map(key => {
        const entry = safeDescriptorValue(registry, key);
        const value = getPromptEntryValue(entry);
        const text = typeof value === 'string' ? value : value == null ? '' : serializeForDisplay(value);
        return {
            key,
            entry,
            value,
            text,
            searchText: text.toLocaleLowerCase(),
            chars: text.length,
            tokens: estimateTokens(text),
            position: safeDescriptorValue(entry, 'position'),
            depth: safeDescriptorValue(entry, 'depth'),
            role: safeDescriptorValue(entry, 'role'),
            scan: safeDescriptorValue(entry, 'scan'),
            hasFilter: typeof safeDescriptorValue(entry, 'filter') === 'function',
            empty: !text.trim(),
        };
    }).sort((a, b) => a.key.localeCompare(b.key));
}

const CONTEXT_CATEGORIES = [
    { id: 'chat', label: '聊天与消息' },
    { id: 'identity', label: '角色与用户' },
    { id: 'prompt', label: '提示词与世界书' },
    { id: 'extensions', label: '扩展与设置' },
    { id: 'macros', label: '宏与命令' },
    { id: 'runtime', label: '运行时接口' },
    { id: 'other', label: '其他上下文数据' },
];

function classifyContextField(key, value) {
    const name = String(key).toLowerCase();
    if (/^(chat|chatid|chatmetadata|groupid|groups|messages|message|swipes|history|lastmessage|currentchat|chatcompletion)/i.test(key)
        || /(chat|message|swipe|history|group)/i.test(name)) return 'chat';
    if (/^(characters?|characterid|persona|personas|user|username|name1|name2|avatar)/i.test(key)
        || /(character|persona|identity|user|avatar)/i.test(name)) return 'identity';
    if (/^(extensionprompts|prompts?|promptmanager|worldinfo|worldbook|lorebook|instruct|sysprompt)/i.test(key)
        || /(prompt|world.?info|world.?book|lorebook|instruct)/i.test(name)) return 'prompt';
    if (/^(extensions?|extensionsettings|disabledextensions|settings|powerusersettings|config|modules?)/i.test(key)
        || /(extension|setting|config|module|plugin)/i.test(name)) return 'extensions';
    if (/^(macros?|slashcommandparser|commands?|commandmanager)/i.test(key)
        || /(macro|slash|command)/i.test(name)) return 'macros';
    if (typeof value === 'function' || /(event|token|save|send|generate|api|service|fetch|request|parser|context)/i.test(name)) return 'runtime';
    return 'other';
}

function getContextRootSnapshot(sourceMode = contextSourceMode) {
    const current = sourceMode === 'global' ? getSillyTavernApi() : getCurrentContext();
    if (!current || (typeof current !== 'object' && typeof current !== 'function')) return [];
    let keys = [];
    try { keys = Object.keys(current); } catch { return []; }
    return keys.filter(key => !FORBIDDEN_KEYS.has(key)).map(key => {
        const descriptor = safeOwnDescriptor(current, key);
        const isData = descriptor && Object.prototype.hasOwnProperty.call(descriptor, 'value');
        const value = isData ? descriptor.value : undefined;
        const described = isData ? describePathValue(value) : { type: 'accessor', preview: '[Getter / Setter · 出于安全不自动读取]' };
        const category = classifyContextField(key, value);
        const path = sourceMode === 'global' ? `SillyTavern.${key}` : key;
        return {
            key,
            path,
            value,
            sourceMode,
            category,
            categoryLabel: CONTEXT_CATEGORIES.find(item => item.id === category)?.label || '其他上下文数据',
            type: described.type,
            preview: described.preview,
            traversable: isData && value !== null && typeof value === 'object',
            macroAvailable: isData && typeof value !== 'function' && /^[A-Za-z_$][\w$]*$/.test(key),
            searchText: `${path} ${described.type} ${described.preview}`.toLocaleLowerCase(),
        };
    }).sort((a, b) => a.category.localeCompare(b.category) || a.key.localeCompare(b.key));
}

function renderContextRoots() {
    const container = uiRoot?.querySelector('#umb-context-roots');
    if (!container) return;
    const category = uiRoot.querySelector('#umb-context-category')?.value || 'all';
    const searchTerms = (uiRoot.querySelector('#umb-context-search')?.value || '').trim().toLocaleLowerCase().split(/\s+/u).filter(Boolean);
    const filtered = contextRootEntries.filter(item => (category === 'all' || item.category === category)
        && searchTerms.every(term => item.searchText.includes(term)));
    const count = uiRoot.querySelector('#umb-context-count');
    const sourceLabel = contextSourceMode === 'global' ? 'SillyTavern API 对象' : 'Context';
    if (count) count.textContent = `当前 ${sourceLabel} 有 ${contextRootEntries.length} 个公开字段；筛选后 ${filtered.length} 个。优先从「聊天与消息」进入 chat，再逐层打开对象。`;
    container.innerHTML = renderContextRootsMarkup(filtered);
}

function resolveContextExplorerPath(path) {
    const current = contextSourceMode === 'global' ? getSillyTavernApi() : getCurrentContext();
    const relativePath = contextSourceMode === 'global' ? String(path).replace(/^SillyTavern\./, '') : String(path);
    return readPath(current, relativePath);
}

function describeContextChild(key, path, value) {
    const described = describePathValue(value);
    return {
        keyLabel: key,
        path,
        type: described.type,
        preview: described.preview,
        isContainer: value !== null && typeof value === 'object',
        macroAvailable: typeof value !== 'function',
    };
}

function enumerateContextChildren(value, basePath, page = 0) {
    const offset = Math.max(0, page) * CONTEXT_PATH_PAGE_SIZE;
    const end = offset + CONTEXT_PATH_PAGE_SIZE;
    const entries = [];
    let total = 0;
    let truncated = false;

    if (Array.isArray(value)) {
        const length = Math.max(0, Number(safeDescriptorValue(value, 'length')) || 0);
        total = length;
        for (let index = offset; index < Math.min(length, end); index += 1) {
            const descriptor = safeOwnDescriptor(value, String(index));
            if (!descriptor || !Object.prototype.hasOwnProperty.call(descriptor, 'value')) continue;
            entries.push(describeContextChild(`[${index}]`, `${basePath}[${index}]`, descriptor.value));
        }
        return { entries, total, truncated: false };
    }

    if (value === null || (typeof value !== 'object' && typeof value !== 'function')) {
        return { entries: [describeContextChild('当前值', basePath, value)], total: 1, truncated: false };
    }
    if (typeof value === 'function') return { entries: [describeContextChild('函数', basePath, value)], total: 1, truncated: false };
    try {
        for (const key in value) {
            if (!Object.prototype.hasOwnProperty.call(value, key) || FORBIDDEN_KEYS.has(key)) continue;
            const descriptor = safeOwnDescriptor(value, key);
            if (!descriptor || !Object.prototype.hasOwnProperty.call(descriptor, 'value')) continue;
            if (total >= MAX_CONTEXT_CHILDREN) { truncated = true; break; }
            if (total >= offset && total < end) {
                entries.push(describeContextChild(key, basePath ? `${basePath}.${key}` : key, descriptor.value));
            }
            total += 1;
        }
    } catch { truncated = true; }
    return { entries, total, truncated };
}

function updateContextNavigationControls() {
    const panel = uiRoot?.querySelector('#umb-context-path-panel');
    if (!panel) return;
    const back = panel.querySelector('[data-action="context-nav-back"]');
    const forward = panel.querySelector('[data-action="context-nav-forward"]');
    if (back) back.disabled = contextPathHistoryIndex <= 0;
    if (forward) forward.disabled = contextPathHistoryIndex < 0 || contextPathHistoryIndex >= contextPathHistory.length - 1;
    const breadcrumb = panel.querySelector('#umb-context-breadcrumb');
    if (breadcrumb) {
        const crumbParts = contextCurrentPath.match(/\[\d+\]|[^.[\]]+/g) || [];
        breadcrumb.textContent = crumbParts.length > 6 ? `… / ${crumbParts.slice(-6).join(' / ')}` : crumbParts.join(' / ');
        breadcrumb.title = contextCurrentPath;
    }
}

function loadContextPath(path = contextCurrentPath, page = 0) {
    contextCurrentPath = path;
    contextPathPage = Math.max(0, page);
    const value = resolveContextExplorerPath(path);
    if (value === undefined) {
        contextPathEntries = [];
        contextPathTotal = 0;
        contextPathTruncated = false;
    } else {
        const result = enumerateContextChildren(value, path, contextPathPage);
        contextPathEntries = result.entries;
        contextPathTotal = result.total;
        contextPathTruncated = result.truncated;
        if (contextPathTotal && contextPathPage * CONTEXT_PATH_PAGE_SIZE >= contextPathTotal) {
            contextPathPage = Math.max(0, Math.ceil(contextPathTotal / CONTEXT_PATH_PAGE_SIZE) - 1);
            if (contextPathPage !== page) return loadContextPath(path, contextPathPage);
        }
    }
    contextPathPageByPath.set(path, contextPathPage);
    const title = uiRoot?.querySelector('#umb-context-path-title');
    if (title) title.textContent = path;
    const search = uiRoot?.querySelector('#umb-context-path-search');
    if (search) search.value = '';
    renderContextPaths();
    updateContextNavigationControls();
}

function navigateContextPath(path, addHistory = true) {
    const value = resolveContextExplorerPath(path);
    if (value === undefined || value === null || (typeof value !== 'object')) {
        return setStatus(`该字段不是可继续展开的对象：${path}`, 'warning');
    }
    if (addHistory) {
        contextPathHistory = contextPathHistory.slice(0, contextPathHistoryIndex + 1);
        contextPathHistory.push(path);
        contextPathHistoryIndex = contextPathHistory.length - 1;
    }
    loadContextPath(path, 0);
    setStatus(`已进入 ${path}。对象容器与单个数据值已分开显示。`, 'success');
}

function browseContextRoot(key) {
    const root = contextRootEntries.find(item => item.key === key);
    if (!root) return setStatus(`无法读取上下文字段：${key}`, 'warning');
    const path = contextSourceMode === 'global' ? `SillyTavern.${key}` : key;
    const value = resolveContextExplorerPath(path);
    if (value === undefined) return setStatus(`无法读取上下文字段：${key}`, 'warning');
    contextSelectedRoot = key;
    contextPathEntries = [];
    contextPathHistory = [path];
    contextPathHistoryIndex = 0;
    contextPathPageByPath.clear();
    const panel = uiRoot?.querySelector('#umb-context-path-panel');
    if (panel) panel.hidden = false;
    navigateContextPath(path, false);
}

function renderContextPaths() {
    const container = uiRoot?.querySelector('#umb-context-paths');
    if (!container) return;
    const searchTerms = (uiRoot.querySelector('#umb-context-path-search')?.value || '').trim().toLocaleLowerCase().split(/\s+/u).filter(Boolean);
    const filtered = contextPathEntries.filter(item => searchTerms.every(term => `${item.path} ${item.type} ${item.preview}`.toLocaleLowerCase().includes(term)));
    const containers = filtered.filter(item => item.isContainer);
    const values = filtered.filter(item => !item.isContainer);
    container.innerHTML = renderContextPathsMarkup({ containers, values });
    const count = uiRoot.querySelector('#umb-context-path-count');
    if (count) count.textContent = `当前层级 ${contextPathTotal.toLocaleString()} 项；本页 ${contextPathEntries.length} 项；筛选后 ${filtered.length} 项。`;
    const pager = uiRoot.querySelector('#umb-context-path-pager');
    if (pager) pager.innerHTML = renderContextPagerMarkup({ page: contextPathPage, total: contextPathTotal, pageSize: CONTEXT_PATH_PAGE_SIZE, truncated: contextPathTruncated });
    updateContextNavigationControls();
}

function moveContextHistory(delta) {
    const nextIndex = contextPathHistoryIndex + delta;
    if (nextIndex < 0 || nextIndex >= contextPathHistory.length) return;
    contextPathHistoryIndex = nextIndex;
    loadContextPath(contextPathHistory[contextPathHistoryIndex], contextPathPageByPath.get(contextPathHistory[contextPathHistoryIndex]) || 0);
}

function goContextHistoryRoot() {
    if (!contextPathHistory.length) return;
    contextPathHistoryIndex = 0;
    loadContextPath(contextPathHistory[0], contextPathPageByPath.get(contextPathHistory[0]) || 0);
}

function changeContextPage(action) {
    const maxPage = Math.max(0, Math.ceil(contextPathTotal / CONTEXT_PATH_PAGE_SIZE) - 1);
    let page = contextPathPage;
    if (action === 'context-page-prev') page -= 1;
    if (action === 'context-page-next') page += 1;
    if (action === 'context-page-last') page = maxPage;
    if (page < 0 || page > maxPage || page === contextPathPage) return;
    loadContextPath(contextCurrentPath, page);
}

function getMappingOutput(result, mapping) {
    const fallback = () => limitMacroOutput(mapping.fallback || '');
    if (result === undefined || result === null) return fallback();
    if (!statusIsReady(result, mapping)) return fallback();

    const value = readPath(result, mapping.path);
    if (value === undefined || value === null) return fallback();

    // 执行数组查询；超出扫描预算时不会悄悄返回不完整的 last / latest 结果。
    const filteredByValue = applyElementFilters(value, mapping.elementFilters, mapping);
    if (filteredByValue === FILTERED) return fallback();

    const transformed = filterAndClean(filteredByValue, mapping, {
        skipPathFilters: Boolean(mapping.elementValuePath),
    });
    if (transformed === FILTERED) return fallback();

    const formatted = formatValue(transformed, mapping);
    // 模板固定文本也可能被正则替换扩展长度，因此在全部处理结束后统一限长。
    const finalOutput = mapping.format === 'template'
        ? cleanText(formatted, 'value', buildRegexRules(mapping))
        : formatted;
    return limitMacroOutput(finalOutput);
}

function filterAndClean(value, mapping, { skipPathFilters = false } = {}) {
    const includes = skipPathFilters ? [] : parsePathRules(mapping.includePaths);
    const excludes = skipPathFilters ? [] : parsePathRules(mapping.excludePaths);
    const rules = buildRegexRules(mapping);
    const active = new WeakSet();
    const budget = { nodes: 0, maxNodes: MAX_FILTER_NODES, limited: false };

    function transform(node, path, depth = 0) {
        if (budget.nodes >= budget.maxNodes) {
            budget.limited = true;
            return '[节点上限]';
        }
        budget.nodes += 1;
        if (node !== null && typeof node === 'object' && depth > getPerformanceLimit('maxFilterDepth')) {
            return '[深度限制]';
        }
        const isLeaf = node === null || typeof node !== 'object';
        if (!passesPathFilters(path, includes, excludes, isLeaf)) return FILTERED;
        if (typeof node === 'string') {
            return mapping.format === 'template' ? node : cleanText(node, 'value', rules);
        }
        if (node === null || typeof node !== 'object') {
            if (mapping.format === 'template' || (typeof node !== 'number' && typeof node !== 'boolean')) return node;
            const cleanedValue = cleanText(node, 'value', rules);
            return cleanedValue === String(node) ? node : cleanedValue;
        }
        if (active.has(node)) return '[Circular]';
        active.add(node);

        try {
            // Convert common non-JSON containers into explicit, inspectable
            // representations rather than silently turning them into {}.
            if (node instanceof Date) {
                const timestamp = Date.prototype.getTime.call(node);
                return Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : 'Date(Invalid)';
            }
            if (node instanceof Map) {
                const result = [];
                const iterator = Map.prototype.entries.call(node);
                while (!budget.limited) {
                    const next = iterator.next();
                    if (next.done) break;
                    const index = result.length;
                    const key = transform(next.value[0], path ? `${path}.${index}.0` : `${index}.0`, depth + 1);
                    const item = transform(next.value[1], path ? `${path}.${index}.1` : `${index}.1`, depth + 1);
                    if (budget.limited) break;
                    result.push([key, item]);
                }
                if (budget.limited) result.push('[节点上限]');
                return result;
            }
            if (node instanceof Set) {
                const result = [];
                const iterator = Set.prototype.values.call(node);
                while (!budget.limited) {
                    const next = iterator.next();
                    if (next.done) break;
                    const transformed = transform(next.value, path ? `${path}.${result.length}` : String(result.length), depth + 1);
                    if (budget.limited) break;
                    if (transformed !== FILTERED) result.push(transformed);
                }
                if (budget.limited) result.push('[节点上限]');
                return result;
            }
            if (node instanceof Error) {
                return {
                    name: safeDescriptorValue(node, 'name') || 'Error',
                    message: safeDescriptorValue(node, 'message') || '',
                    stack: safeDescriptorValue(node, 'stack') || '',
                };
            }
            if (Array.isArray(node)) {
                const result = [];
                for (let index = 0; index < node.length; index += 1) {
                    if (budget.limited) break;
                    if (!(index in node)) continue;
                    const childPath = path ? `${path}.${index}` : String(index);
                    const transformed = transform(safeDescriptorValue(node, index), childPath, depth + 1);
                    if (budget.limited) break;
                    if (transformed !== FILTERED && !(mapping.omitNull && (transformed == null || transformed === ''))) {
                        result.push(transformed);
                    }
                }
                if (budget.limited) result.push('[节点上限]');
                return result;
            }

            const result = {};
            try {
                for (const key in node) {
                    if (!Object.prototype.hasOwnProperty.call(node, key) || FORBIDDEN_KEYS.has(key)) continue;
                    if (budget.limited) break;
                    const childPath = path ? `${path}.${key}` : key;
                    const child = safeDescriptorValue(node, key);
                    const transformed = transform(child, childPath, depth + 1);
                    if (budget.limited) break;
                    if (transformed === FILTERED || (mapping.omitNull && (transformed == null || transformed === ''))) continue;
                    const cleanedKey = mapping.format === 'template' ? key : cleanText(key, 'key', rules);
                    if (!cleanedKey || FORBIDDEN_KEYS.has(cleanedKey)) continue;
                    result[cleanedKey] = transformed;
                }
            } catch {
                result['[枚举失败]'] = '对象字段无法继续读取';
            }
            if (budget.limited) result['…'] = '[节点上限]';
            return result;
        } finally {
            active.delete(node);
        }
    }
    return transform(value, '');
}

function formatStructured(value, mapping, depth = 0, regexRules = null) {
    if (value === null || value === undefined) return '';
    if (depth > getPerformanceLimit('maxFilterDepth')) return '[深度限制]';
    // 模板模式保留原始对象键供 {{path}} 解析；但当对象被结构化输出时，Key 规则仍应清洗显示出来的字段名。
    if (regexRules === null && mapping.format === 'template') regexRules = buildRegexRules(mapping);
    if (typeof value === 'string') return value;
    if (typeof value === 'number' || typeof value === 'boolean') return String(value);
    if (Array.isArray(value)) {
        return value.map(item => formatStructured(item, mapping, depth + 1, regexRules))
            .filter(item => !mapping.omitNull || item !== '')
            .join(decodeSeparators(mapping.arraySeparator));
    }
    if (typeof value === 'object') {
        let keys = [];
        try { keys = Object.keys(value); } catch { return '[无法枚举的对象]'; }
        return keys.map(key => {
            if (FORBIDDEN_KEYS.has(key)) return '';
            const item = safeDescriptorValue(value, key);
            const formatted = formatStructured(item, mapping, depth + 1, regexRules);
            if (formatted === '' && mapping.omitNull) return '';
            const displayKey = mapping.format === 'template' ? cleanText(key, 'key', regexRules || []) : key;
            if (!displayKey) return '';
            return `${displayKey}: ${formatted}`;
        }).filter(line => !mapping.omitNull || line !== '').join(decodeSeparators(mapping.fieldSeparator));
    }
    return String(value);
}

function templateValue(value, mapping) {
    if (value === null || value === undefined) return '';
    if (Array.isArray(value) || (typeof value === 'object' && value !== null)) return formatStructured(value, mapping);
    return String(value);
}

function renderTemplate(template, data, mapping = {}, index = undefined) {
    return String(template ?? '').replace(
        /\{\{\s*(.*?)\s*\}\}/g,
        (_, expression) => {
            const expr = String(expression ?? '').trim();
            if (expr === '@index') return index === undefined ? '' : String(index + 1);

            const value = resolveTemplateExpression(expr, data);
            if (value === undefined || value === null) return '';
            return templateValue(value, mapping);
        }
    );
}

function resolveTemplateExpression(expression, data) {
    const expr = String(expression ?? '').trim();
    let path = expr;
    let fallback = '';
    let hasFallback = false;

    const separatorIndex = expr.indexOf('||');
    if (separatorIndex !== -1) {
        path = expr.slice(0, separatorIndex).trim();
        const rawFallback = expr.slice(separatorIndex + 2).trim();

        if (rawFallback) {
            hasFallback = true;
            const first = rawFallback[0];
            const last = rawFallback[rawFallback.length - 1];
            if ((first === "'" && last === "'") || (first === '"' && last === '"')) {
                fallback = rawFallback.slice(1, -1).replace(/\\(.)/g, '$1');
            } else {
                fallback = rawFallback;
            }
        }
    }

    const value = (!path || path === 'this' || path === '.')
        ? data
        : readPath(data, path);

    // 空数组也视为没有可显示内容；0 与 false 则是有效值，不能触发 fallback。
    const isEmptyArray = Array.isArray(value) && value.length === 0;
    if (value === undefined || value === null || value === '' || isEmptyArray) {
        return hasFallback ? fallback : '';
    }
    return value;
}
function formatValue(value, mapping) {
    if (value === undefined || value === null) return '';
    let output = '';
    switch (mapping.format) {
        case 'json':
            output = serializeForDisplay(value);
            break;
        case 'text':
            if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') output = String(value);
            else if (Array.isArray(value)) output = value.map(item => templateValue(item, mapping))
                .filter(item => !mapping.omitNull || item !== '').join(decodeSeparators(mapping.arraySeparator));
            else {
                output = serializeForDisplay(value);
            }
            break;
        case 'structured':
            output = formatStructured(value, mapping);
            break;
        case 'template':
            if (Array.isArray(value)) {
                output = value.map((item, index) => {
                    const template = mapping.arrayItemTemplate || mapping.objectTemplate;
                    if (template) return renderTemplate(template, item, mapping, index);
                    return formatStructured(item, mapping);
                }).filter(item => !mapping.omitNull || item !== '').join(decodeSeparators(mapping.arraySeparator));
            } else if (typeof value === 'object') {
                const objectTemplate = mapping.objectTemplate ||
                    (mapping.elementSelection !== 'all' ? mapping.arrayItemTemplate : '');
                output = objectTemplate ? renderTemplate(objectTemplate, value, mapping) : formatStructured(value, mapping);
            } else {
                output = String(value);
            }
            break;
        case 'auto':
        default:
            if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') output = String(value);
            else {
                output = serializeForDisplay(value);
            }
            break;
    }
    if (output === undefined || output === null) return '';
    return String(output);
}

function limitMacroOutput(value) {
    const output = String(value ?? '');
    const outputLimit = getPerformanceLimit('maxOutputChars');
    if (output.length <= outputLimit) return output;
    const marker = `\n…（输出已截断：达到 ${outputLimit.toLocaleString()} 字符上限）`;
    // The truncation notice is included inside the configured cap.
    return `${output.slice(0, Math.max(0, outputLimit - marker.length))}${marker.slice(0, outputLimit)}`;
}

function statusIsReady(result, mapping) {
    if (!mapping.statusPath) return true;
    const value = readPath(result, mapping.statusPath);
    switch (mapping.statusOperator) {
        case 'not_equals': return value !== undefined && String(value) !== mapping.readyValue;
        case 'exists': return value !== undefined;
        case 'truthy': return Boolean(value);
        case 'falsy': return value !== undefined && !value;
        case 'nonempty': return isUsableElementValue(value);
        case 'empty': return !isUsableElementValue(value);
        case 'equals':
        default: return value !== undefined && String(value) === mapping.readyValue;
    }
}

function parseFilterExpected(filter) {
    switch (filter.valueType || 'string') {
        case 'boolean': {
            if (filter.value === true || filter.value === false) {
                return { valid: true, value: filter.value };
            }
            const text = String(filter.value ?? '').trim().toLowerCase();
            if (text === 'true') return { valid: true, value: true };
            if (text === 'false') return { valid: true, value: false };
            return { valid: false, value: undefined };
        }
        case 'number': {
            if (filter.value === '' || filter.value === null || filter.value === undefined) {
                return { valid: false, value: undefined };
            }
            const number = Number(filter.value);
            return Number.isFinite(number)
                ? { valid: true, value: number }
                : { valid: false, value: undefined };
        }
        case 'null':
            return { valid: true, value: null };
        case 'string':
        default:
            return { valid: true, value: String(filter.value ?? '') };
    }
}

function toFiniteNumber(value) {
    if (typeof value === 'number') return Number.isFinite(value) ? value : null;
    if (typeof value === 'string' && value.trim() !== '') {
        const number = Number(value);
        return Number.isFinite(number) ? number : null;
    }
    return null;
}

// Resolve a field relative to an array entry. Special paths make primitive and
// nested-array entries queryable without pretending they are record objects:
// $value / @value = the entry itself; @last / @lastNonEmpty select nested values.
function readElementPath(item, path) {
    const text = String(path ?? '').trim();
    if (!text) return item;

    const special = text.match(/^(@value|\$value|@firstNonEmpty|@lastNonEmpty|@first|@last)(?=$|\.|\[)/);
    if (!special) return readPath(item, text);

    const token = special[1];
    const suffix = text.slice(token.length).replace(/^\./, '');
    let selected;
    if (token === '@value' || token === '$value') {
        selected = item;
    } else if (token === '@first' || token === '@last') {
        selected = Array.isArray(item)
            ? (item.length ? item[token === '@first' ? 0 : item.length - 1] : undefined)
            : undefined;
    } else if (token === '@firstNonEmpty' || token === '@lastNonEmpty') {
        selected = undefined;
        if (Array.isArray(item)) {
            const length = Number(safeDescriptorValue(item, 'length')) || 0;
            const limit = Math.min(length, MAX_FILTER_ARRAY_ITEMS);
            if (token === '@firstNonEmpty') {
                for (let index = 0; index < limit; index += 1) {
                    const descriptor = safeOwnDescriptor(item, String(index));
                    const candidate = descriptor && Object.prototype.hasOwnProperty.call(descriptor, 'value') ? descriptor.value : undefined;
                    if (isUsableElementValue(candidate)) { selected = candidate; break; }
                }
            } else {
                for (let index = length - 1; index >= Math.max(0, length - limit); index -= 1) {
                    const descriptor = safeOwnDescriptor(item, String(index));
                    const candidate = descriptor && Object.prototype.hasOwnProperty.call(descriptor, 'value') ? descriptor.value : undefined;
                    if (isUsableElementValue(candidate)) { selected = candidate; break; }
                }
            }
            if (selected === undefined && length > limit) {
                throw new Error(`嵌套数组有 ${length.toLocaleString()} 项，超过非空值查找的 ${MAX_FILTER_ARRAY_ITEMS.toLocaleString()} 项预算；请先缩小数据范围。`);
            }
        }
    }
    return suffix ? readPath(selected, suffix) : selected;
}

function elementMatchesFilter(item, filter) {
    const actual = readElementPath(item, filter.key);
    const op = filter.op || 'equals';

    if (op === 'exists') return actual !== undefined;
    if (op === 'not_exists') return actual === undefined;
    if (op === 'truthy') return Boolean(actual);
    if (op === 'falsy') return !actual;
    if (op === 'nonempty') return isUsableElementValue(actual);
    if (op === 'empty') return !isUsableElementValue(actual);

    if (op === 'regex') {
        try {
            return new RegExp(String(filter.value ?? '')).test(String(actual ?? ''));
        } catch {
            return false;
        }
    }

    const parsed = parseFilterExpected(filter);
    if (!parsed.valid) return false;
    const expected = parsed.value;

    switch (op) {
        case 'equals':
            if (filter.valueType === 'number') return toFiniteNumber(actual) === expected;
            if (filter.valueType === 'boolean') return actual === expected;
            if (filter.valueType === 'null') return actual === null;
            return String(actual ?? '') === expected;

        case 'not_equals':
            if (filter.valueType === 'number') return toFiniteNumber(actual) !== expected;
            if (filter.valueType === 'boolean') return actual !== expected;
            if (filter.valueType === 'null') return actual !== null;
            return String(actual ?? '') !== expected;

        case 'contains':
            if (Array.isArray(actual)) {
                return actual.some(value => {
                    if (filter.valueType === 'boolean' || filter.valueType === 'null') return value === expected;
                    if (filter.valueType === 'number') return toFiniteNumber(value) === expected;
                    return String(value ?? '') === expected;
                });
            }
            return typeof actual === 'string' && actual.includes(String(expected));

        case 'starts_with':
            return String(actual ?? '').startsWith(String(expected));

        case 'ends_with':
            return String(actual ?? '').endsWith(String(expected));

        case 'gt':
        case 'gte':
        case 'lt':
        case 'lte': {
            const a = toFiniteNumber(actual);
            const b = filter.valueType === 'number' ? expected : toFiniteNumber(expected);
            if (a === null || b === null) return false;
            if (op === 'gt') return a > b;
            if (op === 'gte') return a >= b;
            if (op === 'lt') return a < b;
            return a <= b;
        }

        default:
            return false;
    }
}

function isUsableElementValue(value) {
    // Iterative traversal avoids call-stack overflow. When a budget is reached,
    // treat the value as potentially usable rather than silently discarding data
    // that has not been inspected.
    const pending = [{ value, depth: 0 }];
    const seen = new WeakSet();
    let visited = 0;
    const maxDepth = getPerformanceLimit('maxFilterDepth');

    while (pending.length) {
        const current = pending.pop();
        const candidate = current.value;
        if (candidate === undefined || candidate === null) continue;
        if (typeof candidate === 'string') {
            if (candidate.trim().length > 0) return true;
            continue;
        }
        if (typeof candidate !== 'object') return true;
        if (seen.has(candidate)) continue;
        seen.add(candidate);
        visited += 1;
        if (visited > MAX_FILTER_NODES) return true;

        if (Array.isArray(candidate)) {
            const length = Number(safeDescriptorValue(candidate, 'length')) || 0;
            if (current.depth >= maxDepth || length > MAX_FILTER_ARRAY_ITEMS) {
                return length > 0;
            }
            for (let index = 0; index < length; index += 1) {
                const descriptor = safeOwnDescriptor(candidate, String(index));
                if (descriptor && Object.prototype.hasOwnProperty.call(descriptor, 'value')) {
                    pending.push({ value: descriptor.value, depth: current.depth + 1 });
                }
                if (pending.length + visited >= MAX_FILTER_NODES) return true;
            }
            continue;
        }

        try {
            if (candidate instanceof Map || candidate instanceof Set) {
                if (candidate.size > 0) return true;
                continue;
            }
        } catch {
            // An exotic proxy / host object cannot be inspected reliably.
            return true;
        }

        let prototype;
        try { prototype = Object.getPrototypeOf(candidate); }
        catch { return true; }
        if (prototype !== Object.prototype && prototype !== null) return true;
        if (current.depth >= maxDepth) {
            // At least one more container exists beyond the configured horizon.
            // Its contents are unknown, so do not classify it as definitely empty.
            return true;
        }

        try {
            for (const key in candidate) {
                if (!Object.prototype.hasOwnProperty.call(candidate, key) || FORBIDDEN_KEYS.has(key)) continue;
                const descriptor = safeOwnDescriptor(candidate, key);
                if (descriptor && Object.prototype.hasOwnProperty.call(descriptor, 'value')) {
                    pending.push({ value: descriptor.value, depth: current.depth + 1 });
                }
                if (pending.length + visited >= MAX_FILTER_NODES) return true;
            }
        } catch {
            return true;
        }
    }
    return false;
}

function getElementSortValue(value) {
    if (typeof value === 'number') return Number.isFinite(value) ? value : null;
    if (typeof value !== 'string' || !value.trim()) return null;

    const numeric = Number(value);
    if (Number.isFinite(numeric)) return numeric;

    const timestamp = Date.parse(value);
    return Number.isFinite(timestamp) ? timestamp : null;
}

function selectLatestElement(items, sortPath) {
    if (!sortPath) {
        throw new Error('选择「最新记录」需要填写排序 / 时间字段路径，例如 updatedAt。');
    }

    const sorted = items
        .map((item, index) => ({
            item,
            index,
            sortValue: getElementSortValue(readElementPath(item, sortPath)),
        }))
        .filter(entry => entry.sortValue !== null)
        .sort((a, b) => (b.sortValue - a.sortValue) || (a.index - b.index));

    // 相同时间戳时保留 API 返回顺序；如需区分重复记录，应增加 ID 等筛选条件。
    return sorted.length ? sorted[0].item : null;
}

function applyElementFilters(value, filters, mapping = {}) {
    const active = (filters || []).filter(filter => filter && String(filter.key || '').trim());
    const mode = mapping.elementFilterMode === 'any' ? 'any' : 'all';
    const selection = ['all', 'first', 'last', 'firstValue', 'lastValue', 'latest', 'latestValue'].includes(mapping.elementSelection)
        ? mapping.elementSelection : 'all';
    const valuePath = String(mapping.elementValuePath || '').trim();
    const positionMode = ['keep_first', 'keep_last', 'remove_first', 'remove_last'].includes(mapping.elementPositionMode)
        ? mapping.elementPositionMode : 'none';
    const hasPositionRule = positionMode !== 'none';
    const needsQuery = active.length > 0 || selection !== 'all' || Boolean(valuePath) || hasPositionRule;

    if (!needsQuery) return value;

    const wasArray = Array.isArray(value);
    if (!wasArray && (value === undefined || value === null)) return FILTERED;

    const sourceLength = wasArray ? Math.max(0, Number(value.length) || 0) : 1;
    const scanLimit = Math.min(sourceLength, MAX_FILTER_ARRAY_ITEMS);
    const scanTruncated = wasArray && sourceLength > scanLimit;
    const needsTailOrGlobalOrdering = ['last', 'lastValue', 'latest', 'latestValue'].includes(selection);
    if (scanTruncated && (hasPositionRule || needsTailOrGlobalOrdering)) {
        throw new Error(`当前数组有 ${sourceLength.toLocaleString()} 项，超过记录筛选的 ${MAX_FILTER_ARRAY_ITEMS.toLocaleString()} 项扫描预算。此配置需要检查完整数组才能保证位置 / 最后 / 最新记录正确；请先缩小数据路径范围，或改用来源扩展提供的分页 / 快照方法。`);
    }

    // Do not copy a potentially enormous source array with slice(). Inspect only
    // up to the fixed budget and preserve original ordering for first selection.
    const matches = [];
    for (let index = 0; index < scanLimit; index += 1) {
        if (wasArray && !(index in value)) continue;
        const item = wasArray ? safeDescriptorValue(value, index) : value;
        if (active.length) {
            const results = active.map(filter => elementMatchesFilter(item, filter));
            const matched = mode === 'any' ? results.some(Boolean) : results.every(Boolean);
            if (!matched) continue;
        }
        matches.push(item);
    }
    if (!matches.length) {
        if (scanTruncated) {
            throw new Error(`记录筛选只检查了前 ${scanLimit.toLocaleString()} / ${sourceLength.toLocaleString()} 项，尚未找到匹配记录；未检查部分可能仍有结果。请缩小数据范围后重试。`);
        }
        return FILTERED;
    }

    // Positional windowing is only applied when the complete source was scanned.
    if (wasArray) {
        const rawCount = Number(mapping.elementPositionCount);
        const count = Number.isFinite(rawCount) ? Math.max(0, Math.floor(rawCount)) : 1;
        if (positionMode === 'keep_first') matches.splice(count);
        else if (positionMode === 'remove_first') matches.splice(0, count);
        else if (positionMode === 'keep_last') matches.splice(0, Math.max(0, matches.length - count));
        else if (positionMode === 'remove_last' && count > 0) matches.splice(Math.max(0, matches.length - count), count);
        if (!matches.length) return FILTERED;
    }

    if (selection === 'first') {
        matches.splice(1);
    } else if (selection === 'last') {
        matches.splice(0, matches.length - 1);
    } else if (selection === 'firstValue' || selection === 'lastValue' || selection === 'latest' || selection === 'latestValue') {
        const selectionPath = valuePath || '@value';
        if (selection === 'firstValue' || selection === 'lastValue' || selection === 'latestValue') {
            for (let index = matches.length - 1; index >= 0; index -= 1) {
                if (!isUsableElementValue(readElementPath(matches[index], selectionPath))) matches.splice(index, 1);
            }
            if (!matches.length) {
                if (scanTruncated) throw new Error(`记录筛选只检查了前 ${scanLimit.toLocaleString()} / ${sourceLength.toLocaleString()} 项，尚未找到非空值；未检查部分可能仍有结果。`);
                return FILTERED;
            }
        }
        if (selection === 'latest' || selection === 'latestValue') {
            if (wasArray) {
                const latest = selectLatestElement(matches, mapping.elementSortPath);
                if (latest === null) return FILTERED;
                matches.splice(0, matches.length, latest);
            } else {
                matches.splice(1);
            }
        } else if (selection === 'firstValue') {
            matches.splice(1);
        } else {
            matches.splice(0, matches.length - 1);
        }
    }

    if (valuePath) {
        const extracted = matches.map(item => readElementPath(item, valuePath));
        if (selection !== 'all') {
            if (extracted[0] === undefined) return FILTERED;
            if (['firstValue', 'lastValue', 'latestValue'].includes(selection) &&
                !isUsableElementValue(extracted[0])) return FILTERED;
            return extracted[0];
        }
        const usable = extracted.some(item => item !== undefined);
        if (!usable) return scanTruncated
            ? (() => { throw new Error(`记录筛选只检查了前 ${scanLimit.toLocaleString()} / ${sourceLength.toLocaleString()} 项，未找到目标字段；未检查部分可能仍有结果。`); })()
            : FILTERED;
        if (scanTruncated) extracted.push(`[扫描上限：仅检查前 ${scanLimit.toLocaleString()} / ${sourceLength.toLocaleString()} 项]`);
        return extracted;
    }

    if (selection !== 'all' || !wasArray) return matches[0];
    if (scanTruncated) matches.push(`[扫描上限：仅检查前 ${scanLimit.toLocaleString()} / ${sourceLength.toLocaleString()} 项]`);
    return matches;
}

function validateMacroName(name) {
    // Keep in sync with SillyTavern's macro identifier lexer: names start with a letter.
    return /^[A-Za-z][A-Za-z0-9_-]*$/.test(name);
}

function unregisterOurMacros() {
    const remaining = new Set();
    for (const name of registeredMacroNames) {
        try {
            if (typeof macrosApi?.registry?.unregisterMacro === 'function') macrosApi.registry.unregisterMacro(name);
            else if (typeof context.unregisterMacro === 'function') context.unregisterMacro(name);
        } catch (error) {
            console.warn(`[Universal Macro Bridge] 无法注销宏 ${name}:`, error);
            remaining.add(name);
        }
    }
    registeredMacroNames = remaining;
}

function getAsyncRequestState(signature) {
    if (!asyncRequestStates.has(signature)) {
        asyncRequestStates.set(signature, {
            requestId: 0,
            promise: null,
            isRefreshing: false,
            lastRequestedAt: 0,
            lastError: '',
            lastErrorAt: 0,
        });
    }
    return asyncRequestStates.get(signature);
}

function getAsyncCacheOptions() {
    return normalizeAsyncCacheSettings(settings?.asyncCache);
}

function getAsyncCacheAge(record, now = Date.now()) {
    return record ? Math.max(0, now - Number(record.updatedAt || 0)) : Infinity;
}

function getUsableAsyncCacheRecord(signature) {
    const record = asyncResultCache.get(signature);
    if (!record) return null;
    const options = getAsyncCacheOptions();
    const maxAge = (options.ttlSeconds + options.staleSeconds) * 1000;
    return getAsyncCacheAge(record) <= maxAge ? record : null;
}

function formatAsyncAge(ageMs) {
    if (!Number.isFinite(ageMs)) return '未知';
    if (ageMs < 1000) return '刚刚';
    if (ageMs < 60000) return `${Math.floor(ageMs / 1000)} 秒前`;
    if (ageMs < 3600000) return `${Math.floor(ageMs / 60000)} 分钟前`;
    return `${Math.floor(ageMs / 3600000)} 小时前`;
}

function describeAsyncCacheStatus(mapping) {
    if (!mapping || (mapping.sourceType && mapping.sourceType !== 'bridge' && mapping.sourceType !== 'javascript_bridge')) return null;
    if (!mapping.method || !mapping.bridgePath) return null;
    let signature;
    try { signature = asyncSignature(mapping.method, mapping.argsText || '[]', mapping.bridgePath); }
    catch { return null; }
    const record = asyncResultCache.get(signature);
    const request = asyncRequestStates.get(signature);
    if (!knownAsyncSignatures.has(signature) && !record) return null;

    const age = getAsyncCacheAge(record);
    const options = getAsyncCacheOptions();
    const freshMs = options.ttlSeconds * 1000;
    const staleMs = (options.ttlSeconds + options.staleSeconds) * 1000;
    const updated = record ? `上次成功更新：${formatAsyncAge(age)}` : '';
    if (request?.isRefreshing) {
        return {
            kind: 'refreshing',
            shortText: '刷新中',
            text: record ? `后台刷新中 · ${age <= staleMs ? '暂时沿用最近缓存' : '缓存已超期，宏将使用备用文本'} · ${updated}` : '首次异步读取中 · 尚无缓存结果',
        };
    }
    if (request?.lastError) {
        const error = String(request.lastError).replace(/\s+/g, ' ').slice(0, 160);
        if (record && age <= freshMs) {
            return { kind: 'warning', shortText: '刷新失败', text: `后台刷新失败，但最近成功缓存仍在有效期内 · ${updated} · ${error}` };
        }
        if (record && age <= staleMs) {
            return { kind: 'warning', shortText: '刷新失败', text: `刷新失败，暂时沿用已过期缓存 · ${updated} · ${error}` };
        }
        return { kind: 'error', shortText: '已超期', text: `刷新失败，缓存已超过可用期限 · 当前使用备用文本 · ${error}` };
    }
    if (!record) return { kind: 'pending', shortText: '等待结果', text: '异步接口已识别 · 尚无成功缓存，宏将使用备用文本' };
    if (age <= freshMs) return { kind: 'fresh', shortText: '缓存有效', text: `缓存有效 · ${updated}` };
    if (age <= staleMs) return { kind: 'stale', shortText: '沿用旧缓存', text: `缓存已过有效期，刷新前暂时沿用旧值 · ${updated}` };
    return { kind: 'expired', shortText: '缓存超期', text: `缓存已超过可用期限 · ${updated} · 当前宏将使用备用文本，直到刷新成功` };
}

function updateAsyncStatusLabels() {
    if (!uiRoot) return;
    for (const mapping of settings?.mappings || []) {
        const card = uiRoot.querySelector(`.umb-mapping[data-id="${CSS.escape(String(mapping.id))}"]`);
        if (!card) continue;
        const status = describeAsyncCacheStatus(mapping);
        const label = card.querySelector('[data-role="async-cache-status"]');
        if (label) {
            label.hidden = !status;
            label.textContent = status?.text || '';
            label.dataset.kind = status?.kind || '';
        }
        const summary = card.querySelector('[data-role="async-cache-summary"]');
        if (summary) {
            summary.hidden = !status;
            summary.textContent = status?.shortText || '';
            summary.dataset.kind = status?.kind || '';
        }
    }
}

function startAsyncRefresh(signature, methodName, args, bridgePath = settings.globalPath, {
    force = false,
    initialResultProvided = false,
    initialResult = undefined,
} = {}) {
    const state = getAsyncRequestState(signature);
    if (state.promise) return state.promise;
    const now = Date.now();
    if (!force && now - state.lastRequestedAt < ASYNC_REFRESH_INTERVAL_MS) return null;

    state.lastRequestedAt = now;
    state.isRefreshing = true;
    const requestId = ++state.requestId;
    updateAsyncStatusLabels();

    let result;
    try {
        result = initialResultProvided ? initialResult : callBridgeMethod(methodName, args, bridgePath);
    } catch (error) {
        state.isRefreshing = false;
        state.lastError = error?.message || String(error);
        state.lastErrorAt = Date.now();
        updateAsyncStatusLabels();
        const rejected = Promise.reject(error);
        rejected.catch(() => {});
        return rejected;
    }

    if (!result || typeof result.then !== 'function') {
        asyncResultCache.delete(signature);
        knownAsyncSignatures.delete(signature);
        state.isRefreshing = false;
        state.lastError = '';
        state.lastErrorAt = 0;
        updateAsyncStatusLabels();
        return Promise.resolve(result);
    }

    knownAsyncSignatures.add(signature);
    const promise = Promise.resolve(result)
        .then(value => {
            if (state.requestId === requestId) {
                asyncResultCache.set(signature, { value, updatedAt: Date.now() });
                state.lastError = '';
                state.lastErrorAt = 0;
            }
            return value;
        })
        .catch(error => {
            if (state.requestId === requestId) {
                state.lastError = error?.message || String(error);
                state.lastErrorAt = Date.now();
            }
            throw error;
        })
        .finally(() => {
            if (state.requestId === requestId) {
                state.isRefreshing = false;
                state.promise = null;
            }
            updateAsyncStatusLabels();
        });
    state.promise = promise;
    // Macro expansion is synchronous and intentionally does not await this promise.
    // Attach a rejection observer here; explicit Test actions still await and report errors.
    promise.catch(() => {});
    updateAsyncStatusLabels();
    return promise;
}

function registerOneMacro(mapping) {
    const name = mapping.name.trim();
    if (!validateMacroName(name)) throw new Error(`宏名称「${name}」无效。必须以英文字母开头，后续可使用字母、数字、下划线或短横线。`);

    const hasMacro = macrosApi?.registry?.hasMacro;
    if (typeof hasMacro === 'function' && hasMacro.call(macrosApi.registry, name)) {
        throw new Error(`宏「${name}」已被酒馆或其他扩展占用。请换一个名称。`);
    }

    const mappingId = mapping.id;
    const description = mapping.sourceType === 'prompt_registry'
        ? `读取酒馆提示词注入：${mapping.sourceKey} → ${mapping.path}`
        : mapping.sourceType === 'st_context'
            ? `读取酒馆上下文：${mapping.path}`
        : mapping.sourceType === 'st_global'
            ? `读取 SillyTavern API：${mapping.path}`
            : `读取 JavaScript Bridge 数据：${mapping.bridgePath} :: ${mapping.method} → ${mapping.path}`;
    const handler = () => {
        const liveMapping = settings.mappings.find(item => item.id === mappingId);
        if (!liveMapping || !liveMapping.enabled) return '';
        try {
            if (liveMapping.sourceType === 'prompt_registry') {
                const entry = getPromptRegistryEntry(liveMapping.sourceKey);
                if (promptFilterNeedsAcknowledgement(liveMapping, entry)) return liveMapping.fallback || '';
                return getMappingOutput(entry, liveMapping);
            }
            if (liveMapping.sourceType === 'st_context') {
                return getMappingOutput(getCurrentContext(), liveMapping);
            }
            if (liveMapping.sourceType === 'st_global') {
                return getMappingOutput(getSillyTavernApi(), liveMapping);
            }
            const signature = asyncSignature(liveMapping.method, liveMapping.argsText, liveMapping.bridgePath);
            const args = parseArgs(liveMapping.argsText);
            if (knownAsyncSignatures.has(signature)) {
                // 宏处理器必须同步返回：在后台刷新，按 TTL / 过期宽限策略读取最近缓存。
                const cached = asyncResultCache.get(signature);
                const age = getAsyncCacheAge(cached);
                const ttlMs = getAsyncCacheOptions().ttlSeconds * 1000;
                if (!cached || age > ttlMs) {
                    const refresh = startAsyncRefresh(signature, liveMapping.method, args, liveMapping.bridgePath);
                    refresh?.catch(error => console.warn(`[Universal Macro Bridge] 异步接口 ${liveMapping.method} 刷新失败：`, error));
                }
                const usable = getUsableAsyncCacheRecord(signature);
                if (!usable) return liveMapping.fallback || '';
                return getMappingOutput(usable.value, liveMapping);
            }
            const result = callBridgeMethod(liveMapping.method, args, liveMapping.bridgePath);
            if (result && typeof result.then === 'function') {
                const refresh = startAsyncRefresh(signature, liveMapping.method, args, liveMapping.bridgePath, {
                    force: true, initialResultProvided: true, initialResult: result,
                });
                refresh?.catch(error => console.warn(`[Universal Macro Bridge] 异步接口 ${liveMapping.method} 失败：`, error));
                const usable = getUsableAsyncCacheRecord(signature);
                if (!usable) return liveMapping.fallback || '';
                return getMappingOutput(usable.value, liveMapping);
            }
            return getMappingOutput(result, liveMapping);
        } catch (error) {
            console.warn(`[Universal Macro Bridge] 宏 ${name} 读取失败：`, error);
            return liveMapping.fallback || '';
        }
    };

    if (typeof macrosApi?.register === 'function') {
        const registration = macrosApi.register(name, { description, handler });
        const hasRegisteredMacro = typeof macrosApi?.registry?.hasMacro === 'function'
            ? macrosApi.registry.hasMacro(name)
            : registration !== null && registration !== false;
        if (registration === null || registration === false || !hasRegisteredMacro) {
            throw new Error(`酒馆未能注册宏「${name}」。请检查宏名称及酒馆宏引擎状态。`);
        }
    } else if (typeof context.registerMacro === 'function') {
        context.registerMacro(name, handler, description);
    } else {
        throw new Error('当前 SillyTavern 未提供可用的宏注册接口。');
    }
    registeredMacroNames.add(name);
}

function refreshMacros() {
    unregisterOurMacros();
    const seen = new Set();
    const errors = [];
    for (const mapping of settings.mappings) {
        if (!mapping.enabled) continue;
        const name = mapping.name.trim();
        if (!name) continue;
        const lowerName = name.toLowerCase();
        if (seen.has(lowerName)) {
            errors.push(`宏名称重复：${name}`);
            continue;
        }
        seen.add(lowerName);
        try { registerOneMacro(mapping); } catch (error) { errors.push(error.message || String(error)); }
    }
    renderMappings();
    if (errors.length) setStatus(`部分宏未注册：${errors.join('；')}`, 'warning');
    return errors;
}

function setStatus(message, kind = 'info') {
    const status = uiRoot?.querySelector('#umb-status');
    if (!status) return;
    status.textContent = message;
    status.dataset.kind = kind;
}

function setRegistrationOutcome(successMessage, registrationErrors = []) {
    if (registrationErrors.length) {
        const details = registrationErrors.slice(0, 3).join('；');
        const remaining = registrationErrors.length > 3 ? `；另有 ${registrationErrors.length - 3} 项错误` : '';
        setStatus(`${successMessage}；但有 ${registrationErrors.length} 个宏未能注册：${details}${remaining}`, 'warning');
        return;
    }
    setStatus(successMessage, 'success');
}

function renderMethods() {
    const select = uiRoot?.querySelector('#umb-method');
    if (!select) return;
    const previous = select.value;
    select.innerHTML = renderMethodsOptionsMarkup(scanMethods, scanMethods.some(item => item.name === previous) ? previous : (scanMethods[0]?.name || ''));
    if (!scanMethods.length) select.value = '';
}

function renderPaths(result) {
    const rootType = Array.isArray(result) ? 'array' : result === null ? 'null' : typeof result;
    const discovered = flattenDataPaths(result);
    lastTestPathsTruncated = discovered.length >= MAX_DISCOVERED_PATHS;
    lastTestPaths = [{ path: '@root', type: rootType, preview: previewValue(result, 180) }, ...discovered];
    applyExplorerSearch();
}

function applyExplorerSearch() {
    const search = (uiRoot?.querySelector('#umb-search')?.value || '').trim().toLowerCase();
    const select = uiRoot?.querySelector('#umb-path-select');
    if (select) {
        const paths = lastTestPaths.filter(item => !search || `${item.path} ${item.type} ${item.preview}`.toLowerCase().includes(search));
        const previous = select.value;
        select.innerHTML = renderDataPathOptionsMarkup(paths, paths.some(item => item.path === previous) ? previous : '');
        const count = uiRoot.querySelector('#umb-path-count');
        if (count) count.textContent = `当前识别 ${lastTestPaths.length} 个数据路径；搜索后显示 ${paths.length} 个。${lastTestPathsTruncated ? ` 已达到 ${MAX_DISCOVERED_PATHS} 条路径保护上限，数组按首部与最新尾部样本发现。` : ''}`;
    }
}

function renderGlobalResults() {
    const container = uiRoot?.querySelector('#umb-global-results');
    if (!container) return;
    const search = (uiRoot.querySelector('#umb-global-search')?.value || '').trim().toLowerCase();
    const kind = uiRoot.querySelector('#umb-global-kind')?.value || 'all';
    const candidates = globalScanResults.filter(item => {
        if (kind === 'bridges' && !item.likelyExtensionBridge) return false;
        const haystack = `${item.path} ${item.methods.join(' ')} ${item.keyCount}`.toLowerCase();
        return !search || haystack.includes(search);
    });
    const pageCount = Math.max(1, Math.ceil(candidates.length / GLOBAL_RESULTS_PAGE_SIZE));
    globalScanPage = Math.min(globalScanPage, pageCount - 1);
    const visible = candidates.slice(0, (globalScanPage + 1) * GLOBAL_RESULTS_PAGE_SIZE);
    container.innerHTML = renderGlobalResultsMarkup({
        visible, total: candidates.length, remaining: Math.max(0, candidates.length - visible.length),
        truncated: globalScanTruncated, hasScanned: globalScanHasRun, maxResults: MAX_GLOBAL_RESULTS, maxNodes: MAX_GLOBAL_NODES,
    });
}


function getMappingGroupLabel(mapping) {
    const custom = String(mapping.category || '').trim();
    if (custom) return `自定义分类：${custom}`;
    if (mapping.sourceType === 'prompt_registry') return '来源：酒馆提示词注入';
    if (mapping.sourceType === 'st_context') return '来源：SillyTavern 上下文';
    if (mapping.sourceType === 'st_global') return '来源：SillyTavern API';
    return `来源接口：${mapping.bridgePath || '未指定'}`;
}

function renderMappings() {
    const container = uiRoot?.querySelector('#umb-mappings');
    if (!container) return;

    for (const detail of container.querySelectorAll('details[data-ui-state-key]')) {
        const key = detail.dataset.uiStateKey;
        if (key) settings.uiState.details[key] = Boolean(detail.open);
    }
    for (const group of container.querySelectorAll('.umb-category-group[data-group-key]')) {
        settings.uiState.groups[group.dataset.groupKey] = group.dataset.collapsed === 'true';
    }

    const activeMappingIds = new Set(settings.mappings.map(mapping => String(mapping.id)));
    const mappingDetailPrefixes = new Set(['mapping', 'records', 'latest-time', 'status', 'regex', 'format']);
    for (const key of Object.keys(settings.uiState.details)) {
        const separator = key.indexOf(':');
        if (separator < 0) continue;
        const prefix = key.slice(0, separator);
        const mappingId = key.slice(separator + 1);
        if (mappingDetailPrefixes.has(prefix) && !activeMappingIds.has(mappingId)) delete settings.uiState.details[key];
    }

    if (!settings.mappings.length) {
        container.innerHTML = '<div class="umb-empty">还没有宏映射。可以扫描接口、浏览酒馆上下文，或从提示词注入列表直接创建宏。</div>';
        settings.uiState.groups = {};
        saveSettings();
        return;
    }

    const groups = new Map();
    for (const mapping of settings.mappings) {
        const rulesMarkup = renderCleanRulesMarkup(mapping.cleanRules);
        const preview = getCachedPreview(mapping);
        const previewMismatch = describeTestMismatch(mapping);
        const card = renderMappingCardMarkup({
            mapping,
            rulesMarkup,
            preview,
            previewBadgeText: previewMismatch.badge,
            previewOk: previewMismatch.kind === 'ok',
            previewMeta: preview ? `${preview.length.toLocaleString()} 字符 · ${tokenEstimateLabel(preview)}` : '',
            origin: describeMappingOrigin(mapping),
            categoryChip: mapping.category ? `分类：${mapping.category}` : mapping.sourceType === 'prompt_registry' ? '酒馆提示词注入' : mapping.sourceType === 'st_context' ? 'SillyTavern 上下文' : mapping.sourceType === 'st_global' ? 'SillyTavern API' : '按来源接口归类',
            previewButtonLabel: mapping.sourceType === 'prompt_registry' ? '刷新此注入预览' : mapping.sourceType === 'st_context' ? '刷新上下文预览' : mapping.sourceType === 'st_global' ? '刷新 API 预览' : '切换到此接口并测试',
            asyncStatus: describeAsyncCacheStatus(mapping),
        });
        const groupName = getMappingGroupLabel(mapping);
        if (!groups.has(groupName)) groups.set(groupName, []);
        groups.get(groupName).push(card);
    }

    const currentGroupNames = new Set(groups.keys());
    for (const key of Object.keys(settings.uiState.groups)) {
        if (!currentGroupNames.has(key)) delete settings.uiState.groups[key];
    }
    const groupMarkup = [...groups.entries()].map(([groupName, cards]) => ({
        groupName,
        cards,
        collapsed: settings.uiState.groups[groupName] === true,
    }));
    container.innerHTML = renderMappingGroupsMarkup(groupMarkup);
    restorePersistentDetails(container);
    saveSettings();
}

function decodeSeparators(value) {
    return String(value ?? '').replace(/\\n/g, '\n').replace(/\\r/g, '\r').replace(/\\t/g, '\t');
}

function describeTestMismatch(mapping) {
    if (mapping.sourceType === 'prompt_registry') {
        return { kind: 'ok', badge: '实时读取酒馆注入', message: '' };
    }
    if (mapping.sourceType === 'st_context') {
        return { kind: 'ok', badge: '实时读取酒馆上下文', message: '' };
    }
    if (mapping.sourceType === 'st_global') {
        return { kind: 'ok', badge: '实时读取 SillyTavern API', message: '' };
    }
    if (!lastTestMethod) {
        return {
            kind: 'no-test',
            badge: '尚未测试',
            message: '尚未测试任何方法。请先在上方方法下拉框选择方法并点击「测试方法」，然后再点此按钮。',
        };
    }
    if (lastTestResult === null || lastTestResult === undefined) {
        return {
            kind: 'empty-result',
            badge: '测试结果为空',
            message: '最近一次测试成功返回了 null / undefined，但没有可映射的数据。请改用返回实际数据的方法，或检查该方法是否需要参数。',
        };
    }
    if (mapping.bridgePath !== lastTestBridgePath) {
        return {
            kind: 'bridge-mismatch',
            badge: `最近测试接口 ${lastTestBridgePath || '未知'}`,
            message: `此宏来源于 ${mapping.bridgePath}，但最近一次测试使用的是 ${lastTestBridgePath || '未知接口'}。请切换到该宏的来源接口并重新测试。`,
        };
    }
    if (mapping.method !== lastTestMethod) {
        return {
            kind: 'method-mismatch',
            badge: `最近测试 ${lastTestMethod}()`,
            message: `此宏调用 ${mapping.method}()，但最近一次测试的是 ${lastTestMethod}()。请在上方方法下拉框选择 ${mapping.method}()、参数填 ${mapping.argsText}，点击「测试方法」，再点此按钮。`,
        };
    }
    if (mapping.argsText !== lastTestArgsText) {
        return {
            kind: 'args-mismatch',
            badge: '参数不匹配',
            message: `方法与最近测试一致，但参数不同：最近测试参数 ${lastTestArgsText}，此宏参数 ${mapping.argsText}。请让两者一致后重新测试。`,
        };
    }
    return { kind: 'ok', badge: '最近测试数据可用', message: '' };
}

function getCachedPreview(mapping) {
    if (mapping.sourceType === 'prompt_registry') {
        try {
            const entry = getPromptRegistryEntry(mapping.sourceKey);
            if (promptFilterNeedsAcknowledgement(mapping, entry)) return '该注入现在带有 filter。请重新从注入列表确认是否接受读取原始 value。';
            return getMappingOutput(entry, mapping);
        }
        catch (error) { return `预览错误：${error.message || error}`; }
    }
    if (mapping.sourceType === 'st_context') {
        try { return getMappingOutput(getCurrentContext(), mapping); }
        catch (error) { return `预览错误：${error.message || error}`; }
    }
    if (mapping.sourceType === 'st_global') {
        try { return getMappingOutput(getSillyTavernApi(), mapping); }
        catch (error) { return `预览错误：${error.message || error}`; }
    }
    const mismatch = describeTestMismatch(mapping);
    if (mismatch.kind !== 'ok') return mismatch.message;
    try { return getMappingOutput(lastTestResult, mapping); } catch (error) { return `预览错误：${error.message || error}`; }
}

function clearLastTestState(message = '接口路径已改变，请重新测试方法。') {
    // Invalidate pending async tests as well; they must not repopulate a cleared UI.
    testRequestSequence += 1;
    lastTestResult = null;
    lastTestMethod = '';
    lastTestBridgePath = '';
    lastTestArgsText = '[]';
    lastTestPaths = [];
    lastTestPathsTruncated = false;
    const preview = uiRoot?.querySelector('#umb-preview');
    const meta = uiRoot?.querySelector('#umb-preview-meta');
    const pathSelect = uiRoot?.querySelector('#umb-path-select');
    const pathCount = uiRoot?.querySelector('#umb-path-count');
    if (preview) preview.textContent = '测试结果已清除。请重新测试当前接口。';
    if (meta) meta.textContent = '等待当前接口的测试数据';
    if (pathSelect) pathSelect.innerHTML = '<option value="">请先测试当前接口…</option>';
    if (pathCount) pathCount.textContent = '接口已切换；重新测试后会显示可用数据路径。';
    const manual = uiRoot?.querySelector('#umb-path-manual');
    if (manual) manual.value = '';
    if (message) setStatus(message, 'info');
    renderMappings();
}

function scanInterface() {
    // A result from a previous bridge must not overwrite a newer selection.
    testRequestSequence += 1;
    try {
        const pathText = uiRoot.querySelector('#umb-global-path').value.trim();
        const normalizedPath = normalizeGlobalPath(pathText).join('.');
        const bridge = resolveGlobalObject(normalizedPath);
        const previousTestPath = lastTestBridgePath;
        settings.globalPath = normalizedPath;
        if (previousTestPath && previousTestPath !== normalizedPath) {
            clearLastTestState('接口已切换；旧测试结果已清除，请测试当前接口。');
        }
        activeBridgePath = normalizedPath;
        saveSettings();
        uiRoot.querySelector('#umb-global-path').value = normalizedPath;
        scanMethods = discoverMethods(bridge);
        renderMethods();
        renderMappings();
        if (!scanMethods.length) setStatus('已找到对象，但没有发现可读取的公开方法。', 'warning');
        else setStatus(`接口已连接，发现 ${scanMethods.length} 个公开方法。扫描过程没有执行这些方法。`, 'success');
    } catch (error) {
        scanMethods = [];
        renderMethods();
        setStatus(error.message || String(error), 'error');
    }
}

async function testSelectedMethod() {
    const requestSequence = ++testRequestSequence;
    const methodName = uiRoot.querySelector('#umb-method').value;
    const argsText = uiRoot.querySelector('#umb-test-args').value.trim() || '[]';
    if (!methodName) return setStatus('请先选择一个接口方法。', 'warning');
    try {
        const args = parseArgs(argsText);
        setStatus(`正在执行 ${methodName}()…`, 'info');
        const bridgePath = normalizeGlobalPath(uiRoot.querySelector('#umb-global-path').value.trim()).join('.');
        activeBridgePath = bridgePath;
        const signature = asyncSignature(methodName, argsText, bridgePath);
        const result = await startAsyncRefresh(signature, methodName, args, bridgePath, { force: true });
        if (requestSequence !== testRequestSequence) return;
        const testContextChanged = methodName !== lastTestMethod || bridgePath !== lastTestBridgePath || argsText !== lastTestArgsText;
        if (testContextChanged) {
            // A path manually chosen for a different method / argument set may not
            // exist in this result. Clear it so the new result's selection is used.
            const manualPathInput = uiRoot.querySelector('#umb-path-manual');
            if (manualPathInput) manualPathInput.value = '';
        }
        lastTestResult = result;
        lastTestMethod = methodName;
        lastTestBridgePath = bridgePath;
        lastTestArgsText = argsText;
        uiRoot.querySelector('#umb-preview').textContent = previewValue(result);
        updatePreviewMeta(result);
        renderPaths(result);
        if (testContextChanged) {
            const selectedPath = uiRoot.querySelector('#umb-path-select')?.value || '';
            const macroNameInput = uiRoot.querySelector('#umb-new-macro-name');
            if (selectedPath && macroNameInput) macroNameInput.value = suggestedMacroName(selectedPath);
        }
        renderMappings();
        const state = result && typeof result === 'object' && 'status' in result ? `；status = ${String(result.status)}` : '';
        const cacheNote = knownAsyncSignatures.has(signature) ? '（异步结果已写入缓存）' : '';
        setStatus(`测试成功：${methodName}()${state}${cacheNote}。方法与参数一致的宏预览已自动刷新；其他宏卡片上会显示「不匹配」徽章，使用宏卡片上的「切换到此接口并测试」可自动恢复对应测试配置。`, 'success');
    } catch (error) {
        if (requestSequence !== testRequestSequence) return;
        lastTestResult = null;
        lastTestMethod = '';
        lastTestBridgePath = '';
        lastTestPaths = [];
        lastTestPathsTruncated = false;
        uiRoot.querySelector('#umb-preview').textContent = error.stack || error.message || String(error);
        updatePreviewMeta(error.stack || error.message || String(error));
        uiRoot.querySelector('#umb-path-select').innerHTML = '<option value="">没有可用数据路径</option>';
        setStatus(`测试失败：${error.message || String(error)}`, 'error');
    }
}

function scanGlobals() {
    try {
        const depth = Number(uiRoot.querySelector('#umb-global-depth').value) || 3;
        setStatus('正在安全扫描 globalThis（仅读取数据属性，不执行 getter 或方法）…', 'info');
        const result = scanGlobalThis(Math.min(5, Math.max(1, depth)));
        globalScanResults = result.results;
        globalScanHasRun = true;
        globalScanPage = 0;
        globalScanTruncated = result.truncated;
        renderGlobalResults();
        const bridgeCount = result.results.filter(item => item.likelyExtensionBridge).length;
        const capMessage = result.truncated ? '；已达到扫描保护上限，可用搜索缩小范围或填写已知路径' : '';
        setStatus(`扫描完成：检查 ${result.inspected} 个对象，发现 ${result.results.length} 个候选对象，其中 ${bridgeCount} 个含公开方法（可能是扩展接口）${capMessage}。`, result.truncated ? 'warning' : 'success');
    } catch (error) {
        setStatus(`全局扫描失败：${error.message || error}`, 'error');
    }
}

function suggestedMacroName(path) {
    const cleaned = String(path || '').replace(/\[\]/g, '_items').replace(/\[(\d+)\]/g, '_$1')
        .replace(/[^A-Za-z0-9_]+/g, '_').replace(/^\d+/, '').replace(/^_+|_+$/g, '').toLowerCase();
    return cleaned ? `memory_${cleaned}` : 'memory_data';
}

function suggestedPromptMacroName(key) {
    const cleaned = String(key || '').replace(/[^A-Za-z0-9_]+/g, '_').replace(/^\d+/, '').replace(/^_+|_+$/g, '').toLowerCase();
    const base = `prompt_${cleaned || 'injection'}`;
    let candidate = base;
    let suffix = 2;
    while (settings.mappings.some(mapping => mapping.name.toLowerCase() === candidate.toLowerCase())) {
        candidate = `${base}_${suffix++}`;
    }
    return candidate;
}

function addPromptMapping(sourceKey) {
    const key = String(sourceKey || '');
    if (!key) return setStatus('无效的提示词注入 ID。', 'warning');
    const sourceEntry = getPromptRegistryEntry(key);
    if (sourceEntry === undefined || sourceEntry === null) return setStatus('该注入已不存在；请刷新注入列表。', 'warning');
    const hasFilter = typeof safeDescriptorValue(sourceEntry, 'filter') === 'function';
    const existing = settings.mappings.find(item => item.sourceType === 'prompt_registry' && item.sourceKey === key);
    if (existing) {
        if (hasFilter && existing.promptFilterAcknowledged !== true) {
            if (!confirm(`「${key}」带有酒馆注入过滤函数。当前宏读取注册表中的原始 value，不会执行或继承来源插件的 filter，因此可能在来源插件原本不发送时仍输出文本。确认允许这个宏读取原始 value 吗？`)) return;
            existing.promptFilterAcknowledged = true;
            saveSettings();
            const registrationErrors = refreshMacros();
            renderMappings();
            renderPromptInjections();
            setRegistrationOutcome(`已确认宏 {{${existing.name}}} 读取「${key}」的原始 value。`, registrationErrors);
            return;
        }
        return setStatus(`提示词注入「${key}」已经关联宏 {{${existing.name}}}。`, 'info');
    }
    if (hasFilter && !confirm(`「${key}」带有酒馆注入过滤函数。新宏会读取注册表中的原始 value，不会执行或继承来源插件的 filter，因此可能在来源插件原本不发送时仍输出文本。仍要创建吗？`)) return;
    const name = suggestedPromptMacroName(key);
    if (!validateMacroName(name)) return setStatus('无法生成有效宏名称。', 'warning');
    if (settings.mappings.some(item => item.name.toLowerCase() === name.toLowerCase())) {
        return setStatus(`宏名称 {{${name}}} 已被其他映射使用；请在该宏名称上修改为不重复的名称，或先重命名冲突项。`, 'warning');
    }
    settings.mappings.push(normalizeMapping({
        id: makeId(), name, sourceType: 'prompt_registry', sourceKey: key, promptFilterAcknowledged: hasFilter,
        bridgePath: 'SillyTavern.getContext().extensionPrompts', method: '', path: 'value', argsText: '[]',
        format: 'auto', fallback: '', enabled: true,
    }));
    saveSettings();
    const registrationErrors = refreshMacros();
    renderMappings();
    renderPromptInjections();
    setRegistrationOutcome(`已创建提示词注入宏 {{${name}}}。它会在宏展开时读取该注入 ID 的最新内容。`, registrationErrors);
}

function promptMatchSnippet(text, query, maxLength = 150) {
    const source = String(text ?? '');
    const terms = String(query ?? '').trim().split(/\s+/u).filter(Boolean);
    if (!source || !terms.length) return '';
    const lower = source.toLocaleLowerCase();
    const indexes = terms.map(term => lower.indexOf(term)).filter(index => index >= 0);
    if (!indexes.length) return '';
    const index = Math.min(...indexes);
    const start = Math.max(0, index - 45);
    const end = Math.min(source.length, start + maxLength);
    return `${start > 0 ? '…' : ''}${source.slice(start, end)}${end < source.length ? '…' : ''}`;
}

function addContextMapping(path, requestedSourceMode = contextSourceMode) {
    const sourceMode = requestedSourceMode === 'global' ? 'global' : 'context';
    const sourceType = sourceMode === 'global' ? 'st_global' : 'st_context';
    const displayPath = sourceType === 'st_global' && !String(path).startsWith('SillyTavern.') ? `SillyTavern.${path}` : String(path);
    const rootsForMode = sourceMode === contextSourceMode ? contextRootEntries : getContextRootSnapshot(sourceMode);
    const rootEntry = rootsForMode.find(item => item.path === displayPath || (sourceType === 'st_global' && item.key === path)
        || displayPath.startsWith(`${item.path}.`) || displayPath.startsWith(`${item.path}[]`));
    const entry = contextPathEntries.find(item => item.path === displayPath) || rootEntry;
    const categoryLabel = entry?.categoryLabel || rootEntry?.categoryLabel || '酒馆上下文';
    const storedPath = sourceType === 'st_global' ? displayPath.replace(/^SillyTavern\./, '') : displayPath;
    const name = suggestedMacroName(displayPath);
    if (!validateMacroName(name)) return setStatus('无法根据上下文路径生成有效宏名称，请手动使用「从返回数据创建宏」创建。', 'warning');
    if (settings.mappings.some(item => item.name.toLowerCase() === name.toLowerCase())) {
        return setStatus(`宏名称 {{${name}}} 已存在。请重命名已有宏后再创建，或从宏设置中修改来源路径。`, 'warning');
    }
    settings.mappings.push(normalizeMapping({
        id: makeId(), name, sourceType, sourceKey: '',
        bridgePath: sourceType === 'st_global' ? 'SillyTavern' : 'SillyTavern.getContext()', method: '', argsText: '[]', path: storedPath,
        category: `${sourceType === 'st_global' ? 'SillyTavern API' : '酒馆上下文'} / ${categoryLabel}`, format: 'auto', fallback: '', enabled: true,
    }));
    saveSettings();
    const registrationErrors = refreshMacros();
    renderMappings();
    setRegistrationOutcome(`已创建上下文宏 {{${name}}}。每次宏展开时都会重新读取当前 ${sourceType === 'st_global' ? 'SillyTavern API' : 'Context'}。`, registrationErrors);
}


function normalizeSearchText(value) {
    return String(value ?? '').normalize('NFKC').toLocaleLowerCase()
        .replace(/[_-]+/gu, ' ').replace(/\s+/gu, ' ').trim();
}

function yieldToUiThread() {
    return new Promise(resolve => setTimeout(resolve, 0));
}

function allSearchTermsInPath(path, terms) {
    const searchable = normalizeSearchText(path);
    return terms.every(term => searchable.includes(term));
}

async function findTermsInLargeString(text, terms, runId, budget) {
    const found = new Map();
    const chunkSize = 64 * 1024;
    const overlap = Math.max(32, ...terms.map(term => term.length));
    const source = String(text ?? '');
    for (let offset = 0; offset < source.length; offset += chunkSize) {
        if (runId !== chatSearchRunId) return null;
        const payloadLength = Math.min(chunkSize, source.length - offset);
        if (budget.scannedChars + payloadLength > CHAT_SEARCH_MAX_CHARS) {
            budget.limitReason = '已达到总字符扫描上限';
            return { positions: found, limited: true };
        }
        budget.scannedChars += payloadLength;
        const start = Math.max(0, offset - overlap);
        const end = Math.min(source.length, offset + chunkSize);
        const chunk = source.slice(start, end).toLocaleLowerCase();
        for (const term of terms) {
            if (found.has(term)) continue;
            const index = chunk.indexOf(term);
            if (index !== -1) found.set(term, start + index);
        }
        if (terms.every(term => found.has(term))) return { positions: found, limited: false };
        if (budget.scannedChars > 0 && budget.scannedChars % (1024 * 1024) < chunkSize) {
            await yieldToUiThread();
        }
    }
    return { positions: found, limited: false };
}

function excerptAt(text, index, length = 190) {
    const start = Math.max(0, index - Math.floor(length * 0.35));
    const end = Math.min(text.length, start + length);
    return `${start ? '…' : ''}${text.slice(start, end)}${end < text.length ? '…' : ''}`;
}

async function searchOneChatMessage(message, messageIndex, terms, includeMes, runId, budget) {
    const hits = [];
    const hitPaths = new Set();
    const seen = new WeakSet();
    // Search the whole message record so extension fields stored directly on
    // chat[i] are discoverable too. The potentially large `mes` body is opt-in.
    const stack = [{ value: message, path: `chat[${messageIndex}]`, depth: 0, pathMatchedAncestor: false, isMessageRoot: true }];
    let localNodes = 0;
    let truncated = false;
    const addHit = (path, snippet) => {
        if (hitPaths.has(path)) return;
        hitPaths.add(path);
        if (hits.length < 40) hits.push({ path, snippet });
        else truncated = true;
    };

    while (stack.length && localNodes < CHAT_SEARCH_MAX_NODES_PER_MESSAGE && budget.nodes < CHAT_SEARCH_MAX_NODES) {
        if (runId !== chatSearchRunId) return null;
        const current = stack.pop();
        localNodes += 1;
        budget.nodes += 1;
        const value = current.value;
        const pathMatched = !current.pathMatchedAncestor && allSearchTermsInPath(current.path, terms);

        if (typeof value === 'string') {
            const search = await findTermsInLargeString(value, terms, runId, budget);
            if (search === null || runId !== chatSearchRunId) return null;
            if (terms.every(term => search.positions.has(term))) {
                const firstIndex = Math.min(...search.positions.values());
                addHit(current.path, excerptAt(value, firstIndex));
            } else if (pathMatched) {
                addHit(current.path, `[字段路径命中] ${current.path}\n${value.slice(0, 150)}`);
            }
            if (search.limited) truncated = true;
            if (budget.limitReason) { truncated = true; break; }
            continue;
        }
        if (pathMatched) {
            addHit(current.path, `[字段路径 / 名称命中] ${current.path}\n${describePathValue(value).preview}`);
        }
        if (!value || typeof value !== 'object' || seen.has(value)) continue;
        if (current.depth >= 16) { truncated = true; continue; }
        seen.add(value);

        if (Array.isArray(value)) {
            const length = Math.max(0, Number(safeDescriptorValue(value, 'length')) || 0);
            const indexes = sampledArrayIndexes(length, CHAT_SEARCH_ARRAY_SAMPLES);
            if (indexes.length < length) truncated = true;
            for (let cursor = indexes.length - 1; cursor >= 0; cursor -= 1) {
                const index = indexes[cursor];
                const descriptor = safeOwnDescriptor(value, String(index));
                if (descriptor && Object.prototype.hasOwnProperty.call(descriptor, 'value')) {
                    stack.push({ value: descriptor.value, path: `${current.path}[${index}]`, depth: current.depth + 1, pathMatchedAncestor: current.pathMatchedAncestor || pathMatched });
                }
            }
        } else {
            try {
                let childCount = 0;
                for (const key in value) {
                    if (!Object.prototype.hasOwnProperty.call(value, key) || FORBIDDEN_KEYS.has(key)) continue;
                    if (current.isMessageRoot && key === 'mes' && !includeMes) continue;
                    const descriptor = safeOwnDescriptor(value, key);
                    if (!descriptor || !Object.prototype.hasOwnProperty.call(descriptor, 'value')) continue;
                    const childPath = `${current.path}.${key}`;
                    // The path itself includes property names; evaluate it when the node is popped.
                    stack.push({ value: descriptor.value, path: childPath, depth: current.depth + 1, pathMatchedAncestor: current.pathMatchedAncestor || pathMatched, isMessageRoot: false });
                    childCount += 1;
                    if (childCount >= CHAT_SEARCH_MAX_CHILDREN_PER_OBJECT) { truncated = true; break; }
                    if (budget.nodes + stack.length >= CHAT_SEARCH_MAX_NODES) { truncated = true; break; }
                }
            } catch {
                truncated = true;
            }
        }
        if (budget.nodes % CHAT_SEARCH_YIELD_NODES === 0) await yieldToUiThread();
        if (budget.limitReason) { truncated = true; break; }
    }
    if (stack.length || localNodes >= CHAT_SEARCH_MAX_NODES_PER_MESSAGE || budget.nodes >= CHAT_SEARCH_MAX_NODES) truncated = true;
    hits.truncated = truncated;
    return hits;
}

function updateChatSearchControls(active) {
    const start = uiRoot?.querySelector('#umb-chat-search-start');
    const stop = uiRoot?.querySelector('#umb-chat-search-stop');
    if (start) start.disabled = active;
    if (stop) stop.disabled = !active;
    chatSearchActive = active;
}

function summarizeChatSearchResults(groups) {
    return [...groups.values()]
        .map(result => ({
            ...result,
            messageLabel: `匹配 ${result.messageCount} 条消息 · 最新 ${result.latestLabel}${result.truncated ? ' · 部分消息达到扫描上限' : ''}`,
            samplePath: result.path,
            wildcardPath: result.macroPath,
        }))
        .sort((a, b) => b.messageCount - a.messageCount || a.macroPath.localeCompare(b.macroPath));
}

async function searchChatContent() {
    const input = uiRoot?.querySelector('#umb-chat-search-query');
    const status = uiRoot?.querySelector('#umb-chat-search-status');
    const resultsContainer = uiRoot?.querySelector('#umb-chat-search-results');
    const query = String(input?.value || '').trim();
    const terms = [...new Set(normalizeSearchText(query).split(/\s+/u).filter(Boolean))];
    if (!terms.length) return setStatus('请先输入一个或多个提示词关键词。', 'warning');
    if (contextSourceMode !== 'context') {
        const sourceSelect = uiRoot.querySelector('#umb-context-source');
        if (sourceSelect) sourceSelect.value = 'context';
        contextSourceMode = 'context';
        refreshContextExplorer();
    }
    const chat = safeDescriptorValue(getCurrentContext(), 'chat');
    if (!Array.isArray(chat)) {
        if (status) status.textContent = '当前 Context 没有公开 chat 数组。';
        return setStatus('当前 Context 没有公开 chat 数组。', 'warning');
    }

    const runId = ++chatSearchRunId;
    const includeMes = Boolean(uiRoot.querySelector('#umb-chat-search-include-mes')?.checked);
    const limitValue = uiRoot.querySelector('#umb-chat-search-limit')?.value || '500';
    const length = Math.max(0, Number(safeDescriptorValue(chat, 'length')) || 0);
    const requestedLimit = limitValue === 'all' ? length : Math.min(length, Math.max(1, Number(limitValue) || 500));
    const limit = Math.min(requestedLimit, CHAT_SEARCH_MAX_MESSAGES);
    const cappedMessages = limit < requestedLimit;
    const startIndex = Math.max(0, length - limit);
    const groups = new Map();
    const budget = { nodes: 0, scannedChars: 0, limitReason: '' };
    let scanned = 0;
    let occurrences = 0;
    let truncatedMessages = 0;
    const maxResults = CHAT_SEARCH_MAX_RESULTS;
    updateChatSearchControls(true);
    if (resultsContainer) resultsContainer.innerHTML = '';
    if (status) status.textContent = `准备搜索最近 ${limit.toLocaleString()} 条聊天记录；检索目标为消息元数据（跳过 mes）${includeMes ? ' 与 mes 正文' : ''}……`;
    setStatus('正在按消息倒序分批检索 chat[]；可以随时停止。', 'info');

    const refreshResults = () => {
        if (resultsContainer) resultsContainer.innerHTML = renderChatSearchResultsMarkup(summarizeChatSearchResults(groups));
    };

    try {
        for (let index = length - 1; index >= startIndex; index -= 1) {
            if (runId !== chatSearchRunId || budget.limitReason) break;
            if (budget.nodes >= CHAT_SEARCH_MAX_NODES || budget.scannedChars >= CHAT_SEARCH_MAX_CHARS) {
                budget.limitReason ||= budget.nodes >= CHAT_SEARCH_MAX_NODES ? '已达到总节点扫描上限' : '已达到总字符扫描上限';
                break;
            }
            const descriptor = safeOwnDescriptor(chat, String(index));
            if (!descriptor || !Object.prototype.hasOwnProperty.call(descriptor, 'value')) { scanned += 1; continue; }
            const message = descriptor.value;
            if (!message || typeof message !== 'object') { scanned += 1; continue; }
            const hits = await searchOneChatMessage(message, index, terms, includeMes, runId, budget);
            if (hits === null || runId !== chatSearchRunId) break;
            if (hits.truncated) truncatedMessages += 1;
            if (hits.length) {
                const name = safeDescriptorValue(message, 'name');
                const isUser = safeDescriptorValue(message, 'is_user');
                const isSystem = safeDescriptorValue(message, 'is_system');
                const role = isSystem ? 'system' : isUser ? 'user' : (typeof name === 'string' && name ? name : 'assistant / extension');
                const latestLabel = `chat[${index}] · ${role}`;
                const pathsInThisMessage = new Set();
                for (const hit of hits) {
                    const macroPath = hit.path.replace(/\[\d+\]/gu, '[]');
                    let group = groups.get(macroPath);
                    if (!group) {
                        if (groups.size >= maxResults) { budget.limitReason = `已达到 ${maxResults} 个不同路径的结果上限`; break; }
                        group = { path: hit.path, macroPath, snippet: hit.snippet, latestLabel, messageCount: 0, truncated: false };
                        groups.set(macroPath, group);
                    }
                    if (!pathsInThisMessage.has(macroPath)) { group.messageCount += 1; pathsInThisMessage.add(macroPath); }
                    if (hits.truncated) group.truncated = true;
                    occurrences += 1;
                }
            }
            scanned += 1;
            if (!budget.limitReason && budget.nodes >= CHAT_SEARCH_MAX_NODES) budget.limitReason = '已达到总节点扫描上限';
            if (!budget.limitReason && budget.scannedChars >= CHAT_SEARCH_MAX_CHARS) budget.limitReason = '已达到总字符扫描上限';
            if (scanned % CHAT_SEARCH_UI_UPDATE_INTERVAL === 0 || scanned === limit) {
                if (status) status.textContent = `已检查 ${scanned.toLocaleString()} / ${limit.toLocaleString()} 条；发现 ${groups.size.toLocaleString()} 种路径、${occurrences.toLocaleString()} 次命中；已扫描 ${budget.nodes.toLocaleString()} 个节点 / ${budget.scannedChars.toLocaleString()} 字符……`;
                refreshResults();
                await yieldToUiThread();
            }
        }
        if (runId === chatSearchRunId) {
            refreshResults();
            const notices = [];
            if (cappedMessages) notices.push(`聊天记录超过安全上限，只扫描最近 ${CHAT_SEARCH_MAX_MESSAGES.toLocaleString()} 条`);
            if (budget.limitReason) notices.push(budget.limitReason);
            if (truncatedMessages) notices.push(`${truncatedMessages.toLocaleString()} 条消息的部分字段达到单消息扫描上限或数组采样限制`);
            const noticeText = notices.length ? ` 注意：${notices.join('；')}。` : '';
            if (status) status.textContent = `搜索结束：检查 ${scanned.toLocaleString()} / ${limit.toLocaleString()} 条消息，发现 ${groups.size.toLocaleString()} 种路径、${occurrences.toLocaleString()} 次命中。已扫描 ${budget.nodes.toLocaleString()} 个节点、${budget.scannedChars.toLocaleString()} 字符。${noticeText}`;
            if (groups.size === 0 && resultsContainer) resultsContainer.innerHTML = '<div class="umb-empty">没有找到匹配内容。可以尝试提示词中的独特词语、字段英文名，或勾选同时搜索 mes 正文。</div>';
            setStatus(`chat[] 检索完成：扫描 ${scanned} 条消息，发现 ${groups.size} 种路径。${budget.limitReason ? '已达到安全上限。' : ''}`, 'success');
        } else if (status) {
            status.textContent = `搜索已停止：检查 ${scanned.toLocaleString()} / ${limit.toLocaleString()} 条消息，发现 ${groups.size.toLocaleString()} 种路径。`;
            refreshResults();
        }
    } catch (error) {
        if (runId === chatSearchRunId && status) status.textContent = `搜索异常：${error.message || error}`;
        setStatus(`聊天内容检索失败：${error.message || error}`, 'error');
    } finally {
        if (runId === chatSearchRunId) updateChatSearchControls(false);
    }
}

function stopChatSearch() {
    if (!chatSearchActive) return;
    chatSearchRunId += 1;
    updateChatSearchControls(false);
    const status = uiRoot?.querySelector('#umb-chat-search-status');
    if (status) status.textContent = '已请求停止搜索；当前分批任务会在下一次让出界面后结束。';
}

function refreshContextExplorer() {
    contextRootEntries = getContextRootSnapshot();
    contextSelectedRoot = '';
    contextPathEntries = [];
    contextPathPage = 0;
    contextCurrentPath = '';
    contextPathHistory = [];
    contextPathHistoryIndex = -1;
    contextPathPageByPath.clear();
    const panel = uiRoot?.querySelector('#umb-context-path-panel');
    if (panel) panel.hidden = true;
    renderContextRoots();
    setStatus(`已读取 ${contextSourceMode === 'global' ? 'SillyTavern 全局 API 对象' : 'SillyTavern Context'}：发现 ${contextRootEntries.length} 个公开字段。`, 'success');
}

function renderPromptInjections(refreshSnapshot = true) {
    const container = uiRoot?.querySelector('#umb-prompt-list');
    if (!container) return;
    if (!getPromptRegistry()) {
        const count = uiRoot.querySelector('#umb-prompt-count');
        if (count) count.textContent = '当前酒馆版本没有通过 getContext() 公开 extensionPrompts。';
        container.innerHTML = '<div class="umb-empty">无法读取提示词注入注册表。请更新 SillyTavern，或使用来源扩展公开的 Bridge 接口。</div>';
        return;
    }
    if (refreshSnapshot || !promptRegistryEntries.length) promptRegistryEntries = getPromptRegistrySnapshot();
    const search = (uiRoot.querySelector('#umb-prompt-search')?.value || '').trim().toLocaleLowerCase();
    const terms = search.split(/\s+/u).filter(Boolean);
    const searchMode = uiRoot.querySelector('#umb-prompt-search-mode')?.value || 'both';
    const filtered = promptRegistryEntries.filter(item => terms.every(term => {
        const keyMatch = item.key.toLocaleLowerCase().includes(term);
        const textMatch = item.searchText.includes(term);
        return searchMode === 'key' ? keyMatch : searchMode === 'content' ? textMatch : keyMatch || textMatch;
    }));
    const visible = filtered.slice(0, (promptListPage + 1) * PROMPT_LIST_PAGE_SIZE);
    const count = uiRoot.querySelector('#umb-prompt-count');
    if (count) count.textContent = `发现 ${promptRegistryEntries.length} 条注入；搜索匹配 ${filtered.length} 条，当前显示 ${visible.length} 条。正文搜索会显示命中片段；显示字符数与可快速计算的 Token 近似值；过长文本会跳过同步估算。`;
    if (!filtered.length) {
        container.innerHTML = '<div class="umb-empty">没有找到提示词注入。请确认扩展已初始化，或清除搜索词。</div>';
        return;
    }
    const rows = visible.map(item => {
        const position = item.position === 1 ? 'IN_CHAT' : item.position === 0 ? 'IN_PROMPT' : `位置 ${String(item.position)}`;
        const flags = [item.hasFilter ? '条件注入（宏不继承 filter）' : '无 filter', item.empty ? '空内容' : '有内容'].join(' · ');
        const existingMapping = settings.mappings.find(mapping => mapping.sourceType === 'prompt_registry' && mapping.sourceKey === item.key);
        const needsAcknowledgement = Boolean(existingMapping && item.hasFilter && existingMapping.promptFilterAcknowledged !== true);
        return {
            ...item,
            position,
            flags,
            actionLabel: needsAcknowledgement ? '确认读取原文' : existingMapping ? '已创建' : '创建宏',
            actionDisabled: Boolean(existingMapping && !needsAcknowledgement),
            hitSnippet: searchMode !== 'key' ? promptMatchSnippet(item.text, search) : '',
        };
    });
    container.innerHTML = renderPromptItemsMarkup(Object.assign(rows, { remaining: Math.max(0, filtered.length - visible.length) }));
}

async function configureMappingAndPreview(mapping) {
    if (isLiveSourceType(mapping.sourceType)) {
        if (mapping.sourceType === 'prompt_registry') renderPromptInjections();
        const card = [...uiRoot.querySelectorAll('.umb-mapping')].find(node => node.dataset.id === mapping.id);
        if (card) previewMapping(mapping, card);
        return;
    }
    uiRoot.querySelector('#umb-global-path').value = mapping.bridgePath;
    scanInterface();
    const methodSelect = uiRoot.querySelector('#umb-method');
    if (![...methodSelect.options].some(option => option.value === mapping.method)) {
        throw new Error(`当前接口没有发现方法 ${mapping.method}()。`);
    }
    methodSelect.value = mapping.method;
    uiRoot.querySelector('#umb-test-args').value = mapping.argsText;
    await testSelectedMethod();
}

function addMapping() {
    if (!lastTestMethod) return setStatus('请先测试一个方法，读取返回数据结构。', 'warning');
    try {
        const selectedPath = normalizeGlobalPath(uiRoot.querySelector('#umb-global-path').value.trim()).join('.');
        if (selectedPath !== lastTestBridgePath) return setStatus('当前接口路径与最近一次测试来源不同。请先检测并测试当前接口，再创建宏。', 'warning');
    } catch (error) {
        return setStatus(`当前接口路径无效：${error.message || error}`, 'warning');
    }
    const selectedMethod = uiRoot.querySelector('#umb-method').value;
    const selectedArgs = uiRoot.querySelector('#umb-test-args').value.trim() || '[]';
    if (selectedMethod !== lastTestMethod || selectedArgs !== lastTestArgsText) {
        return setStatus('当前方法或参数与最近一次测试不一致。请重新测试，再创建宏。', 'warning');
    }
    if (lastTestResult === null || lastTestResult === undefined) {
        return setStatus('最近一次测试返回 null / undefined，没有可映射的数据。请改用返回实际数据的方法，或检查该方法是否需要参数。', 'warning');
    }
    const manualPath = uiRoot.querySelector('#umb-path-manual').value.trim();
    const path = manualPath || uiRoot.querySelector('#umb-path-select').value;
    const name = uiRoot.querySelector('#umb-new-macro-name').value.trim();
    if (!path) return setStatus('请先选择或输入一个数据路径。', 'warning');
    if (!name || !validateMacroName(name)) return setStatus('宏名称格式无效。必须以英文字母开头，后续可使用字母、数字、下划线或短横线。', 'warning');
    if (settings.mappings.some(item => item.name.toLowerCase() === name.toLowerCase())) return setStatus(`已经存在名为 ${name} 的宏映射。`, 'warning');

    const statusDetected = lastTestResult && typeof lastTestResult === 'object' && !Array.isArray(lastTestResult)
        && safeDescriptorValue(lastTestResult, 'status') !== undefined;
    const detectedReady = statusDetected && String(safeDescriptorValue(lastTestResult, 'status')) === 'ready';
    settings.mappings.push(normalizeMapping({
        id: makeId(), name, bridgePath: lastTestBridgePath || activeBridgePath || settings.globalPath, method: lastTestMethod, path, argsText: lastTestArgsText,
        format: 'auto', fallback: '', statusPath: detectedReady ? 'status' : '', statusOperator: 'equals', readyValue: 'ready',
        enabled: true,
    }));
    saveSettings();
    const registrationErrors = refreshMacros();
    setRegistrationOutcome(`已创建宏 {{${name}}}。`, registrationErrors);
}

function addCleanRule(mapping) {
    mapping.cleanRules.push({ id: makeId(), target: 'value', pattern: '', replacement: '', flags: 'g', enabled: true });
    saveSettings();
    renderMappings();
}

function previewMapping(mapping, card) {
    const preview = card.querySelector('[data-role="mapping-preview"]');
    const meta = card.querySelector('[data-role="mapping-preview-meta"]');
    if (!preview) return;
    const mismatch = describeTestMismatch(mapping);
    if (mismatch.kind !== 'ok') {
        preview.textContent = mismatch.message;
        preview.dataset.state = 'mismatch';
        if (meta) meta.textContent = '';
        setStatus(`无法预览宏 {{${mapping.name || 'macro_name'}}}：${mismatch.message}`, 'warning');
        return;
    }
    try {
        const source = mapping.sourceType === 'prompt_registry' ? getPromptRegistryEntry(mapping.sourceKey) : mapping.sourceType === 'st_context' ? getCurrentContext() : mapping.sourceType === 'st_global' ? getSillyTavernApi() : lastTestResult;
        if (mapping.sourceType === 'prompt_registry' && promptFilterNeedsAcknowledgement(mapping, source)) {
            preview.textContent = '该注入现在带有 filter。请重新从注入列表确认是否接受读取原始 value。';
            preview.dataset.state = 'mismatch';
            if (meta) meta.textContent = '';
            return;
        }
        const output = getMappingOutput(source, mapping);
        preview.textContent = output || '（输出为空；检查数据路径、状态条件和过滤规则。）';
        preview.dataset.state = 'ok';
        if (meta) meta.textContent = `${output.length.toLocaleString()} 字符 · ${tokenEstimateLabel(output)}`;
        setStatus(mapping.sourceType === 'prompt_registry'
            ? `已刷新酒馆注入 {{${mapping.name || 'macro_name'}}} 的预览。`
            : mapping.sourceType === 'st_context'
                ? `已刷新酒馆上下文宏 {{${mapping.name || 'macro_name'}}} 的预览。`
                : mapping.sourceType === 'st_global'
                    ? `已刷新 SillyTavern API 宏 {{${mapping.name || 'macro_name'}}} 的预览。`
                    : `已用最近一次测试数据刷新 {{${mapping.name || 'macro_name'}}} 的预览。`, 'success');
    } catch (error) {
        preview.textContent = `预览错误：${error.message || error}`;
        preview.dataset.state = 'error';
        if (meta) meta.textContent = '';
        setStatus(`预览出错：${error.message || error}`, 'error');
    }
}


function viewerValueType(value) {
    if (value === null) return 'null';
    if (Array.isArray(value)) return 'array';
    if (value instanceof Date) return 'date';
    if (value instanceof Map) return 'map';
    if (value instanceof Set) return 'set';
    if (value instanceof Error) return 'error';
    return typeof value;
}

function viewerChildCount(value) {
    if (Array.isArray(value)) return Number(safeDescriptorValue(value, 'length')) || 0;
    if (value instanceof Map || value instanceof Set) return value.size;
    if (value && typeof value === 'object') return null;
    return 0;
}

function renderLazyViewerNode(value, label, depth = 0, ancestors = []) {
    if (viewerRenderedCount >= getPerformanceLimit('maxViewerNodes')) return '';
    viewerRenderedCount += 1;
    const labelHtml = escapeHtml(label);
    const type = viewerValueType(value);
    if (value === null || (typeof value !== 'object' && typeof value !== 'function') || typeof value === 'function' || value instanceof Date || value instanceof Error) {
        let text = value === null ? 'null' : value instanceof Date ? `Date(${Number.isFinite(value.getTime()) ? value.toISOString() : 'Invalid'})`
            : value instanceof Error ? `${value.name}: ${value.message}` : typeof value === 'string' ? value
                : typeof value === 'function' ? `[Function${value.name ? `: ${value.name}` : ''}]`
                    : typeof value === 'symbol' ? String(value) : String(value);
        if (typeof value === 'string' && text.length > 260) text = `${text.slice(0, 260)}…（剩余 ${text.length - 260} 字符请使用完整文本 / 导出）`;
        return renderViewerLeafMarkup(label, type, text);
    }
    if (ancestors.includes(value)) return renderViewerLeafMarkup(label, 'circular', '[循环引用]');
    if (depth > 40) return renderViewerLimitMarkup(label, '达到深度保护限制。');
    if (viewerNodeStore.size >= getPerformanceLimit('maxViewerNodes')) return renderViewerLimitMarkup('', `已达到树形视图对象节点保护上限（${getPerformanceLimit('maxViewerNodes').toLocaleString()}）。`);
    const id = String(++viewerNodeSerial);
    const count = viewerChildCount(value);
    viewerNodeStore.set(id, { value, label, depth, ancestors: [...ancestors, value], offset: 0, keys: null, iterator: null, count, loaded: false });
    const kindLabel = type === 'array' ? `Array(${count})` : type === 'map' ? `Map(${count})` : type === 'set' ? `Set(${count})` : 'Object · 按页枚举字段';
    return renderViewerNodeMarkup(id, label, kindLabel);
}

function viewerChildPage(node, pageSize = VIEWER_CHILD_PAGE_SIZE) {
    const value = node.value;
    const entries = [];
    if (Array.isArray(value)) {
        const end = Math.min(node.count, node.offset + pageSize);
        for (let index = node.offset; index < end; index += 1) {
            const descriptor = safeOwnDescriptor(value, String(index));
            const child = !descriptor ? '[empty]' : Object.prototype.hasOwnProperty.call(descriptor, 'value') ? descriptor.value : '[Getter]';
            entries.push({ label: `[${index}]`, value: child });
        }
        node.offset = end;
    } else if (value instanceof Map) {
        node.iterator ||= Map.prototype.entries.call(value);
        for (let index = 0; index < pageSize; index += 1) {
            const next = node.iterator.next();
            if (next.done) break;
            entries.push({ label: `[${node.offset}] ${String(next.value[0]).slice(0, 60)}`, value: next.value[1] });
            node.offset += 1;
        }
    } else if (value instanceof Set) {
        node.iterator ||= Set.prototype.values.call(value);
        for (let index = 0; index < pageSize; index += 1) {
            const next = node.iterator.next();
            if (next.done) break;
            entries.push({ label: `[${node.offset}]`, value: next.value });
            node.offset += 1;
        }
    } else {
        try {
            if (!node.keyIterator) {
                node.keyIterator = (function* ownEnumerableKeys(target) {
                    for (const key in target) {
                        if (Object.prototype.hasOwnProperty.call(target, key) && !FORBIDDEN_KEYS.has(key) && key !== 'toJSON') yield key;
                    }
                })(value);
            }
            while (entries.length < pageSize && !node.done) {
                let key;
                if (node.hasPendingKey) {
                    key = node.pendingKey;
                    node.pendingKey = undefined;
                    node.hasPendingKey = false;
                } else {
                    const next = node.keyIterator.next();
                    if (next.done) { node.done = true; break; }
                    key = next.value;
                }
                const descriptor = safeOwnDescriptor(value, key);
                const child = descriptor && Object.prototype.hasOwnProperty.call(descriptor, 'value') ? descriptor.value : '[Getter]';
                entries.push({ label: key, value: child });
                node.offset += 1;
            }
            // One-key lookahead tells the UI whether another page exists without
            // materializing the full key list or growing the DOM unboundedly.
            if (!node.done && entries.length === pageSize) {
                const next = node.keyIterator.next();
                if (next.done) node.done = true;
                else { node.pendingKey = next.value; node.hasPendingKey = true; }
            }
        } catch (error) {
            node.done = true;
            node.enumerationError = true;
            entries.push({ label: '[枚举失败]', value: String(error?.message || error || '对象字段无法继续读取') });
        }
        if (node.done) node.count = node.offset;
    }
    return entries;
}

function appendViewerNodePage(nodeId, container) {
    const node = viewerNodeStore.get(String(nodeId));
    if (!node || !container) return;
    const entries = viewerChildPage(node);
    const rendered = [];
    let hitLimit = false;
    for (const item of entries) {
        if (viewerRenderedCount >= getPerformanceLimit('maxViewerNodes')) { hitLimit = true; break; }
        const html = renderLazyViewerNode(item.value, item.label, node.depth + 1, node.ancestors);
        if (html) rendered.push(html);
    }
    if (hitLimit) rendered.push(renderViewerNodeLimitMarkup(getPerformanceLimit('maxViewerNodes')));
    if (rendered.length) container.insertAdjacentHTML('beforeend', rendered.join(''));
    const hasMore = !hitLimit && (node.count === null ? !node.done : node.offset < node.count);
    const oldMore = container.querySelector('[data-viewer-more]');
    oldMore?.remove();
    if (hasMore) {
        const more = document.createElement('button');
        more.type = 'button';
        more.className = 'menu_button umb-viewer-more';
        more.dataset.viewerMore = nodeId;
        more.textContent = node.count === null
            ? `继续加载下一批字段（已显示 ${node.offset} 项）`
            : `继续加载 ${Math.min(VIEWER_CHILD_PAGE_SIZE, node.count - node.offset)} 项（剩余 ${node.count - node.offset} 项）`;
        container.appendChild(more);
    }
    node.loaded = true;
    if (!entries.length && !hasMore) container.innerHTML = renderViewerEmptyMarkup();
}

function loadViewerTree() {
    const tree = document.querySelector('#umb-data-tree');
    if (!tree) return;
    viewerNodeStore.clear();
    viewerNodeSerial = 0;
    viewerRenderedCount = 0;
    tree.innerHTML = renderLazyViewerNode(viewerValue, '返回值');
}

async function serializeForExport(value, onProgress = null, asChunks = false) {
    const state = { active: new WeakMap(), nextId: 1, nodes: 0, maxNodes: getPerformanceLimit('maxSerializeNodes') };
    const chunks = [];
    const indent = depth => '  '.repeat(depth);
    const push = text => chunks.push(String(text));
    const quoted = value => JSON.stringify(String(value));
    const yieldToUi = () => new Promise(resolve => setTimeout(resolve, 0));

    async function write(current, depth = 0) {
        state.nodes += 1;
        if (state.nodes > state.maxNodes) { push(quoted(`[节点上限：${state.maxNodes}]`)); return; }
        if (state.nodes % EXPORT_YIELD_EVERY === 0) {
            try { onProgress?.(state.nodes); } catch { /* progress UI is optional */ }
            await yieldToUi();
        }
        if (current === null) { push('null'); return; }
        if (typeof current === 'string' || typeof current === 'boolean' || (typeof current === 'number' && Number.isFinite(current))) {
            push(JSON.stringify(current)); return;
        }
        if (typeof current === 'number') { push('null'); return; }
        if (current === undefined) { push(quoted('[undefined]')); return; }
        if (typeof current === 'bigint') { push(quoted(`${current}n`)); return; }
        if (typeof current === 'symbol') { push(quoted(String(current))); return; }
        if (typeof current === 'function') { push(quoted(`[Function${current.name ? `: ${current.name}` : ''}]`)); return; }
        if (depth > 40) { push(quoted('[深度限制]')); return; }
        if (state.active.has(current)) { push(quoted(`[Circular → ${state.active.get(current)}]`)); return; }

        const id = `#${state.nextId++}`;
        state.active.set(current, id);
        try {
            if (current instanceof Date) {
                const time = Date.prototype.getTime.call(current);
                push(quoted(Number.isFinite(time) ? `Date(${new Date(time).toISOString()})` : 'Date(Invalid)'));
                return;
            }
            if (current instanceof Map) {
                push('{\n'); push(`${indent(depth + 1)}"[Map entries]": [`);
                const iterator = Map.prototype.entries.call(current);
                let index = 0;
                while (state.nodes < state.maxNodes) {
                    const next = iterator.next();
                    if (next.done) break;
                    push(index ? ',\n' : '\n'); push(indent(depth + 2)); push('[');
                    await writeSafely(next.value[0], depth + 3); push(', '); await writeSafely(next.value[1], depth + 3); push(']');
                    index += 1;
                }
                if (index < current.size) { push(index ? ',\n' : '\n'); push(indent(depth + 2)); push(quoted(`[其余 ${current.size - index} 项达到保护上限]`)); }
                if (index || index < current.size) { push('\n'); push(indent(depth + 1)); }
                push(']\n'); push(indent(depth)); push('}');
                return;
            }
            if (current instanceof Set) {
                push('{\n'); push(`${indent(depth + 1)}"[Set values]": [`);
                const iterator = Set.prototype.values.call(current);
                let index = 0;
                while (state.nodes < state.maxNodes) {
                    const next = iterator.next();
                    if (next.done) break;
                    push(index ? ',\n' : '\n'); push(indent(depth + 2)); await writeSafely(next.value, depth + 2);
                    index += 1;
                }
                if (index < current.size) { push(index ? ',\n' : '\n'); push(indent(depth + 2)); push(quoted(`[其余 ${current.size - index} 项达到保护上限]`)); }
                if (index || index < current.size) { push('\n'); push(indent(depth + 1)); }
                push(']\n'); push(indent(depth)); push('}');
                return;
            }
            if (Array.isArray(current)) {
                push('[');
                const length = Number(safeDescriptorValue(current, 'length')) || 0;
                let processed = 0;
                for (; processed < length && state.nodes < state.maxNodes; processed += 1) {
                    if (processed) push(',');
                    push('\n'); push(indent(depth + 1));
                    const descriptor = safeOwnDescriptor(current, String(processed));
                    if (!descriptor) push(quoted('[empty]'));
                    else if (!Object.prototype.hasOwnProperty.call(descriptor, 'value')) push(quoted('[Getter]'));
                    else await writeSafely(descriptor.value, depth + 1);
                }
                if (processed < length) {
                    push(processed ? ',\n' : '\n'); push(indent(depth + 1)); push(quoted(`[其余 ${length - processed} 个数组元素达到节点上限 ${state.maxNodes}]`));
                }
                if (processed || processed < length) { push('\n'); push(indent(depth)); }
                push(']');
                return;
            }
            if (current instanceof Error) {
                push('{\n');
                const fields = [
                    ['name', safeDescriptorValue(current, 'name') || 'Error'],
                    ['message', safeDescriptorValue(current, 'message') || ''],
                    ['stack', safeDescriptorValue(current, 'stack') || ''],
                ];
                for (let index = 0; index < fields.length; index += 1) {
                    if (index) push(',\n');
                    push(`${indent(depth + 1)}${quoted(fields[index][0])}: `);
                    await writeSafely(fields[index][1], depth + 1);
                }
                push('\n'); push(indent(depth)); push('}');
                return;
            }
            push('{');
            let written = 0, hasAnyKey = false, hitNodeLimit = false;
            try {
                for (const key in current) {
                    if (!Object.prototype.hasOwnProperty.call(current, key) || FORBIDDEN_KEYS.has(key) || key === 'toJSON') continue;
                    hasAnyKey = true;
                    if (state.nodes >= state.maxNodes) {
                        if (written) push(',');
                        push('\n'); push(indent(depth + 1)); push(`${quoted('…')}: ${quoted('[节点上限]')}`);
                        hitNodeLimit = true;
                        break;
                    }
                    const descriptor = safeOwnDescriptor(current, key);
                    if (!descriptor) continue;
                    if (written) push(',');
                    push('\n'); push(indent(depth + 1)); push(`${quoted(key)}: `);
                    if (Object.prototype.hasOwnProperty.call(descriptor, 'value')) await writeSafely(descriptor.value, depth + 1);
                    else push(quoted('[Getter]'));
                    written += 1;
                }
            } catch {
                if (written) {
                    push(','); push('\n'); push(indent(depth + 1)); push(`${quoted('[枚举失败]')}: ${quoted('对象字段无法继续读取')}`);
                    hasAnyKey = true;
                } else {
                    push(`${quoted('[无法枚举的对象]')}: ${quoted('对象字段无法继续读取')}`);
                    hasAnyKey = true;
                }
            }
            if (written || hasAnyKey || hitNodeLimit) { push('\n'); push(indent(depth)); }
            push('}');
        } finally {
            state.active.delete(current);
        }
    }

    // Each child is serialized atomically: hostile Proxy traps or exotic host
    // objects can throw after a partial write, so roll back that child's chunks
    // and preserve the surrounding JSON document with an explicit marker.
    async function writeSafely(current, depth = 0) {
        const checkpoint = chunks.length;
        try { await write(current, depth); }
        catch (error) {
            chunks.length = checkpoint;
            push(quoted(`[无法序列化：${String(error?.message || error || '未知错误').slice(0, 160)}]`));
        }
    }

    if (typeof value === 'string') return asChunks ? [value] : value;
    await writeSafely(value);
    return asChunks ? chunks : chunks.join('');
}

async function ensureViewerRawText() {
    if (viewerRawText !== null) return viewerRawText;
    const modal = document.querySelector('#umb-data-modal');
    const meta = modal?.querySelector('#umb-data-meta');
    if (meta) meta.textContent = '正在分批整理数据……';
    try {
        viewerRawText = await serializeForExport(viewerValue, nodes => {
            if (meta) meta.textContent = `正在整理大型数据对象：已处理 ${nodes.toLocaleString()} 个节点……`;
        });
    } catch (error) {
        viewerRawText = `[数据导出失败：${error?.message || error}]`;
        throw error;
    }
    if (meta) {
        const tokenLabel = tokenEstimateLabel(viewerRawText);
        meta.textContent = `${viewerRawText.length.toLocaleString()} 字符 · ${tokenLabel} · 已完成安全序列化`;
    }
    return viewerRawText;
}

function openDataViewer(value, title = '数据查看器') {
    const modal = document.getElementById('umb-data-modal');
    if (!modal) return setStatus('数据查看器尚未初始化。', 'error');
    viewerPreviousBodyOverflow = document.body.style.overflow;
    viewerValue = value;
    viewerRawText = null;
    viewerNodeStore.clear();
    viewerNodeSerial = 0;
    viewerRenderedCount = 0;
    const described = describePathValue(value);
    const meta = modal.querySelector('#umb-data-meta');
    meta.textContent = typeof value === 'string'
        ? `${value.length.toLocaleString()} 字符 · ${tokenEstimateLabel(value)}`
        : `${described.type} · ${described.preview} · 完整内容按需加载`;
    modal.querySelector('#umb-data-title').textContent = title;
    const tree = modal.querySelector('#umb-data-tree');
    tree.innerHTML = renderViewerStartMarkup(getPerformanceLimit('maxViewerNodes'));
    const raw = modal.querySelector('#umb-data-raw');
    raw.textContent = '点击「完整文本 / JSON」后，将分批生成完整内容。大型数据对象可能需要一些时间。';
    raw.hidden = true;
    tree.hidden = false;
    if (modal.parentElement !== document.body) document.body.appendChild(modal);
    modal.hidden = false;
    document.body.style.overflow = 'hidden';
}

function closeDataViewer() {
    const modal = document.getElementById('umb-data-modal');
    if (!modal) return;
    modal.hidden = true;
    document.body.style.overflow = viewerPreviousBodyOverflow;
    viewerValue = null;
    viewerRawText = null;
    viewerNodeStore.clear();
}

function updatePreviewMeta(value) {
    const meta = uiRoot?.querySelector('#umb-preview-meta');
    if (!meta) return;
    if (typeof value === 'string') {
        meta.textContent = `${value.length.toLocaleString()} 字符 · ${tokenEstimateLabel(value)}（估算）`;
        return;
    }
    const described = describePathValue(value);
    meta.textContent = `${described.type} · ${described.preview} · 完整数据请用「完整查看 / 导出文件」按需读取`;
}

function exportSettings() {
    try {
        const payload = {
            format: 'universal-macro-bridge-settings',
            version: '1.1.0',
            exportedAt: new Date().toISOString(),
            settings: {
                globalPath: settings.globalPath,
                mappings: settings.mappings.map(mapping => ({ ...mapping })),
                performanceLimits: { ...settings.performanceLimits },
                asyncCache: { ...settings.asyncCache },
            },
        };
        const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        const stamp = new Date().toISOString().replace(/[:.]/g, '-');
        anchor.href = url;
        anchor.download = `universal-macro-bridge-settings-${stamp}.json`;
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        setStatus(`已导出 ${settings.mappings.length} 条宏配置。`, 'success');
    } catch (error) {
        setStatus(`配置导出失败：${error.message || error}`, 'error');
    }
}

async function importSettingsFile(file) {
    if (!file) return;
    try {
        const payload = JSON.parse(await file.text());
        if (!payload || payload.format !== 'universal-macro-bridge-settings' || !payload.settings || !Array.isArray(payload.settings.mappings)) {
            throw new Error('文件格式不正确，未找到 Universal Macro Bridge 配置。请使用本插件导出的 JSON 文件。');
        }
        const incomingGlobalPath = String(payload.settings.globalPath || settings.globalPath || DEFAULT_SETTINGS.globalPath).trim();
        normalizeGlobalPath(incomingGlobalPath);
        const incoming = payload.settings.mappings.map(item => normalizeMapping(item, incomingGlobalPath));
        const seenNames = new Set();
        const seenIds = new Set();
        for (const mapping of incoming) {
            const lowerName = mapping.name.trim().toLowerCase();
            if (!validateMacroName(mapping.name.trim())) throw new Error(`备份中存在无效宏名称：${mapping.name || '（空名称）'}`);
            if (seenNames.has(lowerName)) throw new Error(`备份中存在重复宏名称：${mapping.name}`);
            seenNames.add(lowerName);
            if (!mapping.id || seenIds.has(mapping.id)) mapping.id = makeId();
            seenIds.add(mapping.id);
        }

        const mode = uiRoot.querySelector('#umb-import-mode')?.value || 'replace';
        if (mode === 'replace') {
            const approved = window.confirm(`将用备份中的 ${incoming.length} 条宏配置替换当前 ${settings.mappings.length} 条宏配置。\n建议先导出当前配置。\n\n继续导入吗？`);
            if (!approved) return;
            settings.globalPath = incomingGlobalPath;
            settings.mappings = incoming;
            settings.performanceLimits = normalizePerformanceLimits(payload.settings.performanceLimits);
            settings.asyncCache = normalizeAsyncCacheSettings(payload.settings.asyncCache);
        } else {
            const existingNames = new Set(settings.mappings.map(mapping => mapping.name.trim().toLowerCase()));
            const existingIds = new Set(settings.mappings.map(mapping => mapping.id));
            let added = 0;
            let skipped = 0;
            for (const mapping of incoming) {
                const lowerName = mapping.name.trim().toLowerCase();
                if (existingNames.has(lowerName)) { skipped += 1; continue; }
                if (existingIds.has(mapping.id)) mapping.id = makeId();
                settings.mappings.push(mapping);
                existingNames.add(lowerName);
                existingIds.add(mapping.id);
                added += 1;
            }
            saveSettings();
            const registrationErrors = refreshMacros();
            setRegistrationOutcome(`合并导入完成：新增 ${added} 条，因宏名称重复跳过 ${skipped} 条。`, registrationErrors);
            return;
        }
        saveSettings();
        uiRoot.querySelector('#umb-global-path').value = settings.globalPath;
        syncPerformanceLimitControls();
        syncAsyncCacheControls();
        activeBridgePath = settings.globalPath;
        const registrationErrors = refreshMacros();
        setRegistrationOutcome(`完整恢复完成：已导入 ${settings.mappings.length} 条宏配置。`, registrationErrors);
    } catch (error) {
        setStatus(`配置导入失败：${error.message || error}`, 'error');
    } finally {
        const input = uiRoot?.querySelector('#umb-import-file');
        if (input) input.value = '';
    }
}

function bindUiEvents() {
    uiRoot.querySelector('#umb-global-path').addEventListener('input', event => {
        let normalized = '';
        try { normalized = normalizeGlobalPath(event.target.value.trim()).join('.'); } catch { /* validate on scan */ }
        if (lastTestBridgePath && normalized !== lastTestBridgePath) {
            clearLastTestState('接口路径已修改；旧测试结果已清除，请重新检测并测试。');
        }
    });
    uiRoot.querySelector('#umb-method').addEventListener('change', event => {
        if (lastTestMethod && event.target.value !== lastTestMethod) {
            clearLastTestState('测试方法已更改；请重新测试当前方法后再创建宏。');
        }
    });
    uiRoot.querySelector('#umb-test-args').addEventListener('input', event => {
        const currentArgs = event.target.value.trim() || '[]';
        if (lastTestMethod && currentArgs !== lastTestArgsText) {
            clearLastTestState('测试参数已更改；请重新测试当前参数后再创建宏。');
        }
    });
    uiRoot.querySelector('#umb-scan').addEventListener('click', scanInterface);
    uiRoot.querySelector('#umb-global-scan').addEventListener('click', scanGlobals);
    uiRoot.querySelector('#umb-test').addEventListener('click', testSelectedMethod);
    uiRoot.querySelector('#umb-view-test-data').addEventListener('click', () => {
        if (!lastTestMethod) return setStatus('还没有可查看的测试结果。', 'warning');
        openDataViewer(lastTestResult, '最近一次方法测试结果');
    });
    uiRoot.querySelector('#umb-search').addEventListener('input', applyExplorerSearch);
    uiRoot.querySelector('#umb-global-search')?.addEventListener('input', () => { globalScanPage = 0; renderGlobalResults(); });
    uiRoot.querySelector('#umb-global-kind')?.addEventListener('change', () => { globalScanPage = 0; renderGlobalResults(); });
    uiRoot.querySelector('#umb-refresh-prompts').addEventListener('click', () => { promptListPage = 0; renderPromptInjections(); renderMappings(); });
    uiRoot.querySelector('#umb-prompt-search').addEventListener('input', () => { promptListPage = 0; renderPromptInjections(false); });
    uiRoot.querySelector('#umb-refresh-context')?.addEventListener('click', refreshContextExplorer);
    uiRoot.querySelector('#umb-context-source')?.addEventListener('change', event => { contextSourceMode = event.target.value === 'global' ? 'global' : 'context'; refreshContextExplorer(); });
    uiRoot.querySelector('#umb-context-category')?.addEventListener('change', renderContextRoots);
    uiRoot.querySelector('#umb-context-search')?.addEventListener('input', renderContextRoots);
    uiRoot.querySelector('#umb-context-path-search')?.addEventListener('input', renderContextPaths);
    uiRoot.querySelector('#umb-context-roots')?.addEventListener('click', event => {
        const button = event.target.closest('[data-action]');
        const row = button?.closest('[data-context-key]');
        if (!button || !row) return;
        const key = row.dataset.contextKey;
        if (button.dataset.action === 'browse-context-root') browseContextRoot(key);
        if (button.dataset.action === 'add-context-macro') addContextMapping(key);
    });
    uiRoot.querySelector('#umb-context-path-panel')?.addEventListener('click', async event => {
        const button = event.target.closest('[data-action]');
        if (!button) return;
        const row = button.closest('[data-context-path]');
        const path = row?.dataset.contextPath;
        const action = button.dataset.action;
        if (action === 'context-nav-back') return moveContextHistory(-1);
        if (action === 'context-nav-forward') return moveContextHistory(1);
        if (action === 'context-nav-root') return goContextHistoryRoot();
        if (action.startsWith('context-page-')) return changeContextPage(action);
        if (!row || !path) return;
        if (action === 'enter-context-path') return navigateContextPath(path);
        if (action === 'add-context-path-macro') return addContextMapping(path);
        if (action === 'copy-context-path') {
            try { await navigator.clipboard.writeText(path); setStatus('已复制上下文数据路径。', 'success'); }
            catch { setStatus('复制失败，请手动选择路径。', 'warning'); }
        }
    });
    uiRoot.querySelector('#umb-chat-search-start')?.addEventListener('click', searchChatContent);
    uiRoot.querySelector('#umb-chat-search-stop')?.addEventListener('click', stopChatSearch);
    uiRoot.querySelector('#umb-chat-search-results')?.addEventListener('click', async event => {
        const button = event.target.closest('[data-action]');
        const row = button?.closest('[data-chat-path]');
        if (!button || !row) return;
        const path = row.dataset.chatPath;
        const wildcardPath = row.dataset.chatWildcardPath || path.replace(/^chat\[\d+\]/, 'chat[]');
        if (button.dataset.action === 'copy-chat-path') {
            try { await navigator.clipboard.writeText(wildcardPath); setStatus('已复制跨消息通配路径。', 'success'); }
            catch { setStatus('复制失败，请手动选择路径。', 'warning'); }
        }
        if (button.dataset.action === 'browse-chat-path') {
            uiRoot.querySelector('#umb-context-source').value = 'context';
            contextSourceMode = 'context';
            const segments = path.match(/[^.[\]]+|\[\d+\]/g) || [];
            const rootKey = segments[0] || 'chat';
            contextRootEntries = getContextRootSnapshot('context');
            renderContextRoots();
            const panel = uiRoot.querySelector('#umb-context-path-panel');
            if (panel) panel.hidden = false;
            contextPathHistory = [rootKey];
            contextPathHistoryIndex = 0;
            contextPathPageByPath.clear();
            let current = rootKey;
            for (const segment of segments.slice(1)) {
                const next = segment.startsWith('[') ? `${current}${segment}` : `${current}.${segment}`;
                const value = resolveContextExplorerPath(next);
                if (value === undefined) break;
                contextPathHistory.push(next);
                contextPathHistoryIndex = contextPathHistory.length - 1;
                current = next;
            }
            loadContextPath(current, 0);
        }
        if (button.dataset.action === 'add-chat-path-macro') addContextMapping(wildcardPath, 'context');
    });
    uiRoot.querySelector('#umb-prompt-search-mode')?.addEventListener('change', () => { promptListPage = 0; renderPromptInjections(false); });
    uiRoot.querySelector('#umb-prompt-list').addEventListener('click', event => {
        const button = event.target.closest('[data-action]');
        const row = button?.closest('[data-prompt-key]');
        if (button?.dataset.action === 'show-more-prompts') { promptListPage += 1; renderPromptInjections(false); return; }
        if (!button || !row) return;
        const key = row.dataset.promptKey;
        const entry = getPromptRegistryEntry(key);
        const value = getPromptEntryValue(entry);
        if (button.dataset.action === 'view-prompt') openDataViewer(value ?? '', `提示词注入：${key}`);
        if (button.dataset.action === 'add-prompt-macro') addPromptMapping(key);
    });
    uiRoot.querySelector('#umb-token-input').addEventListener('input', event => {
        const text = event.target.value;
        uiRoot.querySelector('#umb-token-result').textContent = `${text.length.toLocaleString()} 字符 · ${tokenEstimateLabel(text)}（非精确 tokenizer）`;
    });
    uiRoot.querySelector('#umb-token-use-test').addEventListener('click', async event => {
        if (!lastTestMethod) return setStatus('还没有最近一次测试数据。', 'warning');
        const button = event.currentTarget;
        button.disabled = true;
        setStatus('正在分批整理最近一次测试结果……', 'info');
        try {
            const text = await serializeForExport(lastTestResult, nodes => setStatus(`正在整理测试结果：已处理 ${nodes.toLocaleString()} 个节点……`, 'info'));
            uiRoot.querySelector('#umb-token-input').value = text;
            uiRoot.querySelector('#umb-token-input').dispatchEvent(new Event('input', { bubbles: true }));
            setStatus('已将最近一次测试结果填入 Token 估算器。', 'success');
        } catch (error) { setStatus(`填入失败：${error.message || error}`, 'error'); }
        finally { button.disabled = false; }
    });
    uiRoot.querySelector('#umb-token-precise').addEventListener('click', async () => {
        const text = uiRoot.querySelector('#umb-token-input').value;
        if (!text) return setStatus('请先输入需要计算的文本。', 'warning');
        const button = uiRoot.querySelector('#umb-token-precise');
        button.disabled = true;
        try {
            const liveContext = getCurrentContext();
            if (typeof liveContext?.getTokenCountAsync !== 'function') throw new Error('当前酒馆没有公开 getTokenCountAsync；请使用上方近似估算。');
            const result = await liveContext.getTokenCountAsync(text, 0);
            if (!Number.isFinite(Number(result))) throw new Error('当前 tokenizer 没有返回有效数字。');
            uiRoot.querySelector('#umb-token-result').textContent = `${text.length.toLocaleString()} 字符 · ${Number(result).toLocaleString()} tokens（当前酒馆 tokenizer）`;
            setStatus('已使用当前酒馆 tokenizer 完成计算。', 'success');
        } catch (error) {
            setStatus(`Token 计算失败：${error.message || error}`, 'warning');
        } finally { button.disabled = false; }
    });
    uiRoot.querySelector('#umb-token-clear').addEventListener('click', () => {
        uiRoot.querySelector('#umb-token-input').value = '';
        uiRoot.querySelector('#umb-token-input').dispatchEvent(new Event('input', { bubbles: true }));
    });
    uiRoot.querySelector('#umb-path-select').addEventListener('change', event => {
        const path = event.target.value;
        uiRoot.querySelector('#umb-path-manual').value = path;
        if (path) uiRoot.querySelector('#umb-new-macro-name').value = suggestedMacroName(path);
    });
    uiRoot.querySelector('#umb-path-manual').addEventListener('input', event => {
        const path = event.target.value.trim();
        const pathSelect = uiRoot.querySelector('#umb-path-select');
        if (pathSelect && pathSelect.value !== path) {
            pathSelect.value = [...pathSelect.options].some(option => option.value === path) ? path : '';
        }
        if (path) uiRoot.querySelector('#umb-new-macro-name').value = suggestedMacroName(path);
    });
    uiRoot.querySelector('#umb-add-macro').addEventListener('click', addMapping);
    uiRoot.querySelector('#umb-global-path').addEventListener('change', event => {
        const pathText = event.target.value.trim();
        try {
            const normalizedPath = normalizeGlobalPath(pathText).join('.');
            resolveGlobalObject(normalizedPath);
            settings.globalPath = normalizedPath;
            activeBridgePath = normalizedPath;
            saveSettings();
            event.target.value = normalizedPath;
        } catch (error) {
            setStatus(error.message || String(error), 'warning');
        }
    });

    uiRoot.querySelector('#umb-global-results').addEventListener('click', event => {
        const moreButton = event.target.closest('[data-action="show-more-global"]');
        if (moreButton) { globalScanPage += 1; renderGlobalResults(); return; }
        const button = event.target.closest('[data-action="connect-global"]');
        if (!button) return;
        const path = button.dataset.path;
        uiRoot.querySelector('#umb-global-path').value = path;
        settings.globalPath = path;
        activeBridgePath = path;
        saveSettings();
        scanInterface();
    });

    uiRoot.querySelector('#umb-mappings').addEventListener('click', () => updateAsyncStatusLabels(), true);
    uiRoot.querySelector('#umb-mappings').addEventListener('click', async event => {
        // 来源接口 / 自定义分类的折叠按钮
        const categoryToggle = event.target.closest('[data-action="toggle-category"]');
        if (categoryToggle) {
            const group = categoryToggle.closest('.umb-category-group');
            const panel = group?.querySelector('.umb-category-items');
            if (!group || !panel) return;
            const currentlyExpanded =
                categoryToggle.getAttribute('aria-expanded') === 'true';
            const nextExpanded = !currentlyExpanded;
            categoryToggle.setAttribute(
                'aria-expanded',
                String(nextExpanded)
            );
            group.dataset.collapsed = String(!nextExpanded);
            settings.uiState.groups[group.dataset.groupKey] = !nextExpanded;
            saveSettings();
            panel.hidden = !nextExpanded;
            const stateLabel = categoryToggle.querySelector(
                '.umb-category-toggle-state'
            );
            if (stateLabel) {
                stateLabel.textContent = nextExpanded ? '收起－' : '展开＋';
            }
            return;
        }
        const button = event.target.closest('[data-action]');
        if (!button) return;
        const card = button.closest('.umb-mapping');
        const mapping = settings.mappings.find(item => item.id === card?.dataset.id);
        if (!mapping) return;
        if (button.dataset.action === 'remove') {
            settings.mappings = settings.mappings.filter(item => item.id !== mapping.id);
            clearMappingUiState(mapping.id);
            saveSettings();
            const registrationErrors = refreshMacros();
            renderPromptInjections();
            setRegistrationOutcome('已删除宏映射。', registrationErrors);
        } else if (button.dataset.action === 'add-rule') {
            addCleanRule(mapping);
        } else if (button.dataset.action === 'add-filter') {
    mapping.elementFilters.push({ id: makeId(), key: '', op: 'equals', valueType: 'string', value: '' });
    saveSettings();
    renderMappings();
        } else if (button.dataset.action === 'remove-filter') {
            const filterRow = button.closest('[data-filter-id]');
            mapping.elementFilters = mapping.elementFilters.filter(f => f.id !== filterRow?.dataset.filterId);
            saveSettings();
            renderMappings();
        } else if (button.dataset.action === 'remove-rule') {
            const ruleCard = button.closest('[data-rule-id]');
            mapping.cleanRules = mapping.cleanRules.filter(rule => rule.id !== ruleCard?.dataset.ruleId);
            saveSettings();
            renderMappings();
        } else if (button.dataset.action === 'configure-preview') {
            try { await configureMappingAndPreview(mapping); }
            catch (error) { setStatus(`配置测试失败：${error.message || error}`, 'error'); }
        } else if (button.dataset.action === 'view-mapping-output') {
            try {
                if (!isLiveSourceType(mapping.sourceType) && describeTestMismatch(mapping).kind !== 'ok') {
                    throw new Error(describeTestMismatch(mapping).message);
                }
                const source = mapping.sourceType === 'prompt_registry' ? getPromptRegistryEntry(mapping.sourceKey) : mapping.sourceType === 'st_context' ? getCurrentContext() : mapping.sourceType === 'st_global' ? getSillyTavernApi() : lastTestResult;
                if (mapping.sourceType === 'prompt_registry' && promptFilterNeedsAcknowledgement(mapping, source)) {
                    throw new Error('该注入带有 filter，尚未确认读取原始 value。请从注入列表重新确认。');
                }
                const output = getMappingOutput(source, mapping);
                openDataViewer(output, `宏输出：{{${mapping.name}}}`);
            } catch (error) { setStatus(`完整查看失败：${error.message || error}`, 'error'); }
        }
    });

    // 正则文本输入时即时更新配置和预览，不必等到失焦后才看到效果。
    uiRoot.querySelector('#umb-mappings').addEventListener('input', event => {
        const ruleCard = event.target.closest('[data-rule-id]');
        const ruleField = event.target.dataset.ruleField;
        if (!ruleCard || !['pattern', 'replacement', 'flags'].includes(ruleField)) return;

        const card = event.target.closest('.umb-mapping');
        const mapping = settings.mappings.find(item => item.id === card?.dataset.id);
        const rule = mapping?.cleanRules.find(item => item.id === ruleCard.dataset.ruleId);
        if (!mapping || !rule) return;

        rule[ruleField] = event.target.value;
        saveSettings();
        previewMapping(mapping, card);
    });

    uiRoot.querySelector('#umb-mappings').addEventListener('change', event => {
        const card = event.target.closest('.umb-mapping');
        const mapping = settings.mappings.find(item => item.id === card?.dataset.id);
        if (!mapping) return;

        const ruleCard = event.target.closest('[data-rule-id]');
        const ruleField = event.target.dataset.ruleField;
        const filterRow = event.target.closest('[data-filter-id]');
        const filterField = event.target.dataset.filterField;
        if (filterRow && filterField) {
            const filter = mapping.elementFilters.find(f => f.id === filterRow.dataset.filterId);
            if (!filter) return;
            filter[filterField] = event.target.value;
            saveSettings();
            previewMapping(mapping, card);
            return;
        }
        const mappingField = event.target.dataset.field;

        let affectsRegistration = false;

        if (ruleCard && ruleField) {
            const rule = mapping.cleanRules.find(item => item.id === ruleCard.dataset.ruleId);
            if (!rule) return;
            rule[ruleField] = event.target.type === 'checkbox' ? event.target.checked : event.target.value;
        } else if (!ruleCard && mappingField) {
            mapping[mappingField] = event.target.type === 'checkbox' ? event.target.checked : event.target.value;
            affectsRegistration = ['name', 'enabled', 'method', 'argsText', 'bridgePath', 'sourceKey', 'sourceType'].includes(mappingField);
            if (mappingField === 'name' && !validateMacroName(mapping.name.trim())) {
                setStatus(`宏名称「${mapping.name}」格式无效。`, 'warning');
            }
        } else {
            return;
        }

        saveSettings();

        if (affectsRegistration) {
            refreshMacros();
            const updatedCard = [...uiRoot.querySelectorAll('.umb-mapping')].find(node => node.dataset.id === mapping.id);
            if (updatedCard) previewMapping(mapping, updatedCard);
        } else if (mappingField === 'category') {
            renderMappings();
        } else {
            const origin = card.querySelector('.umb-map-origin');
            if (origin) origin.textContent = describeMappingOrigin(mapping);
            previewMapping(mapping, card);
        }
    });

    uiRoot.querySelector('#umb-refresh-macros').addEventListener('click', () => {
        const registrationErrors = refreshMacros();
        setRegistrationOutcome(`已重新注册 ${registeredMacroNames.size} 个宏。`, registrationErrors);
    });
    uiRoot.querySelector('#umb-save-performance-limits')?.addEventListener('click', () => {
        const values = {};
        for (const key of Object.keys(PERFORMANCE_LIMIT_RANGES)) {
            const input = uiRoot.querySelector(`[data-performance-limit="${key}"]`);
            values[key] = input?.value;
        }
        applyPerformanceLimits(values);
    });
    uiRoot.querySelector('#umb-reset-performance-limits')?.addEventListener('click', () => {
        applyPerformanceLimits(null, { reset: true });
    });
    uiRoot.querySelector('#umb-save-async-cache')?.addEventListener('click', () => {
        const values = {};
        for (const key of Object.keys(ASYNC_CACHE_RANGES)) {
            values[key] = uiRoot.querySelector(`[data-async-cache-setting="${key}"]`)?.value;
        }
        applyAsyncCacheSettings(values);
    });
    uiRoot.querySelector('#umb-reset-async-cache')?.addEventListener('click', () => {
        applyAsyncCacheSettings(null, { reset: true });
    });
    uiRoot.querySelector('#umb-export-settings')?.addEventListener('click', exportSettings);
    uiRoot.querySelector('#umb-import-settings')?.addEventListener('click', () => uiRoot.querySelector('#umb-import-file')?.click());
    uiRoot.querySelector('#umb-import-file')?.addEventListener('change', event => importSettingsFile(event.target.files?.[0]));
    // 教程弹窗已经移到 document.body，不再从 uiRoot 内部查找
    const helpModal = document.getElementById('umb-help-modal');
    const dataModal = document.getElementById('umb-data-modal');
    dataModal?.querySelectorAll('[data-data-close]').forEach(element => element.addEventListener('click', closeDataViewer));
    dataModal?.querySelectorAll('[data-view-mode]').forEach(element => element.addEventListener('click', async () => {
        const raw = element.dataset.viewMode === 'raw';
        dataModal.querySelector('#umb-data-tree').hidden = raw;
        dataModal.querySelector('#umb-data-raw').hidden = !raw;
        if (raw) {
            try { dataModal.querySelector('#umb-data-raw').textContent = await ensureViewerRawText(); }
            catch (error) { setStatus(`完整数据整理失败：${error.message || error}`, 'error'); }
        }
    }));
    dataModal?.querySelector('#umb-data-tree')?.addEventListener('click', event => {
        const loadButton = event.target.closest('[data-viewer-load-tree]');
        if (loadButton) { loadViewerTree(); return; }
        const moreButton = event.target.closest('[data-viewer-more]');
        if (moreButton) {
            const nodeId = moreButton.dataset.viewerMore;
            const node = moreButton.closest('[data-viewer-node]');
            appendViewerNodePage(nodeId, node?.querySelector(`[data-viewer-children="${nodeId}"]`));
            return;
        }
        const summary = event.target.closest('summary');
        const details = summary?.parentElement?.closest('[data-viewer-node]');
        if (!details || details.dataset.viewerLoaded === 'true') return;
        details.dataset.viewerLoaded = 'true';
        appendViewerNodePage(details.dataset.viewerNode, details.querySelector(`[data-viewer-children="${details.dataset.viewerNode}"]`));
    });
    dataModal?.querySelector('[data-data-copy]')?.addEventListener('click', async event => {
        const button = event.currentTarget;
        button.disabled = true;
        try {
            const text = await ensureViewerRawText();
            await navigator.clipboard.writeText(text);
            setStatus('已复制完整数据。', 'success');
        } catch (error) {
            setStatus(`复制失败：${error.message || error}。可以使用导出按钮保存文件。`, 'warning');
        } finally { button.disabled = false; }
    });
    dataModal?.querySelector('[data-data-export]')?.addEventListener('click', async event => {
        const button = event.currentTarget;
        button.disabled = true;
        try {
            const chunks = await serializeForExport(viewerValue, nodes => {
                const meta = dataModal.querySelector('#umb-data-meta');
                if (meta) meta.textContent = `正在准备导出：已处理 ${nodes.toLocaleString()} 个节点……`;
            }, true);
            const totalChars = chunks.reduce((total, chunk) => total + String(chunk).length, 0);
            const blob = new Blob(chunks, { type: `${typeof viewerValue === 'string' ? 'text/plain' : 'application/json'};charset=utf-8` });
            const url = URL.createObjectURL(blob);
            const anchor = document.createElement('a');
            const stamp = new Date().toISOString().replace(/[:.]/g, '-');
            anchor.href = url;
            anchor.download = `umb-data-export-${stamp}.${typeof viewerValue === 'string' ? 'txt' : 'json'}`;
            document.body.appendChild(anchor);
            anchor.click();
            anchor.remove();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
            const meta = dataModal.querySelector('#umb-data-meta');
            if (meta) meta.textContent = `${totalChars.toLocaleString()} 字符 · 已导出文件`;
            setStatus(`已导出 ${totalChars.toLocaleString()} 字符的数据文件。`, 'success');
        } catch (error) {
            setStatus(`数据导出失败：${error.message || error}`, 'error');
        } finally { button.disabled = false; }
    });
    
    let previousBodyOverflow = ''; 
    
    function closeHelpModal() {
        if (!helpModal) return;
        helpModal.hidden = true;
        document.body.style.overflow = previousBodyOverflow;
    }
    uiRoot.querySelector('#umb-help-open')?.addEventListener('click', () => {
        if (!helpModal) return;
        // 再次确保弹窗在 body 下
        if (helpModal.parentElement !== document.body) {
            document.body.appendChild(helpModal);
        }
        previousBodyOverflow = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
        helpModal.hidden = false;
        // 打开后将焦点放到关闭按钮，方便手机操作
        helpModal.querySelector('[data-help-close]')?.focus();
    });
    // 关闭按钮和背景遮罩
    helpModal?.querySelectorAll('[data-help-close]').forEach(element => {
        element.addEventListener('click', closeHelpModal);
    });
    // 点击背景关闭，点击正文不关闭；目录锚点在帮助正文滚动容器内导航。
    helpModal?.querySelector('#umb-help-index-search')?.addEventListener('input', event => {
        const query = normalizeSearchText(event.target.value);
        const terms = query.split(/\s+/u).filter(Boolean);
        helpModal.querySelectorAll('[data-help-index-item]').forEach(item => {
            const searchable = normalizeSearchText(item.dataset.search || item.textContent || '');
            item.hidden = !terms.every(term => searchable.includes(term));
        });
    });
    helpModal?.addEventListener('click', async event => {
        if (event.target.classList.contains('umb-help-backdrop')) {
            closeHelpModal();
            return;
        }

        const copyPathButton = event.target.closest?.('[data-help-copy-path]');
        if (copyPathButton && helpModal.contains(copyPathButton)) {
            const path = copyPathButton.dataset.helpCopyPath || '';
            try {
                if (!navigator.clipboard?.writeText) throw new Error('剪贴板 API 不可用');
                await navigator.clipboard.writeText(path);
                setStatus('已复制帮助索引中的数据路径。', 'success');
            } catch { setStatus('复制失败，请手动选择路径。', 'warning'); }
            return;
        }
        const createPathButton = event.target.closest?.('[data-help-create-path]');
        if (createPathButton && helpModal.contains(createPathButton)) {
            addContextMapping(createPathButton.dataset.helpCreatePath || '', 'context');
            return;
        }
        const link = event.target.closest?.('.umb-help-toc a[href^="#"]');
        if (!link || !helpModal.contains(link)) return;

        const targetId = decodeURIComponent(link.getAttribute('href').slice(1));
        const target = helpModal.querySelector(`#${CSS.escape(targetId)}`);
        const scrollContainer = helpModal.querySelector('.umb-help-content');
        if (!target || !scrollContainer) return;

        // 阻止浏览器把顶层 document 滚到锚点；帮助正文才是实际滚动区域。
        event.preventDefault();
        const targetTop = target.getBoundingClientRect().top;
        const containerTop = scrollContainer.getBoundingClientRect().top;
        scrollContainer.scrollTo({
            top: scrollContainer.scrollTop + targetTop - containerTop,
            behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
        });
    });
}

async function loadHelpPageMarkup() {
    if (!EXTENSION_BASE_URL) {
        throw new Error('无法确定扩展目录。请确认 index.js 是由 SillyTavern 正常加载的。');
    }

    const helpUrl = new URL('help.html', EXTENSION_BASE_URL);
    const response = await fetch(helpUrl, {
        credentials: 'same-origin',
        cache: 'no-cache',
    });
    if (!response.ok) {
        throw new Error(`加载 help.html 失败：HTTP ${response.status}`);
    }

    const markup = await response.text();
    const purifier = globalThis.SillyTavern?.libs?.DOMPurify;
    return typeof purifier?.sanitize === 'function' ? purifier.sanitize(markup) : markup;
}

async function buildUi() {
    const existing = document.querySelector('#umb-root');
    if (existing) {
        uiRoot = existing;
        const input = uiRoot.querySelector('#umb-global-path');
        if (input) input.value = settings.globalPath;
        syncPerformanceLimitControls();
        syncAsyncCacheControls();
        restorePersistentDetails(uiRoot);
        return;
    }

    let helpMarkup;
    try {
        helpMarkup = await loadHelpPageMarkup();
    } catch (error) {
        console.warn('[Universal Macro Bridge] 使用说明页面加载失败：', error);
        helpMarkup = `<div id="umb-help-modal" class="umb-modal" hidden>
          <div class="umb-help-backdrop" data-help-close></div>
          <section class="umb-help-dialog" role="dialog" aria-modal="true" aria-labelledby="umb-help-title">
            <header class="umb-help-dialog-head"><b id="umb-help-title">使用说明页面加载失败</b><button type="button" class="menu_button" data-help-close>关闭</button></header>
            <div class="umb-help-content"><p>未能加载扩展目录中的 <code>help.html</code>。</p><p>${escapeHtml(error.message || String(error))}</p><p>请确认 <code>help.html</code> 与 <code>index.js</code> 位于同一目录，然后刷新酒馆页面。</p></div>
          </section>
        </div>`;
    }

    const html = renderUiShell({
        helpMarkup,
        contextCategories: CONTEXT_CATEGORIES,
        version: '1.1.0',
        performanceLimits: settings.performanceLimits,
        asyncCache: settings.asyncCache,
    });

    const target = document.querySelector('#extensions_settings2') || document.querySelector('#extensions_settings');
    if (!target) throw new Error('找不到 SillyTavern 扩展设置容器。');
    target.insertAdjacentHTML('beforeend', html);
    uiRoot = document.querySelector('#umb-root');
    uiRoot.querySelector('#umb-global-path').value = settings.globalPath;
    syncAsyncCacheControls();
    // 把教程弹窗移到 body，避免受到扩展抽屉的定位与溢出限制
    const helpModal = uiRoot.querySelector('#umb-help-modal');
    if (helpModal) {
        document.body.appendChild(helpModal);
    }
    const dataModal = uiRoot.querySelector('#umb-data-modal');
    if (dataModal) document.body.appendChild(dataModal);
    bindUiEvents();
    renderMappings();
    restorePersistentDetails(uiRoot);
}

async function initialize() {
    try {
        context = SillyTavern.getContext();
        if (!context) throw new Error('无法取得 SillyTavern 上下文。');
        macrosApi = context.macros;
        settings = getSettings();
        activeBridgePath = settings.globalPath || DEFAULT_SETTINGS.globalPath;
        await buildUi();
        renderPromptInjections();
        refreshContextExplorer();
        const registrationErrors = refreshMacros();
        if (!registrationErrors.length) setStatus(`已载入设置，已注册 ${registeredMacroNames.size} 个宏。`, 'success');
    } catch (error) {
        console.error('[Universal Macro Bridge] 初始化失败：', error);
        notify(`初始化失败：${error.message || String(error)}`, 'error');
    }
}

jQuery(() => initialize());