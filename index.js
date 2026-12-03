/*
 * This program is free software. It comes without any warranty, to
 * the extent permitted by applicable law. You can redistribute it
 * and/or modify it under the terms of the Do What The Fuck You Want
 * To Public License, Version 2, as published by Sam Hocevar. See
 * http://www.wtfpl.net/ for more details. 
 */

/*
 * Universal Macro Bridge 1.0.0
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

const EXTENSION_KEY = 'universal_macro_bridge';
// SillyTavern loads extension entry points as ES modules; import.meta.url is the
// stable way to resolve sibling assets for both user-scoped and global installs.
const EXTENSION_BASE_URL = new URL('.', import.meta.url).href;
const DEFAULT_SETTINGS = {
    globalPath: 'qqj_v3_public_bridge_v1',
    mappings: [],
    uiState: {
        details: {},
        groups: {},
    },
};

const MAX_PREVIEW_CHARS = 24000;
const MAX_OUTPUT_CHARS = 40000;
const MAX_FILTER_DEPTH = 24;
const MAX_DISCOVERED_PATHS = 700;
const MAX_GLOBAL_NODES = 5000;
const MAX_GLOBAL_RESULTS = 1000;
const GLOBAL_RESULTS_PAGE_SIZE = 80;
const ASYNC_REFRESH_INTERVAL_MS = 1000;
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
let lastTestMethod = '';
let lastTestBridgePath = '';
let lastTestArgsText = '[]';
let lastTestPaths = [];
let asyncResultCache = new Map();
let knownAsyncSignatures = new Set();
let asyncRefreshInFlight = new Set();
let asyncLastRequestedAt = new Map();
let globalScanResults = [];
let globalScanPage = 0;
let globalScanTruncated = false;
let uiRoot = null;

function makeId() {
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
}

function cloneDefaultSettings() {
    return {
        globalPath: DEFAULT_SETTINGS.globalPath,
        mappings: [],
        uiState: { details: {}, groups: {} },
    };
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
        'exists', 'not_exists', 'truthy', 'falsy',
        'gt', 'gte', 'lt', 'lte', 'regex',
    ];

    return {
        id: String(item.id || makeId()),
        name: String(item.name || ''),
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
        elementSelection: ['all', 'first', 'latest', 'latestValue'].includes(item.elementSelection)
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
            if (Array.isArray(current)) return current.map(item => visit(item, index + 1));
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

function previewValue(value, limit = MAX_PREVIEW_CHARS) {
    let text;
    if (typeof value === 'string') text = value;
    else {
        try { text = JSON.stringify(value, null, 2); } catch { text = String(value); }
    }
    if (text === undefined) text = String(value);
    return text.length > limit ? `${text.slice(0, limit)}\n…（预览已截断）` : text;
}

function flattenDataPaths(value, basePath = '', output = [], depth = 0, ancestors = new WeakSet()) {
    if (output.length >= MAX_DISCOVERED_PATHS || depth > 9) return output;
    if (basePath && !output.some(item => item.path === basePath)) {
        output.push({
            path: basePath,
            type: Array.isArray(value) ? 'array' : value === null ? 'null' : typeof value,
            preview: previewValue(value, 1200),
        });
    }
    if (value === null || typeof value !== 'object') return output;
    if (ancestors.has(value)) return output;
    ancestors.add(value);

    if (Array.isArray(value)) {
        const limit = Math.min(value.length, 5);
        for (let index = 0; index < limit; index += 1) {
            if (!(index in value)) continue;
            flattenDataPaths(safeDescriptorValue(value, index), `${basePath}[]`, output, depth + 1, ancestors);
            if (output.length >= MAX_DISCOVERED_PATHS) break;
        }
    } else {
        let keys = [];
        try { keys = Object.keys(value); } catch { keys = []; }
        for (const key of keys) {
            if (FORBIDDEN_KEYS.has(key)) continue;
            const child = safeDescriptorValue(value, key);
            if (child === undefined && !Object.prototype.hasOwnProperty.call(value, key)) continue;
            flattenDataPaths(child, basePath ? `${basePath}.${key}` : key, output, depth + 1, ancestors);
            if (output.length >= MAX_DISCOVERED_PATHS) break;
        }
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

function getMappingOutput(result, mapping) {
    if (result === undefined || result === null) return mapping.fallback || '';
    if (!statusIsReady(result, mapping)) return mapping.fallback || '';

    const value = readPath(result, mapping.path);
    if (value === undefined || value === null) return mapping.fallback || '';

    // 执行数组查询
    const filteredByValue = applyElementFilters(value, mapping.elementFilters, mapping);

    if (filteredByValue === FILTERED) return mapping.fallback || '';

    // 指定数组元素字段提取后，路径已投影为新的标量/数组结构，不再套用原始对象路径规则。
    const transformed = filterAndClean(filteredByValue, mapping, {
        // elementValuePath projects the original records into a new value shape.
        // Other formats, including templates, filter relative to the selected value.
        skipPathFilters: Boolean(mapping.elementValuePath),
    });

    if (transformed === FILTERED) return mapping.fallback || '';

    const formatted = formatValue(transformed, mapping);
    // 模板里包含用户自己写的固定文字，光清洗数据字段无法处理这些部分。
    // 模板模式改为对最终渲染文本执行一次 Value / Both 规则，避免重复替换。
    if (mapping.format === 'template') {
        return cleanText(formatted, 'value', buildRegexRules(mapping));
    }
    return formatted;
}

function filterAndClean(value, mapping, { skipPathFilters = false } = {}) {
    const includes = skipPathFilters ? [] : parsePathRules(mapping.includePaths);
    const excludes = skipPathFilters ? [] : parsePathRules(mapping.excludePaths);
    const rules = buildRegexRules(mapping);
    const active = new WeakSet();

    function transform(node, path, depth = 0) {
        if (node !== null && typeof node === 'object' && depth > MAX_FILTER_DEPTH) {
            return '[深度限制]';
        }
        const isLeaf = node === null || typeof node !== 'object';
        if (!passesPathFilters(path, includes, excludes, isLeaf)) return FILTERED;
        if (typeof node === 'string') {
            return mapping.format === 'template' ? node : cleanText(node, 'value', rules);
        }
        if (node === null || typeof node !== 'object') {
            // 数字 / 布尔值也有可显示的文本形式；只有实际发生替换时才转成字符串，
            // 避免无匹配规则时破坏原有 JSON 类型。模板模式统一在最终渲染文本上清洗。
            if (mapping.format === 'template' || (typeof node !== 'number' && typeof node !== 'boolean')) return node;
            const cleanedValue = cleanText(node, 'value', rules);
            return cleanedValue === String(node) ? node : cleanedValue;
        }
        if (active.has(node)) return '[Circular]';
        active.add(node);

        try {
            if (Array.isArray(node)) {
                const result = [];
                for (let index = 0; index < node.length; index += 1) {
                    if (!(index in node)) continue;
                    const childPath = path ? `${path}.${index}` : String(index);
                    const transformed = transform(safeDescriptorValue(node, index), childPath, depth + 1);
                    if (transformed !== FILTERED && !(mapping.omitNull && (transformed == null || transformed === ''))) {
                        result.push(transformed);
                    }
                }
                return result;
            }

            const result = {};
            let keys = [];
            try { keys = Object.keys(node); } catch { return result; }
            for (const key of keys) {
                if (FORBIDDEN_KEYS.has(key)) continue;
                const childPath = path ? `${path}.${key}` : key;
                const child = safeDescriptorValue(node, key);
                const transformed = transform(child, childPath, depth + 1);
                if (transformed === FILTERED || (mapping.omitNull && (transformed == null || transformed === ''))) continue;
                // 模板通过原始字段路径取值，模板模式下不改写对象键名，否则 {{a.b}} 可能失效。
                const cleanedKey = mapping.format === 'template' ? key : cleanText(key, 'key', rules);
                if (!cleanedKey || FORBIDDEN_KEYS.has(cleanedKey)) continue;
                result[cleanedKey] = transformed;
            }
            return result;
        } finally {
            active.delete(node);
        }
    }
    // The selected Bridge value is the filter root. Rules are relative to it,
    // not to the Bridge path used to retrieve it.
    return transform(value, '');
}

function formatStructured(value, mapping, depth = 0, regexRules = null) {
    if (value === null || value === undefined) return '';
    if (depth > 12) return '[深度限制]';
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
        return Object.entries(value).map(([key, item]) => {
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
            try { output = JSON.stringify(value, null, 2); } catch { output = String(value); }
            break;
        case 'text':
            if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') output = String(value);
            else if (Array.isArray(value)) output = value.map(item => templateValue(item, mapping))
                .filter(item => !mapping.omitNull || item !== '').join(decodeSeparators(mapping.arraySeparator));
            else {
                try { output = JSON.stringify(value, null, 2); } catch { output = String(value); }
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
                try { output = JSON.stringify(value, null, 2); } catch { output = String(value); }
            }
            break;
    }
    if (output === undefined || output === null) return '';
    output = String(output);
    return output.length > MAX_OUTPUT_CHARS ? `${output.slice(0, MAX_OUTPUT_CHARS)}\n…（输出已截断）` : output;
}

function statusIsReady(result, mapping) {
    if (!mapping.statusPath) return true;
    const value = readPath(result, mapping.statusPath);
    switch (mapping.statusOperator) {
        case 'not_equals': return value !== undefined && String(value) !== mapping.readyValue;
        case 'exists': return value !== undefined;
        case 'truthy': return Boolean(value);
        case 'falsy': return value !== undefined && !value;
        case 'nonempty': return value !== undefined && value !== null && String(value).length > 0;
        case 'empty': return value === undefined || value === null || String(value).length === 0;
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

function elementMatchesFilter(item, filter) {
    const actual = readPath(item, filter.key);
    const op = filter.op || 'equals';

    if (op === 'exists') return actual !== undefined;
    if (op === 'not_exists') return actual === undefined;
    if (op === 'truthy') return Boolean(actual);
    if (op === 'falsy') return !actual;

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
    return value !== undefined && value !== null && value !== '' &&
        !(Array.isArray(value) && value.length === 0);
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
            sortValue: getElementSortValue(readPath(item, sortPath)),
        }))
        .filter(entry => entry.sortValue !== null)
        .sort((a, b) => (b.sortValue - a.sortValue) || (a.index - b.index));

    // 相同时间戳时保留 API 返回顺序；如需区分重复记录，应增加 ID 等筛选条件。
    return sorted.length ? sorted[0].item : null;
}

function applyElementFilters(value, filters, mapping = {}) {
    const active = (filters || []).filter(filter => filter && String(filter.key || '').trim());
    const mode = mapping.elementFilterMode === 'any' ? 'any' : 'all';
    const selection = ['all', 'first', 'latest', 'latestValue'].includes(mapping.elementSelection)
        ? mapping.elementSelection : 'all';
    const valuePath = String(mapping.elementValuePath || '').trim();
    const hasPositionRule = ['keep_first', 'keep_last', 'remove_first', 'remove_last'].includes(mapping.elementPositionMode);
    const needsQuery = active.length > 0 || selection !== 'all' || Boolean(valuePath) || hasPositionRule;

    if (!needsQuery) return value;

    const wasArray = Array.isArray(value);
    if (!wasArray && (!value || typeof value !== 'object')) return FILTERED;

    let matches = wasArray ? value.slice() : [value];
    if (active.length) {
        matches = matches.filter(item => {
            const results = active.map(filter => elementMatchesFilter(item, filter));
            return mode === 'any' ? results.some(Boolean) : results.every(Boolean);
        });
    }
    if (!matches.length) return FILTERED;

    // Optional positional windowing is applied after field predicates and before first/latest selection.
    // It is meaningful for arrays; a plain object represents one record and is left unchanged.
    if (wasArray) {
        const positionMode = ['keep_first', 'keep_last', 'remove_first', 'remove_last'].includes(mapping.elementPositionMode)
            ? mapping.elementPositionMode : 'none';
        const rawCount = Number(mapping.elementPositionCount);
        const count = Number.isFinite(rawCount) ? Math.max(0, Math.floor(rawCount)) : 1;
        if (positionMode === 'keep_first') matches = matches.slice(0, count);
        else if (positionMode === 'keep_last') matches = count === 0 ? [] : matches.slice(-count);
        else if (positionMode === 'remove_first') matches = matches.slice(count);
        else if (positionMode === 'remove_last') matches = count === 0 ? matches : matches.slice(0, Math.max(0, matches.length - count));
        if (!matches.length) return FILTERED;
    }

    if (selection === 'first') {
        matches = [matches[0]];
    } else if (selection === 'latest' || selection === 'latestValue') {
        if (!wasArray) {
            // A non-array object is already one record; latest selection cannot compare siblings.
            if (selection === 'latestValue' && !valuePath) return FILTERED;
        }
        if (selection === 'latestValue') {
            if (!valuePath) {
                throw new Error('选择「最新有效值」需要填写「提取字段」路径。');
            }
            matches = matches.filter(item => isUsableElementValue(readPath(item, valuePath)));
            if (!matches.length) return FILTERED;
        }
        if (wasArray) {
            const latest = selectLatestElement(matches, mapping.elementSortPath);
            if (latest === null) return FILTERED;
            matches = [latest];
        } else {
            matches = [matches[0]];
        }
    }

    if (valuePath) {
        const extracted = matches.map(item => readPath(item, valuePath));
        if (selection !== 'all') {
            return isUsableElementValue(extracted[0]) ? extracted[0] : FILTERED;
        }
        return extracted.some(item => item !== undefined) ? extracted : FILTERED;
    }

    if (selection !== 'all' || !wasArray) return matches[0];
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

function startAsyncRefresh(signature, methodName, args, bridgePath = settings.globalPath) {
    const now = Date.now();
    const lastRequested = asyncLastRequestedAt.get(signature) || 0;
    if (asyncRefreshInFlight.has(signature) || now - lastRequested < ASYNC_REFRESH_INTERVAL_MS) {
        return false;
    }

    asyncLastRequestedAt.set(signature, now);
    asyncRefreshInFlight.add(signature);

    let result;
    try {
        result = callBridgeMethod(methodName, args, bridgePath);
    } catch (error) {
        asyncRefreshInFlight.delete(signature);
        console.warn(`[Universal Macro Bridge] 异步接口 ${methodName} 刷新失败：`, error);
        return false;
    }

    if (!result || typeof result.then !== 'function') {
        asyncResultCache.set(signature, result);
        knownAsyncSignatures.delete(signature);
        asyncRefreshInFlight.delete(signature);
        return true;
    }

    knownAsyncSignatures.add(signature);
    Promise.resolve(result)
        .then(value => asyncResultCache.set(signature, value))
        .catch(error => {
            console.warn(`[Universal Macro Bridge] 异步接口 ${methodName} 刷新失败：`, error);
        })
        .finally(() => asyncRefreshInFlight.delete(signature));
    return true;
}

function registerOneMacro(mapping) {
    const name = mapping.name.trim();
    if (!validateMacroName(name)) throw new Error(`宏名称「${name}」无效。必须以英文字母开头，后续可使用字母、数字、下划线或短横线。`);

    const hasMacro = macrosApi?.registry?.hasMacro;
    if (typeof hasMacro === 'function' && hasMacro.call(macrosApi.registry, name)) {
        throw new Error(`宏「${name}」已被酒馆或其他扩展占用。请换一个名称。`);
    }

    const mappingId = mapping.id;
    const description = `读取 JavaScript Bridge 数据：${mapping.bridgePath} :: ${mapping.method} → ${mapping.path}`;
    const handler = () => {
        const liveMapping = settings.mappings.find(item => item.id === mappingId);
        if (!liveMapping || !liveMapping.enabled) return '';
        try {
            const signature = asyncSignature(liveMapping.method, liveMapping.argsText, liveMapping.bridgePath);
            const args = parseArgs(liveMapping.argsText);
            if (knownAsyncSignatures.has(signature)) {
                // 宏处理器必须同步返回：先返回最近完成的缓存，同时在后台限频刷新。
                startAsyncRefresh(signature, liveMapping.method, args, liveMapping.bridgePath);
                if (!asyncResultCache.has(signature)) return liveMapping.fallback || '';
                return getMappingOutput(asyncResultCache.get(signature), liveMapping);
            }
            const result = callBridgeMethod(liveMapping.method, args, liveMapping.bridgePath);
            if (result && typeof result.then === 'function') {
                knownAsyncSignatures.add(signature);
                asyncLastRequestedAt.set(signature, Date.now());
                asyncRefreshInFlight.add(signature);
                Promise.resolve(result)
                    .then(value => asyncResultCache.set(signature, value))
                    .catch(error => {
                        console.warn(`[Universal Macro Bridge] 异步接口 ${liveMapping.method} 失败：`, error);
                    })
                    .finally(() => asyncRefreshInFlight.delete(signature));
                if (!asyncResultCache.has(signature)) return liveMapping.fallback || '';
                return getMappingOutput(asyncResultCache.get(signature), liveMapping);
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

function renderMethods() {
    const select = uiRoot?.querySelector('#umb-method');
    if (!select) return;
    const previous = select.value;
    select.innerHTML = '<option value="">选择一个接口方法…</option>' + scanMethods.map(item =>
        `<option value="${escapeHtml(item.name)}">${escapeHtml(item.name)}()</option>`
    ).join('');
    if (scanMethods.some(item => item.name === previous)) select.value = previous;
    else if (scanMethods.length) select.value = scanMethods[0].name;
}

function renderPaths(result) {
    const rootType = Array.isArray(result) ? 'array' : result === null ? 'null' : typeof result;
    lastTestPaths = [{ path: '@root', type: rootType, preview: previewValue(result, 180) }, ...flattenDataPaths(result)];
    applyExplorerSearch();
}

function applyExplorerSearch() {
    const search = (uiRoot?.querySelector('#umb-search')?.value || '').trim().toLowerCase();
    const select = uiRoot?.querySelector('#umb-path-select');
    if (select) {
        const paths = lastTestPaths.filter(item => !search || `${item.path} ${item.type} ${item.preview}`.toLowerCase().includes(search));
        select.innerHTML = '<option value="">选择返回数据字段…</option>' + paths.map(item => {
            const label = `${item.path}  [${item.type}]`;
            return `<option value="${escapeHtml(item.path)}">${escapeHtml(label)}</option>`;
        }).join('');
        const count = uiRoot.querySelector('#umb-path-count');
        if (count) count.textContent = `当前识别 ${lastTestPaths.length} 个数据路径；搜索后显示 ${paths.length} 个。`;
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
    if (!globalScanResults.length) {
        container.innerHTML = '<div class="umb-muted">尚未扫描 globalThis。</div>';
        return;
    }
    if (!candidates.length) {
        container.innerHTML = '<div class="umb-muted">没有匹配的全局对象路径。可以切换为「全部对象」或修改搜索词。</div>';
        return;
    }
    const pageCount = Math.max(1, Math.ceil(candidates.length / GLOBAL_RESULTS_PAGE_SIZE));
    globalScanPage = Math.min(globalScanPage, pageCount - 1);
    const visible = candidates.slice(0, (globalScanPage + 1) * GLOBAL_RESULTS_PAGE_SIZE);
    const rows = visible.map(item => `
      <div class="umb-global-item">
        <div class="umb-global-copy"><code>${escapeHtml(item.path)}</code><small>${item.methods.length} 个公开方法 · ${item.keyCount} 个自有字段${item.likelyExtensionBridge ? ' · 可能是扩展接口' : ''}</small></div>
        <button type="button" class="menu_button" data-action="connect-global" data-path="${escapeHtml(item.path)}">连接</button>
      </div>
    `).join('');
    const more = visible.length < candidates.length
        ? `<button type="button" class="menu_button umb-global-more" data-action="show-more-global">继续显示（还剩 ${candidates.length - visible.length} 项）</button>`
        : '';
    const capNote = globalScanTruncated
        ? `<div class="umb-hint">扫描已达到保护上限（最多 ${MAX_GLOBAL_RESULTS} 个候选项 / ${MAX_GLOBAL_NODES} 个对象）。可缩小扫描深度，或直接填写已知接口路径。</div>`
        : '';
    container.innerHTML = `<div class="umb-global-count">匹配 ${candidates.length} 项，当前显示 ${visible.length} 项</div>${rows}${more}${capNote}`;
}

function renderFilterRows(mapping) {
    if (!mapping.elementFilters.length) {
        return '<div class="umb-muted">尚未添加筛选条件。默认多个条件必须全部满足（AND）。</div>';
    }
    const ops = [
        ['equals', '等于'], ['not_equals', '不等于'], ['contains', '包含'],
        ['starts_with', '开头是'], ['ends_with', '结尾是'],
        ['exists', '存在'], ['not_exists', '不存在'],
        ['truthy', '为真值'], ['falsy', '为假值'],
        ['gt', '大于'], ['gte', '大于等于'], ['lt', '小于'], ['lte', '小于等于'],
        ['regex', '正则匹配'],
    ];
    const types = [
        ['string', '文本'], ['number', '数字'], ['boolean', '布尔值'], ['null', 'Null'],
    ];
    return mapping.elementFilters.map(filter => `
      <div class="umb-filter" data-filter-id="${escapeHtml(filter.id)}"
           style="grid-template-columns:minmax(120px,1.3fr) minmax(110px,1fr) minmax(85px,.8fr) minmax(110px,1fr) auto">
        <input type="text" data-filter-field="key" value="${escapeHtml(filter.key)}" placeholder="属性路径，如 name / meta.carried">
        <select data-filter-field="op">
          ${ops.map(([value, label]) => `<option value="${value}" ${filter.op === value ? 'selected' : ''}>${label}</option>`).join('')}
        </select>
        <select data-filter-field="valueType">
          ${types.map(([value, label]) => `<option value="${value}" ${filter.valueType === value ? 'selected' : ''}>${label}</option>`).join('')}
        </select>
        <input type="text" data-filter-field="value" value="${escapeHtml(filter.value)}" placeholder="比较值，如 照片 / true">
        <button type="button" class="menu_button umb-small-danger" data-action="remove-filter">×</button>
      </div>
    `).join('');
}
function getMappingGroupLabel(mapping) {
    const custom = String(mapping.category || '').trim();
    return custom ? `自定义分类：${custom}` : `来源接口：${mapping.bridgePath || '未指定'}`;
}

function renderMappings() {
    const container = uiRoot?.querySelector('#umb-mappings');
    if (!container) return;

    // Capture the current DOM before replacing it. This also closes the small
    // timing window before a native <details> toggle event is dispatched.
    for (const detail of container.querySelectorAll('details[data-ui-state-key]')) {
        const key = detail.dataset.uiStateKey;
        if (key) settings.uiState.details[key] = Boolean(detail.open);
    }
    for (const group of container.querySelectorAll('.umb-category-group[data-group-key]')) {
        settings.uiState.groups[group.dataset.groupKey] = group.dataset.collapsed === 'true';
    }

    // Remove per-mapping fold states for mappings removed by deletion or backup replacement.
    const activeMappingIds = new Set(settings.mappings.map(mapping => String(mapping.id)));
    const mappingDetailPrefixes = new Set(['mapping', 'records', 'latest-time', 'status', 'regex', 'format']);
    for (const key of Object.keys(settings.uiState.details)) {
        const separator = key.indexOf(':');
        if (separator < 0) continue;
        const prefix = key.slice(0, separator);
        const mappingId = key.slice(separator + 1);
        if (mappingDetailPrefixes.has(prefix) && !activeMappingIds.has(mappingId)) {
            delete settings.uiState.details[key];
        }
    }

    if (!settings.mappings.length) {
        container.innerHTML = '<div class="umb-empty">还没有宏映射。先扫描接口、测试方法，再从返回的数据路径创建宏。</div>';
        settings.uiState.groups = {};
        saveSettings();
        return;
    }
    const renderedCards = settings.mappings.map((mapping, index) => {
        const rules = mapping.cleanRules.map(rule => `
          <div class="umb-rule" data-rule-id="${escapeHtml(rule.id)}">
            <label class="umb-rule-enable"><input type="checkbox" data-rule-field="enabled" ${rule.enabled ? 'checked' : ''}>启用</label>
            <select data-rule-field="target"><option value="value" ${rule.target === 'value' ? 'selected' : ''}>Value</option><option value="key" ${rule.target === 'key' ? 'selected' : ''}>Key</option><option value="both" ${rule.target === 'both' ? 'selected' : ''}>Key + Value</option></select>
            <input type="text" data-rule-field="pattern" value="${escapeHtml(rule.pattern)}" placeholder="正则表达式">
            <input type="text" data-rule-field="replacement" value="${escapeHtml(rule.replacement)}" placeholder="替换为">
            <input class="umb-flags" type="text" data-rule-field="flags" value="${escapeHtml(rule.flags)}" placeholder="g">
            <button type="button" class="menu_button umb-small-danger" data-action="remove-rule">删除</button>
          </div>`).join('');
        const preview = getCachedPreview(mapping);
        const previewMismatch = describeTestMismatch(mapping);
        const previewBadge = previewMismatch.kind === 'ok'
            ? `<span class="umb-preview-badge umb-preview-ok">${escapeHtml(previewMismatch.badge)}</span>`
            : `<span class="umb-preview-badge umb-preview-warn">${escapeHtml(previewMismatch.badge)}</span>`;
        return `
        <details class="umb-mapping" data-id="${escapeHtml(mapping.id)}" data-ui-state-key="mapping:${escapeHtml(mapping.id)}">
          <summary class="umb-mapping-summary">
            <code>{{${escapeHtml(mapping.name || 'macro_name')}}}</code>
            <span class="umb-map-origin">${escapeHtml(mapping.bridgePath)} :: ${escapeHtml(mapping.method)} → ${escapeHtml(mapping.path)}</span>
            <small class="umb-category-chip">${escapeHtml(mapping.category ? `分类：${mapping.category}` : '按来源接口归类')}</small>
          </summary>
          <div class="umb-mapping-body">
            <div class="umb-mapping-head">
              <label class="umb-check"><input type="checkbox" data-field="enabled" ${mapping.enabled ? 'checked' : ''}> 启用此宏</label>
              <button type="button" class="menu_button umb-remove" data-action="remove">删除宏</button>
            </div>
          <div class="umb-grid">
            <label>宏名称<input type="text" data-field="name" value="${escapeHtml(mapping.name)}" placeholder="例如 memory_recall"></label>
            <label>来源接口路径<input type="text" data-field="bridgePath" value="${escapeHtml(mapping.bridgePath)}" placeholder="例如 qqj_v3_public_bridge_v1"></label>
            <label>自定义分类（可选）<input type="text" data-field="category" value="${escapeHtml(mapping.category)}" placeholder="留空则按来源接口自动归类"></label>
            <label>接口方法<input type="text" data-field="method" value="${escapeHtml(mapping.method)}" placeholder="例如 getPromptSnapshot"></label>
            <label class="umb-wide">数据路径<input type="text" data-field="path" value="${escapeHtml(mapping.path)}" placeholder="例如 recall.text 或 memory.floors[].summary"></label>
            <details class="umb-advanced umb-wide umb-record-query" data-ui-state-key="records:${escapeHtml(mapping.id)}" ${mapping.elementFilters.length || mapping.elementPositionMode !== 'none' || mapping.elementSelection !== 'all' || mapping.elementValuePath ? 'open' : ''}>
              <summary>记录筛选（数组 / 对象，可选）</summary>
              <div class="umb-filter-list">${renderFilterRows(mapping)}</div>
              <button type="button" class="menu_button umb-small" data-action="add-filter">+ 添加筛选条件</button>
              <div class="umb-grid" style="margin-top:8px">
                <label>条件组合<select data-field="elementFilterMode">
                  <option value="all" ${mapping.elementFilterMode === 'all' ? 'selected' : ''}>AND（全部满足）</option>
                  <option value="any" ${mapping.elementFilterMode === 'any' ? 'selected' : ''}>OR（满足任一）</option>
                </select></label>
                <label>保留结果<select data-field="elementSelection">
                  <option value="all" ${mapping.elementSelection === 'all' ? 'selected' : ''}>全部匹配记录</option>
                  <option value="first" ${mapping.elementSelection === 'first' ? 'selected' : ''}>第一条匹配记录</option>
                  <option value="latest" ${mapping.elementSelection === 'latest' ? 'selected' : ''}>按时间字段选最新一条</option>
                  <option value="latestValue" ${mapping.elementSelection === 'latestValue' ? 'selected' : ''}>按时间挑最新的非空字段</option>
                </select></label>
                <label>提取字段（可选）<input type="text" data-field="elementValuePath" value="${escapeHtml(mapping.elementValuePath)}" placeholder="例如 name、quantity；留空返回整个对象"></label>
                <details class="umb-advanced umb-wide" data-ui-state-key="latest-time:${escapeHtml(mapping.id)}">
                  <summary>按时间选最新（仅在需要时设置）</summary>
                  <label>排序 / 时间字段<input type="text" data-field="elementSortPath" value="${escapeHtml(mapping.elementSortPath)}" placeholder="例如 updatedAt 或 meta.timestamp"></label>
                  <div class="umb-hint">这与「保留结尾 N 条」不同：位置处理看数组当前排列顺序；这里会读取每条记录的时间 / 数字字段，比较后挑出时间值最大的记录。适合接口返回顺序不可靠、但每条记录有时间戳的情况。若数组本来就是按时间排序，通常用「保留结尾 1 条」更简单。</div>
                </details>
                <label>位置处理<select data-field="elementPositionMode">
                  <option value="none" ${mapping.elementPositionMode === 'none' ? 'selected' : ''}>不处理位置</option>
                  <option value="keep_first" ${mapping.elementPositionMode === 'keep_first' ? 'selected' : ''}>只保留开头 N 条</option>
                  <option value="keep_last" ${mapping.elementPositionMode === 'keep_last' ? 'selected' : ''}>只保留结尾 N 条</option>
                  <option value="remove_first" ${mapping.elementPositionMode === 'remove_first' ? 'selected' : ''}>去掉开头 N 条</option>
                  <option value="remove_last" ${mapping.elementPositionMode === 'remove_last' ? 'selected' : ''}>去掉结尾 N 条</option>
                </select></label>
                <label>数量 N<input type="number" min="0" step="1" data-field="elementPositionCount" value="${escapeHtml(mapping.elementPositionCount)}"></label>
              </div>
              <div class="umb-hint">数组：先按字段条件筛选，再进行位置处理，最后才应用「全部 / 第一条 / 最新」。位置处理支持保留或删除开头、结尾 N 条。单个对象也能按字段条件整体保留或排除，但没有首尾位置的概念。只有选择「最新」时才需要填写时间字段。</div>
            </details>
            <label>输出格式<select data-field="format">
              <option value="auto" ${mapping.format === 'auto' ? 'selected' : ''}>自动（标量直出；数组 / 对象为 JSON）</option>
              <option value="text" ${mapping.format === 'text' ? 'selected' : ''}>文本（对象转 JSON；数组拼接元素）</option>
              <option value="structured" ${mapping.format === 'structured' ? 'selected' : ''}>结构化文本（键值分行）</option>
              <option value="json" ${mapping.format === 'json' ? 'selected' : ''}>格式化 JSON</option>
              <option value="template" ${mapping.format === 'template' ? 'selected' : ''}>自定义模板</option>
            </select></label>
            <label class="umb-wide">方法参数（JSON 数组）<input type="text" data-field="argsText" value="${escapeHtml(mapping.argsText)}" placeholder="[]"></label>
          </div>
          <div class="umb-hint"><b>输出格式怎么选：</b>「自动」会直接输出字符串 / 数字，数组和对象输出 JSON。「文本」会拼接数组元素，顶层对象输出 JSON；数组里的对象元素会排成键值文本。「结构化文本」会把顶层对象也递归展开为“字段名：字段值”，适合给模型阅读。「格式化 JSON」保留明确的 JSON 结构。</div>
          <details class="umb-advanced" data-ui-state-key="status:${escapeHtml(mapping.id)}"><summary>状态检查与数据过滤</summary>
            <div class="umb-grid">
              <label>就绪状态路径<input type="text" data-field="statusPath" value="${escapeHtml(mapping.statusPath)}" placeholder="例如 status；留空则不检查"></label>
              <label>状态判断<select data-field="statusOperator">
                <option value="equals" ${mapping.statusOperator === 'equals' ? 'selected' : ''}>等于指定值</option>
                <option value="not_equals" ${mapping.statusOperator === 'not_equals' ? 'selected' : ''}>不等于指定值</option>
                <option value="exists" ${mapping.statusOperator === 'exists' ? 'selected' : ''}>路径存在</option>
                <option value="truthy" ${mapping.statusOperator === 'truthy' ? 'selected' : ''}>为真值</option>
                <option value="falsy" ${mapping.statusOperator === 'falsy' ? 'selected' : ''}>为假值</option>
                <option value="nonempty" ${mapping.statusOperator === 'nonempty' ? 'selected' : ''}>非空</option>
                <option value="empty" ${mapping.statusOperator === 'empty' ? 'selected' : ''}>为空</option>
              </select></label>
              <label>预期状态值<input type="text" data-field="readyValue" value="${escapeHtml(mapping.readyValue)}" placeholder="ready"></label>
              <label class="umb-wide">保留路径（每行一条；留空表示不过滤）<textarea data-field="includePaths" rows="2" placeholder="例如：\nsummary\npeople.*.name">${escapeHtml(mapping.includePaths)}</textarea></label>
              <label class="umb-wide">排除路径（每行一条）<textarea data-field="excludePaths" rows="2" placeholder="例如：\n*.internalId\n**.metadata">${escapeHtml(mapping.excludePaths)}</textarea></label>
              <label class="umb-wide">未获取到数据时返回<input type="text" data-field="fallback" value="${escapeHtml(mapping.fallback)}" placeholder="留空则返回空文本"></label>
            </div>
            <div class="umb-hint">路径相对于当前选中的数据节点，而不是整个 Bridge。支持点分隔、数组通配符 <code>[]</code>、单层通配符 <code>*</code> 和跨层通配符 <code>**</code>。例如 <code>*.internalId</code> 或 <code>**.debug</code>。这些规则也会应用于自定义模板的输入数据。<b>单段路径（如 <code>name</code>）会自动匹配任意深度下的同名字段</b>，等价于 <code>**.name</code>，所以数据是 <code>items[].name</code> 时写 <code>name</code> 即可。</div>
          </details>
          <details class="umb-advanced" data-ui-state-key="regex:${escapeHtml(mapping.id)}"><summary>正则清洗规则（Key / Value）</summary>
            <div class="umb-hint">规则按显示顺序依次执行。Key 清洗对象字段名（模板模式下，仅当对象字段名被结构化输出时生效；模板变量仍使用原始字段路径）；Value 清洗字符串、数字和布尔值的显示文本。模板模式下，Value 会在模板渲染完成后处理整段输出。标志支持 g、i、m、s、u、y。</div>
            <div class="umb-rules">${rules || '<div class="umb-muted">尚未添加正则规则。</div>'}</div>
            <button type="button" class="menu_button" data-action="add-rule">添加正则规则</button>
          </details>
          <details class="umb-advanced" data-ui-state-key="format:${escapeHtml(mapping.id)}" ${mapping.format === 'template' ? 'open' : ''}><summary>Object / Array 文本格式化</summary>
            <div class="umb-grid">
              <label class="umb-wide">对象模板<textarea data-field="objectTemplate" rows="2" placeholder="例如：姓名：{{name}}\n描述：{{description}}">${escapeHtml(mapping.objectTemplate)}</textarea></label>
              <label class="umb-wide">数组项目模板<textarea data-field="arrayItemTemplate" rows="2" placeholder="例如：第{{@index}}项：{{summary}}">${escapeHtml(mapping.arrayItemTemplate)}</textarea></label>
              <div class="umb-hint">支持 <code>{{字段}}</code>、<code>{{a.b}}</code>、<code>{{this}}</code>、<code>{{@index}}</code>、<code>{{字段 || '默认值'}}</code>。不做条件判断；筛选请用上方"数组查询"。</div>
              <label>数组元素分隔符<input type="text" data-field="arraySeparator" value="${escapeHtml(mapping.arraySeparator)}" placeholder="\n\n"></label>
              <label>对象字段分隔符<input type="text" data-field="fieldSeparator" value="${escapeHtml(mapping.fieldSeparator)}" placeholder="\n"></label>
              <label class="umb-check"><input type="checkbox" data-field="omitNull" ${mapping.omitNull ? 'checked' : ''}>忽略 null / undefined / 空值</label>
            </div>
            <div class="umb-hint">模板支持 <code>{{name}}</code>、嵌套路径 <code>{{profile.name}}</code>、当前项 <code>{{this}}</code> 和序号 <code>{{@index}}</code>。分隔符可输入 <code>\\n</code> 表示换行、<code>\\n\\n</code> 表示空一行。</div>
          </details>
          <div class="umb-preview-actions">${previewBadge}<button type="button" class="menu_button" data-action="preview">用最近一次测试数据预览</button></div>
          <pre class="umb-mapping-preview" data-role="mapping-preview">${escapeHtml(preview || '尚无可预览的匹配测试数据。')}</pre>
          <div class="umb-mapping-foot">在提示词中使用 <code>{{${escapeHtml(mapping.name || 'macro_name')}}}</code></div>
          </div>
        </details>`;
    });
    const groups = new Map();
    settings.mappings.forEach((mapping, index) => {
        const groupName = getMappingGroupLabel(mapping);
        if (!groups.has(groupName)) groups.set(groupName, []);
        groups.get(groupName).push(renderedCards[index]);
    });
    // Discard category-state entries for groups that no longer exist.
    const currentGroupNames = new Set(groups.keys());
    for (const key of Object.keys(settings.uiState.groups)) {
        if (!currentGroupNames.has(key)) delete settings.uiState.groups[key];
    }

    container.innerHTML = [...groups.entries()].map(([groupName, cards]) => {
        const collapsed = settings.uiState.groups[groupName] === true;
    
        return `
          <section
              class="umb-category-group"
              data-ui-state-key="group:${escapeHtml(groupName)}"
              data-group-key="${escapeHtml(groupName)}"
              data-collapsed="${collapsed}"
            >
            <button
              type="button"
              class="umb-category-toggle"
              data-action="toggle-category"
              aria-expanded="${!collapsed}"
            >
              <span>
                ${escapeHtml(groupName)}
                <small>· ${cards.length} 条宏</small>
              </span>
              <span class="umb-category-toggle-state">
                ${collapsed ? '展开＋' : '收起－'}
              </span>
            </button>
            <div class="umb-category-items" ${collapsed ? 'hidden' : ''}>
              ${cards.join('')}
            </div>
          </section>
        `;
    }).join('');
    // 恢复宏卡片及其高级面板的持久化状态。
    restorePersistentDetails(container);
    saveSettings();
 }

function decodeSeparators(value) {
    return String(value ?? '').replace(/\\n/g, '\n').replace(/\\r/g, '\r').replace(/\\t/g, '\t');
}

function describeTestMismatch(mapping) {
    if (lastTestResult === null) {
        return {
            kind: 'no-test',
            badge: '尚未测试',
            message: '尚未测试任何方法。请先在上方方法下拉框选择方法并点击「测试方法」，然后再点此按钮。',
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
    const mismatch = describeTestMismatch(mapping);
    if (mismatch.kind !== 'ok') return mismatch.message;
    try { return getMappingOutput(lastTestResult, mapping); } catch (error) { return `预览错误：${error.message || error}`; }
}

function scanInterface() {
    try {
        const pathText = uiRoot.querySelector('#umb-global-path').value.trim();
        const normalizedPath = normalizeGlobalPath(pathText).join('.');
        const bridge = resolveGlobalObject(normalizedPath);
        settings.globalPath = normalizedPath;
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
    const methodName = uiRoot.querySelector('#umb-method').value;
    const argsText = uiRoot.querySelector('#umb-test-args').value.trim() || '[]';
    if (!methodName) return setStatus('请先选择一个接口方法。', 'warning');
    try {
        const args = parseArgs(argsText);
        setStatus(`正在执行 ${methodName}()…`, 'info');
        const bridgePath = normalizeGlobalPath(uiRoot.querySelector('#umb-global-path').value.trim()).join('.');
        activeBridgePath = bridgePath;
        let result = callBridgeMethod(methodName, args, bridgePath);
        if (result && typeof result.then === 'function') {
            const signature = asyncSignature(methodName, argsText, bridgePath);
            knownAsyncSignatures.add(signature);
            asyncLastRequestedAt.set(signature, Date.now());
            result = await result;
            asyncResultCache.set(signature, result);
        }
        lastTestResult = result;
        lastTestMethod = methodName;
        lastTestBridgePath = bridgePath;
        lastTestArgsText = argsText;
        uiRoot.querySelector('#umb-preview').textContent = previewValue(result);
        renderPaths(result);
        renderMappings();
        const state = result && typeof result === 'object' && 'status' in result ? `；status = ${String(result.status)}` : '';
        setStatus(`测试成功：${methodName}()${state}。方法与参数一致的宏预览已自动刷新；其他宏卡片上会显示「不匹配」徽章，点「用最近一次测试数据预览」可查看具体原因。`, 'success');
    } catch (error) {
        lastTestResult = null;
        lastTestMethod = '';
        lastTestBridgePath = '';
        lastTestPaths = [];
        uiRoot.querySelector('#umb-preview').textContent = error.stack || error.message || String(error);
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

function addMapping() {
    if (lastTestResult == null || !lastTestMethod) return setStatus('请先测试一个方法，读取返回数据结构。', 'warning');
    const path = uiRoot.querySelector('#umb-path-select').value || uiRoot.querySelector('#umb-path-manual').value.trim();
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
    refreshMacros();
    setStatus(`已创建宏 {{${name}}}。`, 'success');
}

function addCleanRule(mapping) {
    mapping.cleanRules.push({ id: makeId(), target: 'value', pattern: '', replacement: '', flags: 'g', enabled: true });
    saveSettings();
    renderMappings();
}

function previewMapping(mapping, card) {
    const preview = card.querySelector('[data-role="mapping-preview"]');
    if (!preview) return;
    const mismatch = describeTestMismatch(mapping);
    if (mismatch.kind !== 'ok') {
        preview.textContent = mismatch.message;
        preview.dataset.state = 'mismatch';
        setStatus(`无法预览宏 {{${mapping.name || 'macro_name'}}}：${mismatch.message}`, 'warning');
        return;
    }
    try {
        preview.textContent = getMappingOutput(lastTestResult, mapping) || '（输出为空；检查数据路径、状态条件和过滤规则。）';
        preview.dataset.state = 'ok';
        setStatus(`已用最近一次测试数据刷新 {{${mapping.name || 'macro_name'}}} 的预览。`, 'success');
    } catch (error) {
        preview.textContent = `预览错误：${error.message || error}`;
        preview.dataset.state = 'error';
        setStatus(`预览出错：${error.message || error}`, 'error');
    }
}


function exportSettings() {
    try {
        const payload = {
            format: 'universal-macro-bridge-settings',
            version: '1.0.0',
            exportedAt: new Date().toISOString(),
            settings: {
                globalPath: settings.globalPath,
                mappings: settings.mappings.map(mapping => ({ ...mapping })),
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
            refreshMacros();
            setStatus(`合并导入完成：新增 ${added} 条，因宏名称重复跳过 ${skipped} 条。`, 'success');
            return;
        }
        saveSettings();
        uiRoot.querySelector('#umb-global-path').value = settings.globalPath;
        activeBridgePath = settings.globalPath;
        refreshMacros();
        setStatus(`完整恢复完成：已导入 ${settings.mappings.length} 条宏配置。`, 'success');
    } catch (error) {
        setStatus(`配置导入失败：${error.message || error}`, 'error');
    } finally {
        const input = uiRoot?.querySelector('#umb-import-file');
        if (input) input.value = '';
    }
}

function bindUiEvents() {
    uiRoot.querySelector('#umb-scan').addEventListener('click', scanInterface);
    uiRoot.querySelector('#umb-global-scan').addEventListener('click', scanGlobals);
    uiRoot.querySelector('#umb-test').addEventListener('click', testSelectedMethod);
    uiRoot.querySelector('#umb-search').addEventListener('input', applyExplorerSearch);
    uiRoot.querySelector('#umb-global-search')?.addEventListener('input', () => { globalScanPage = 0; renderGlobalResults(); });
    uiRoot.querySelector('#umb-global-kind')?.addEventListener('change', () => { globalScanPage = 0; renderGlobalResults(); });
    uiRoot.querySelector('#umb-path-select').addEventListener('change', event => {
        const path = event.target.value;
        uiRoot.querySelector('#umb-path-manual').value = path;
        if (path) uiRoot.querySelector('#umb-new-macro-name').value = suggestedMacroName(path);
    });
    uiRoot.querySelector('#umb-path-manual').addEventListener('input', event => {
        const path = event.target.value.trim();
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

    uiRoot.querySelector('#umb-mappings').addEventListener('click', event => {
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
            refreshMacros();
            setStatus('已删除宏映射。', 'success');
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
        } else if (button.dataset.action === 'preview') {
            previewMapping(mapping, card);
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
            affectsRegistration = ['name', 'enabled', 'method', 'argsText', 'bridgePath'].includes(mappingField);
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
            if (origin) origin.textContent = `${mapping.bridgePath} :: ${mapping.method} → ${mapping.path}`;
            previewMapping(mapping, card);
        }
    });

    uiRoot.querySelector('#umb-refresh-macros').addEventListener('click', () => {
        refreshMacros();
        setStatus(`已重新注册 ${registeredMacroNames.size} 个宏。`, 'success');
    });
    uiRoot.querySelector('#umb-export-settings')?.addEventListener('click', exportSettings);
    uiRoot.querySelector('#umb-import-settings')?.addEventListener('click', () => uiRoot.querySelector('#umb-import-file')?.click());
    uiRoot.querySelector('#umb-import-file')?.addEventListener('change', event => importSettingsFile(event.target.files?.[0]));
    // 教程弹窗已经移到 document.body，不再从 uiRoot 内部查找
    const helpModal = document.getElementById('umb-help-modal');
    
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
    helpModal?.addEventListener('click', event => {
        if (event.target.classList.contains('umb-help-backdrop')) {
            closeHelpModal();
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

    const html = `
    <section id="umb-root" class="umb-root">
      <div class="inline-drawer">
        <div class="inline-drawer-toggle inline-drawer-header">
          <b>Universal Macro Bridge｜通用宏接口连接器 <span class="umb-version">1.0.0</span></b>
          <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
        </div>
        <div class="inline-drawer-content">
          <p class="umb-intro">把其他扩展提供的数据接口连接到酒馆宏。每条宏都会独立记录自己的接口来源。</p>
          <div class="umb-inline umb-toolbar">
            <button id="umb-help-open" type="button" class="menu_button">打开使用说明 / 新手教程</button>
            <button id="umb-export-settings" type="button" class="menu_button">导出配置备份</button>
            <label class="umb-import-mode">导入方式<select id="umb-import-mode"><option value="replace">完整恢复（替换现有配置）</option><option value="merge">合并导入（跳过重名宏）</option></select></label>
            <button id="umb-import-settings" type="button" class="menu_button">导入配置备份</button>
            <input id="umb-import-file" type="file" accept=".json,application/json" hidden>
          </div>
          <div class="umb-notice"><b>安全提示：</b>全局扫描仅读取数据属性描述符，不主动调用 getter 或方法（特殊 Proxy 对象的反射陷阱仍可能执行）。方法只会在你点击「测试方法」或宏实际展开时执行。请只连接可信扩展；方法本身可能有副作用。</div>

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
          <pre id="umb-preview" class="umb-preview">测试结果会显示在这里。</pre>
          <label class="umb-label">搜索当前测试结果的数据路径</label>
          <input id="umb-search" type="search" placeholder="例如 recall、people、summary">

          </details>
          <details class="umb-main-fold" data-ui-state-key="main:create" open>
            <summary class="umb-section-title">3. 从返回数据创建宏 <small>点击展开 / 收起</small></summary>
          <div class="umb-hint" id="umb-path-count">测试方法后自动分析返回数据结构；选择 <code>@root</code> 可以映射整个返回值。</div>
          <label class="umb-label">识别到的数据路径</label>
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
            </details>

            <div class="umb-inline umb-bottom-actions">
              <button id="umb-refresh-macros" type="button" class="menu_button">
                重新注册全部宏
              </button>
            </div>
          
            <div class="umb-hint">
              点击宏条目标题可以展开设置；点击来源接口分组标题可以折叠整组宏。
            </div>
          </details>
          ${helpMarkup}

          <div id="umb-status" class="umb-status" data-kind="info">就绪。先检测接口，或扫描 globalThis。</div>
          <div class="umb-hint">使用方法：在酒馆支持宏替换的位置输入 <code>{{your_macro_name}}</code>。宏名称由你在映射中自定义。</div>
        </div>
      </div>
    </section>`;

    const target = document.querySelector('#extensions_settings2') || document.querySelector('#extensions_settings');
    if (!target) throw new Error('找不到 SillyTavern 扩展设置容器。');
    target.insertAdjacentHTML('beforeend', html);
    uiRoot = document.querySelector('#umb-root');
    uiRoot.querySelector('#umb-global-path').value = settings.globalPath;
    // 把教程弹窗移到 body，避免受到扩展抽屉的定位与溢出限制
    const helpModal = uiRoot.querySelector('#umb-help-modal');
    if (helpModal) {
        document.body.appendChild(helpModal);
    }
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
        const registrationErrors = refreshMacros();
        if (!registrationErrors.length) setStatus(`已载入设置，已注册 ${registeredMacroNames.size} 个宏。`, 'success');
    } catch (error) {
        console.error('[Universal Macro Bridge] 初始化失败：', error);
        notify(`初始化失败：${error.message || String(error)}`, 'error');
    }
}

jQuery(() => initialize());