/**
 * dsh-skylark（云雀）— DeepSeek Harness 的「反射优先」Windows 桌面领航插件（v0.1.0）
 *
 * 设计三句话：
 *   1) 结构化感知优先：先用 Windows UI Automation 的控件树（名字/类型/值/可用动作/矩形）看屏幕，
 *      像素截图只作为以后降级手段 —— 定位更准、Token 更省、每一步都能被验证。
 *   2) 确定性优先（L0 快路径）：滚动、点击第 N 项、按键、输入、打开程序等，本地直接做，0 Token、毫秒级。
 *   3) 安全是本地的、fail-closed 的：删除/支付/发送/密码/系统级操作先拦下要用户确认；
 *      磁盘/注册表级破坏直接硬拒绝，不交给模型「自觉」判断。
 *
 * 对外注册 4 个 DSH 工具：sky_snapshot / sky_act / sky_do / sky_status。
 */
import { call, dispose, engineInfo } from './lib/ps.js'
import { classify, describeBlock } from './lib/safety.js'
import { parseFast } from './lib/fastpath.js'
import { formatSnapshot, formatAct, formatWindow, digestOf } from './lib/format.js'

export const name = 'dsh-skylark'
export const inject = ['tools']

const text = (s) => [{ type: 'text', text: String(s) }]

const ACT_OPS = ['invoke', 'click', 'setValue', 'type', 'key', 'scroll', 'open', 'focus', 'wait', 'window']
const MAX_EL = 80
const MAX_DEP = 8

function targetLabel(args) {
  if (args.ref) return `ref=${args.ref}`
  if (args.name) return `name="${args.name}"${args.ctrl ? ` (${args.ctrl})` : ''}`
  if (args.keys) return `keys=${args.keys}`
  if (args.text !== undefined) return `text="${String(args.text).slice(0, 40)}"`
  if (args.app) return `app=${args.app}`
  if (args.x !== undefined && args.y !== undefined) return `xy=(${args.x},${args.y})`
  return ''
}

function clampInt(value, lo, hi) {
  const n = Number(value)
  if (!Number.isFinite(n)) return undefined
  return Math.min(Math.max(Math.trunc(n), lo), hi)
}

function snapshotSpecFrom(args = {}) {
  const spec = { op: 'snapshot' }
  if (args.window) spec.window = String(args.window)
  const me = clampInt(args.maxElements, 5, 200)
  const md = clampInt(args.maxDepth, 1, 14)
  if (me !== undefined) spec.maxElements = me
  if (md !== undefined) spec.maxDepth = md
  return spec
}

async function doSnapshot(args = {}) {
  if (args.window === 'list') return call({ op: 'list' }, { timeoutMs: 20000 })
  return call(snapshotSpecFrom(args), { timeoutMs: 20000 })
}

function copyActFields(spec, args) {
  for (const k of ['ref', 'name', 'ctrl', 'text', 'keys', 'dir', 'amount', 'app', 'button', 'double', 'x', 'y', 'ms', 'mode']) {
    if (args[k] !== undefined && args[k] !== null) spec[k] = args[k]
  }
}

async function doAct(args = {}, viaFast = false) {
  const op = String(args.op || '')
  if (!ACT_OPS.includes(op)) return { ok: false, error: `未知 op: ${op}（可选：${ACT_OPS.join(', ')}）` }

  // ---- 1) 本地安全闸 ----
  const verdict = classify({ ...args, op })
  if (verdict.verdict === 'deny') {
    return { ok: false, blocked: true, verdict: 'deny', reasons: verdict.reasons, message: describeBlock('deny', verdict.reasons) }
  }
  if (verdict.verdict === 'confirm' && args.confirm !== true) {
    return { ok: false, blocked: true, verdict: 'confirm', needsConfirmation: true, reasons: verdict.reasons, message: describeBlock('confirm', verdict.reasons) }
  }
  if (args.dryRun === true) {
    return { ok: true, dryRun: true, message: `预演：将要执行 ${op} ${targetLabel(args)}（未执行）。` }
  }

  // ---- 2) 动作前快照（用于后置校验） ----
  let before = null
  try { before = await doSnapshot(args) } catch { /* 无前置快照时退化为只报 after */ }
  const beforeDigest = before?.ok ? digestOf(before.elements) : null
  const beforeTitle = before?.ok ? before.window?.title ?? '' : null

  // ---- 3) 执行 ----
  const spec = { op: 'act', action: op }
  if (args.window) spec.window = String(args.window)
  const me = clampInt(args.maxElements, 5, 200)
  const md = clampInt(args.maxDepth, 1, 14)
  if (me !== undefined) spec.maxElements = me
  if (md !== undefined) spec.maxDepth = md
  copyActFields(spec, args)

  const r = await call(spec, { timeoutMs: 25000 })
  if (!r?.ok) return { ok: false, error: r?.error ?? '动作执行失败', action: op }

  // ---- 4) 后置校验（界面是否变化；不变化时提示先重新观察，不要盲目重试） ----
  const afterDigest = digestOf(r.after?.elements)
  const afterTitle = r.after?.window?.title ?? ''
  const changed = beforeDigest === null ? null : (afterDigest !== beforeDigest || afterTitle !== beforeTitle)

  return {
    ok: true,
    handled: true,
    action: op,
    via: viaFast ? 'fastpath' : 'tool',
    how: r.how ?? null,
    target: targetLabel(args),
    changed,
    beforeDigest,
    afterDigest,
    afterWindow: r.after?.window ?? null,
    focused: r.focused ?? null,
    truncated: Boolean(r.after?.truncated),
  }
}

