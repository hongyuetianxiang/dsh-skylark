// lib/ps.js — 与常驻 PowerShell 引擎（scripts/skylark.ps1 -Daemon）的 JSON 行协议桥
// 为什么常驻：冷启动一次 pwsh + 加载 UIAutomation 约 1.2–1.5s，而常驻后一次往返只需几十毫秒；
// 「反射快路径」的时延预算不允许每次重新起进程。
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const __dirname = dirname(fileURLToPath(import.meta.url))
const SCRIPT = join(__dirname, '..', 'scripts', 'skylark.ps1')

const SHELL_CANDIDATES = [
  process.env.SKYLARK_PWSH,
  'C:\\Program Files\\PowerShell\\7\\pwsh.exe',
  'pwsh.exe',
  'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',
  'powershell.exe',
].filter(Boolean)

let child = null
let ready = null
let buf = ''
let current = null
let chain = Promise.resolve()
let shellUsed = ''
let lastError = ''
let stderrTail = ''

function resetState() {
  child = null
  ready = null
  current = null
  buf = ''
}

function spawnShell(shell) {
  return new Promise((resolve, reject) => {
    let c
    try {
      c = spawn(shell, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', SCRIPT, '-Daemon'], {
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe'],
      })
    } catch (error) {
      reject(error)
      return
    }
    let started = false
    let settled = false
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      try { c.kill() } catch {}
      reject(new Error('skylark daemon 启动超时'))
    }, 25000)

    c.on('error', (error) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      reject(error)
    })
    c.stderr.setEncoding('utf8')
    c.stderr.on('data', (d) => { stderrTail = (stderrTail + d).slice(-600) })
    c.stdout.setEncoding('utf8')
    c.stdout.on('data', (chunk) => {
      buf += chunk
      let i
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).replace(/^\uFEFF/, '').trim()
        buf = buf.slice(i + 1)
        if (!line.startsWith('{')) continue
        let msg
        try { msg = JSON.parse(line) } catch { continue }
        if (!started) {
          if (msg && msg.ok && msg.op === 'ping') {
            started = true
            settled = true
            clearTimeout(timer)
            shellUsed = shell
            resolve(c)
          }
          continue
        }
        if (current) {
          const cur = current
          current = null
          cur.resolve(msg)
        }
      }
    })
    c.on('exit', () => {
      if (child === c) resetState()
      if (current) {
        const cur = current
        current = null
        cur.reject(new Error('skylark 引擎进程已退出'))
      }
      if (!started && !settled) {
        settled = true
        clearTimeout(timer)
        reject(new Error('skylark 引擎提前退出: ' + stderrTail.slice(-200)))
      }
    })
    try {
      c.stdin.write(Buffer.from(JSON.stringify({ op: 'ping' }), 'utf8').toString('base64') + '\n')
    } catch (error) {
      clearTimeout(timer)
      settled = true
      reject(error)
    }
  })
}

async function ensureReady() {
  if (child && ready) { await ready; return }
  if (ready) {
    try { await ready; return } catch {}
  }
  ready = (async () => {
    for (const shell of SHELL_CANDIDATES) {
      try {
        const c = await spawnShell(shell)
        child = c
        return
      } catch (error) {
        lastError = String(error?.message ?? error)
      }
    }
    ready = null
    throw new Error('无法启动 skylark PowerShell 引擎：' + lastError)
  })()
  await ready
}

/** 发送一个 spec 并等待单行 JSON 回复（串行、带超时） */
export function call(spec, { timeoutMs = 20000 } = {}) {
  const run = () => new Promise((resolve, reject) => {
    ensureReady().then(() => {
      if (!child) { reject(new Error('skylark 引擎未就绪')); return }
      let done = false
      const timer = setTimeout(() => {
        if (done) return
        done = true
        current = null
        try { child && child.kill() } catch {}
        resetState()
        reject(new Error(`skylark 请求超时（${timeoutMs}ms）`))
      }, timeoutMs)
      current = {
        resolve: (value) => { if (done) return; done = true; clearTimeout(timer); resolve(value) },
        reject: (error) => { if (done) return; done = true; clearTimeout(timer); reject(error) },
      }
      try {
        child.stdin.write(Buffer.from(JSON.stringify(spec), 'utf8').toString('base64') + '\n')
      } catch (error) {
        done = true
        clearTimeout(timer)
        current = null
        reject(error)
      }
    }).catch(reject)
  })
  const p = chain.then(run)
  chain = p.catch(() => {})
  return p
}

export function engineInfo() {
  return { alive: Boolean(child), shell: shellUsed, script: SCRIPT }
}

export function dispose() {
  const c = child
  resetState()
  if (c) { try { c.kill() } catch {} }
}