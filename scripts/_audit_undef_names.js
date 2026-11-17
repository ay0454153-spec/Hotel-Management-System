// "Cannot find name" audit — uses the TypeScript checker in JS mode to find
// references to identifiers that don't exist in scope (the exact class of
// bug as Expenses.jsx `n is not defined`). Read-only.
// Usage: node scripts/_audit_undef_names.js
const ts = require('typescript')
const path = require('path')
const fs = require('fs')

const ROOT = path.join(__dirname, '..')
const DIRS = ['src', 'electron', 'services', 'database', 'public/mobile']
const EXT = new Set(['.js', '.jsx'])

function* walk(dir) {
  let ents
  try { ents = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
  for (const e of ents) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) {
      if (e.name === 'node_modules' || e.name.startsWith('.')) continue
      yield* walk(p)
    } else if (EXT.has(path.extname(e.name))) yield p
  }
}

const files = []
for (const d of DIRS) files.push(...walk(path.join(ROOT, d)))

const program = ts.createProgram(files, {
  allowJs: true, checkJs: true, noEmit: true,
  jsx: ts.JsxEmit.ReactJSX,
  target: ts.ScriptTarget.ES2020,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  skipLibCheck: true,
  types: [],
  allowImportingTsExtensions: false,
})

// Known ambient globals — not real bugs.
const AMBIENT = new Set([
  // Node/CommonJS
  'require', 'module', 'exports', '__dirname', '__filename', 'process',
  'Buffer', 'global', 'setImmediate', 'clearImmediate',
  // browser extras that lib.dom may miss in this setup
  'alert', 'confirm', 'prompt', 'EventSource', 'Notification', 'Image',
  'navigator', 'crypto', 'indexedDB', 'caches', 'self', 'clients',
  'registration', 'importScripts', 'location', 'history',
  'webkitSpeechRecognition', 'SpeechRecognition', 'MediaRecorder',
  'OffscreenCanvas', 'showOpenFilePicker', 'showSaveFilePicker',
  'localStorage', 'sessionStorage', 'fetch', 'Blob', 'FileReader',
  'URLSearchParams', 'FormData', 'XMLHttpRequest', 'AbortController',
  'TextEncoder', 'TextDecoder', 'ResizeObserver', 'IntersectionObserver',
  'MutationObserver', 'requestAnimationFrame', 'cancelAnimationFrame',
  'requestIdleCallback', 'queueMicrotask', 'structuredClone',
  'atob', 'btoa', 'performance', 'Worker', 'MessageChannel',
  'CustomEvent', 'KeyboardEvent', 'MouseEvent', 'TouchEvent',
  'HTMLCanvasElement', 'ImageData', 'Path2D', 'Audio',
  'document', 'window', 'console',
  // vitest globals (not in scanned dirs, but harmless)
  'describe', 'it', 'test', 'expect', 'vi', 'beforeEach', 'afterEach',
  'beforeAll', 'afterAll',
  // JSX intrinsics under react-jsx transform
  'React',
])

const diags = ts.getPreEmitDiagnostics(program)
const NAME_CODES = new Set([2304, 2552, 2580, 2593])
const hits = []
for (const d of diags) {
  if (!NAME_CODES.has(d.code)) continue
  const msg = ts.flattenDiagnosticMessageText(d.messageText, ' ')
  const m = msg.match(/Cannot find name '([^']+)'/)
  const name = m ? m[1] : null
  if (name && AMBIENT.has(name)) continue
  if (!d.file) continue
  const { line, character } = d.file.getLineAndCharacterOfPosition(d.start)
  hits.push({
    file: path.relative(ROOT, d.file.fileName),
    line: line + 1, col: character + 1, code: d.code, msg,
  })
}

hits.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line)
console.log(`CHECKED ${files.length} files — ${hits.length} undefined-name findings\n`)
for (const h of hits) console.log(`${h.file}:${h.line}:${h.col}  TS${h.code}  ${h.msg.slice(0, 140)}`)