async function doFast(command, opts = {}) {
  const parsed = parseFast(command)
  if (!parsed.matched) {
    return {
      ok: false,
      handled: false,
      hint: '本地快路径未命中。请改用 sky_snapshot 看结构，再用 sky_act 操作（或直接由你判断下一步）。',
    }
  }
  if (parsed.spec.op === 'list') {
    const r = await doSnapshot({ window: 'list' })
    return { ...r, handled: true, intent: parsed.intent }
  }
  const actArgs = { ...parsed.spec }
  if (opts.confirm === true) actArgs.confirm = true
  if (opts.dryRun === true) actArgs.dryRun = true
  if (opts.window) actArgs.window = opts.window
  const result = await doAct(actArgs, true)
  return { ...result, handled: true, intent: parsed.intent, ...(parsed.note ? { note: parsed.note } : {}) }
}

async function doStatus() {
  const info = engineInfo()
  let ping = null
  let list = null
  let snap = null
  try { ping = await call({ op: 'ping' }, { timeoutMs: 15000 }) } catch (error) { ping = { ok: false, error: String(error?.message ?? error) } }
  if (ping?.ok) {
    try { list = await call({ op: 'list' }, { timeoutMs: 15000 }) } catch {}
    try { snap = await call({ op: 'snapshot', maxElements: 1, maxDepth: 1 }, { timeoutMs: 15000 }) } catch {}
  }
  return {
    ok: Boolean(ping?.ok),
    plugin: 'dsh-skylark 0.1.0',
    platform: process.platform,
    engineAlive: info.alive,
    shell: info.shell || null,
    pshost: ping?.pshost ?? null,
    windows: list?.count ?? null,
    activeWindow: snap?.window ?? null,
    error: ping?.ok ? null : (ping?.error ?? '引擎未就绪'),
  }
}

function statusText(v) {
  const lines = [
    `dsh-skylark ${v.ok ? '✓ 引擎就绪' : '✗ 引擎不可用'}（${v.plugin}）`,
    `平台：${v.platform} ｜ PowerShell：${v.pshost ?? '-'} ｜ 窗口数：${v.windows ?? '-'}`,
  ]
  if (v.activeWindow) lines.push(`当前前台：${formatWindow(v.activeWindow)}`)
  if (v.error) lines.push(`错误：${v.error}`)
  return lines.join('\n')
}

function doRenderOut(v) {
  if (!v) return '（空）'
  if (v.handled === false) return `${v.hint ?? '未命中'}\n${JSON.stringify(v, null, 2)}`
  if (v.op === 'list') return formatSnapshot(v)
  return formatAct(v)
}

