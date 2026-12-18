// lib/format.js — 把 UIA 快照/动作结果压成模型友好的紧凑文本 + 变化摘要（digest）
import { createHash } from 'node:crypto'

function visible(elements) {
  return (elements ?? []).filter((e) => !e.off)
}

export function digestOf(elements) {
  const s = visible(elements)
    .map((e) => [e.i, e.t, e.n ?? '', e.val ?? '', e.tog ?? '', e.sel ? '1' : '', e.r ? e.r.join(',') : ''].join('|'))
    .join('\n')
  return createHash('sha1').update(s).digest('hex').slice(0, 12)
}

export function formatWindow(w) {
  if (!w) return '(无窗口)'
  const size = w.rect ? ` · ${w.rect[2]}x${w.rect[3]}` : ''
  return `《${w.title || '(无标题)'}》 · ${w.proc || '?'} (pid ${w.pid ?? '?'})${size}`
}

export function formatElement(e) {
  let s = `#e${e.i} ${e.t}`
  if (e.n) s += ` "${e.n}"`
  if (e.id) s += ` id=${e.id}`
  if (e.val !== undefined) s += ` val="${e.val}"`
  if (e.tog) s += ` [${e.tog}]`
  if (e.sel) s += ` [selected]`
  if (e.pw) s += ' [password]'
  if (e.ro) s += ' [readonly]'
  if (e.dis) s += ' (disabled)'
  if (e.exp) s += ` [${e.exp}]`
  if (e.r) s += ` @(${e.r.join(',')})`
  if (e.pat?.length) s += ` {${e.pat.join(',')}}`
  return s
}

export function formatSnapshot(v) {
  if (!v) return '（空）'
  if (!v.ok) return `✗ sky_snapshot 失败：${v.error ?? '未知错误'}`
  if (v.op === 'list') {
    const lines = [`顶层窗口 ${v.count ?? (v.windows?.length ?? 0)} 个：`]
    for (const w of v.windows ?? []) lines.push(`  · ${formatWindow(w)}`)
    return lines.join('\n')
  }
  const lines = []
  lines.push(`窗口：${formatWindow(v.window)}`)
  const els = visible(v.elements)
  lines.push(`可见控件 ${els.length} 个${v.truncated ? '（已截断）' : ''}：`)
  for (const e of els) lines.push('  ' + formatElement(e))
  lines.push('用法：天空动作里用 ref="e12" 引用上面的编号；或 sky_do("点击 12")。')
  return lines.join('\n')
}

export function formatAct(value) {
  if (!value) return '（空）'
  if (value.blocked) {
    return `${value.verdict === 'deny' ? '🛑 硬拒绝' : '⚠️ 需要确认（未执行）'}：${value.message ?? ''}`
  }
  if (value.dryRun) return `（预演，未执行）${value.message ?? ''}`
  if (!value.ok) return `✗ 动作失败：${value.error ?? '未知错误'}`
  const parts = [`✓ 已执行 ${value.action}${value.how ? `（${value.how}）` : ''}`]
  if (value.target) parts.push(`目标：${value.target}`)
  parts.push(value.changed ? '界面已变化' : '界面未检测到变化（可能未生效：请先 sky_snapshot 再判断，不要盲目重试）')
  if (value.afterWindow) parts.push(`当前前台：${formatWindow(value.afterWindow)}`)
  if (value.focused) {
    const f = value.focused
    parts.push(`焦点：${f.t ?? '?'}${f.n ? ` "…${String(f.n).slice(-30)}"` : ''}${f.val ? ` val="${f.val}"` : ''}`)
  }
  return parts.join(' ｜ ')
}