export function apply(ctx, config = {}) {
  const tools = [
    {
      name: 'sky_snapshot',
      description:
        '【云雀·看】读取 Windows 窗口的 UI Automation 结构化快照：控件类型、名称、值、矩形、可用动作（invoke/value/toggle/select/expand）和编号 #eN。' +
        '先用它看屏幕结构，再用 sky_act 的 ref 或 sky_do("点击 N") 操作。纯读取、无副作用、比截图省 Token 且定位精确。' +
        'window="active"（默认）看当前前台窗口；也可传标题关键字/正则；window="list" 列出所有顶层窗口。',
      parameters: {
        type: 'object',
        properties: {
          window: { type: 'string', description: '"active"（默认）| 窗口标题关键字或正则 | "list" 列出顶层窗口' },
          maxElements: { type: 'integer', description: '最多读取控件数（5–200，默认 80）' },
          maxDepth: { type: 'integer', description: '最大树深度（1–14，默认 8）' },
        },
      },
      output: { schema: {}, render: (_a, v) => text(formatSnapshot(v)) },
      timeoutMs: 30000,
      async execute(args = {}) { return doSnapshot(args) },
    },
    {
      name: 'sky_act',
      description:
        '【云雀·做】在 Windows 上执行一个原子动作并自动做前后变化校验。op：invoke(触发控件默认动作，优先) | click | setValue | type | key | scroll | open | focus | wait | window。' +
        '目标可用 ref（sky_snapshot 的 #eN）、name(+ctrl) 或坐标 x,y。' +
        '本地安全闸：命中删除/清空/支付/发送/提交/密码验证码/关机/命令行等会返回 blocked=true + needsConfirmation=true —— 此时必须先向用户说明具体动作并征得明确同意，再带 confirm:true 重调；' +
        '磁盘/注册表级破坏会被硬拒绝。返回 changed=false 表示未观察到界面变化：不要盲目重试，先 sky_snapshot 重新观察。',
      parameters: {
        type: 'object',
        properties: {
          op: { type: 'string', enum: ACT_OPS, description: '动作类型' },
          ref: { type: 'string', description: 'sky_snapshot 的控件编号，如 "e12"' },
          name: { type: 'string', description: '控件名称（精确匹配且唯一时生效）' },
          ctrl: { type: 'string', description: '配合 name 的控件类型过滤，如 Button / Edit / MenuItem / TabItem' },
          text: { type: 'string', description: 'setValue / type 的文本' },
          keys: { type: 'string', description: 'key 动作的按键组合，如 "ctrl+s"、"enter"、"alt+tab"' },
          dir: { type: 'string', enum: ['up', 'down'], description: 'scroll 方向' },
          amount: { type: 'integer', description: 'scroll 滚动格数（1–15，默认 3）' },
          app: { type: 'string', description: 'open 的目标：exe 名或 http(s) URL' },
          button: { type: 'string', enum: ['left', 'right'], description: 'click 键位' },
          double: { type: 'boolean', description: 'click 是否双击' },
          x: { type: 'integer', description: 'click 的屏幕坐标 X（与 y 同用）' },
          y: { type: 'integer', description: 'click 的屏幕坐标 Y' },
          ms: { type: 'integer', description: 'wait 的毫秒数' },
          mode: { type: 'string', enum: ['maximize', 'minimize', 'restore'], description: 'window 动作的模式' },
          window: { type: 'string', description: '目标窗口：默认当前前台；可传标题关键字/正则（ref 来自哪个快照，这里就传同一个）' },
          maxElements: { type: 'integer', description: '与 sky_snapshot 对齐的控件数上限（默认 80）' },
          maxDepth: { type: 'integer', description: '与 sky_snapshot 对齐的树深度（默认 8）' },
          confirm: { type: 'boolean', description: '仅当用户已明确同意被拦截的高危操作后才传 true' },
          dryRun: { type: 'boolean', description: 'true 只预演不执行' },
        },
        required: ['op'],
      },
      output: { schema: {}, render: (_a, v) => text(formatAct(v)) },
      timeoutMs: 40000,
      async execute(args = {}) { return doAct(args, false) },
    },
    {
      name: 'sky_do',
      description:
        '【云雀·快】不调用模型的本地确定性指令（0 Token、毫秒级）："向下滚动"/"向上滚动 5"、"点击 3"（对应最近快照的 #e3）、"按 ctrl+s"、"打开 notepad"、"输入 <文字>"、"最大化窗口"、"最小化窗口"、"列出窗口"。' +
        '命中就直接执行并返回结果；未命中返回 handled=false，此时改用 sky_snapshot + sky_act。同样受本地安全闸约束。',
      parameters: {
        type: 'object',
        properties: {
          command: { type: 'string', description: '一句本地指令' },
          confirm: { type: 'boolean', description: '仅当用户已明确同意被拦截的高危操作后才传 true' },
          dryRun: { type: 'boolean', description: 'true 只预演不执行' },
          window: { type: 'string', description: '可选：目标窗口标题关键字（默认当前前台）' },
        },
        required: ['command'],
      },
      output: { schema: {}, render: (_a, v) => text(doRenderOut(v)) },
      timeoutMs: 40000,
      async execute(args = {}) {
        return doFast(args.command, { confirm: args.confirm, dryRun: args.dryRun, window: args.window })
      },
    },
    {
      name: 'sky_status',
      description: '【云雀】自检：PowerShell/UIA 引擎是否存活、当前前台窗口、顶层窗口数、版本信息。',
      parameters: { type: 'object', properties: {} },
      output: { schema: {}, render: (_a, v) => text(statusText(v)) },
      timeoutMs: 30000,
      async execute() { return doStatus() },
    },
  ]

  ctx.effect(() => {
    const disposers = tools.map((t) => ctx.tools.register(t))
    return () => {
      for (const d of disposers) { try { d() } catch {} }
      dispose()
    }
  }, 'dsh-skylark: tools')
}