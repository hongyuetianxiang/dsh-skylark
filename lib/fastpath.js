// lib/fastpath.js — L0 本地反射快路径：把最常见的确定性指令直接变成动作 spec（0 次模型调用）
// 这是「第一性原理」里的确定性优先：能用 UIA/键鼠直接做掉的事，不该先问一次大模型。

const CN_NUM = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 }

function toNumber(token) {
  const t = String(token ?? '').trim()
  if (/^\d+$/.test(t)) return Number(t)
  if (CN_NUM[t] !== undefined) return CN_NUM[t]
  if (/^十[一二三四五六七八九]$/.test(t)) return 10 + CN_NUM[t[1]]
  return NaN
}

/**
 * @param {string} command 用户原话或规范化后的短指令
 * @returns {{matched:boolean, intent?:string, spec?:object, note?:string}}
 */
export function parseFast(command) {
  const raw = String(command ?? '').trim()
  if (!raw) return { matched: false }
  const c = raw.replace(/\s+/g, ' ')

  // 1) 滚动
  let m = c.match(/^(?:向下滚动|往下滚动|往下滚|下滚|scroll\s*down)(?:\s*([0-9一二两三四五六七八九十]+)\s*(?:格|行|下|notches?)?)?$/i)
  if (m) {
    const amount = m[1] ? toNumber(m[1]) : 3
    return { matched: true, intent: 'scroll-down', spec: { op: 'scroll', dir: 'down', amount: Number.isFinite(amount) ? Math.min(Math.max(amount, 1), 15) : 3 } }
  }
  m = c.match(/^(?:向上滚动|往上滚动|往上滚|上滚|scroll\s*up)(?:\s*([0-9一二两三四五六七八九十]+)\s*(?:格|行|下|notches?)?)?$/i)
  if (m) {
    const amount = m[1] ? toNumber(m[1]) : 3
    return { matched: true, intent: 'scroll-up', spec: { op: 'scroll', dir: 'up', amount: Number.isFinite(amount) ? Math.min(Math.max(amount, 1), 15) : 3 } }
  }

  // 2) 点第 N 个控件（对应最近一次 sky_snapshot 的 #eN 编号）
  m = c.match(/^(?:点击?|点|click)\s*(?:第)?\s*([0-9一二两三四五六七八九十]+)\s*(?:个|项|号|控件)?$/i)
  if (m) {
    const n = toNumber(m[1])
    if (Number.isFinite(n) && n >= 1) {
      return { matched: true, intent: 'click-by-number', spec: { op: 'invoke', ref: `e${n}` }, note: '编号对应最近一次 sky_snapshot；若界面已变化请先重新 sky_snapshot' }
    }
  }

  // 3) 按键 / 快捷键
  m = c.match(/^(?:按|按下|按键|press)\s+([a-z0-9+\s]+)$/i)
  if (m) {
    const keys = m[1].trim().toLowerCase().replace(/\s+/g, '')
    if (/^[a-z0-9+]+$/.test(keys)) return { matched: true, intent: 'key', spec: { op: 'key', keys } }
  }

  // 4) 打开应用 / URL
  m = c.match(/^(?:打开|启动|open)\s+(.+)$/i)
  if (m) {
    const app = m[1].trim()
    if (app && !/[&|<>;`$]/.test(app)) return { matched: true, intent: 'open', spec: { op: 'open', app } }
  }

  // 5) 输入文字
  m = c.match(/^(?:输入|打字|type)\s+([\s\S]+)$/i)
  if (m) return { matched: true, intent: 'type', spec: { op: 'type', text: m[1].trim() } }

  // 6) 窗口控制
  if (/^(?:最大化窗口|窗口最大化|maximize(?:\s+window)?)$/i.test(c)) {
    return { matched: true, intent: 'window-maximize', spec: { op: 'window', mode: 'maximize' } }
  }
  if (/^(?:最小化窗口|窗口最小化|minimize(?:\s+window)?)$/i.test(c)) {
    return { matched: true, intent: 'window-minimize', spec: { op: 'window', mode: 'minimize' } }
  }
  if (/^(?:还原窗口|restore(?:\s+window)?)$/i.test(c)) {
    return { matched: true, intent: 'window-restore', spec: { op: 'window', mode: 'restore' } }
  }

  // 7) 列出窗口
  if (/^(?:列出窗口|窗口列表|有哪些窗口|list\s+windows)$/i.test(c)) {
    return { matched: true, intent: 'list-windows', spec: { op: 'list' } }
  }

  return { matched: false }
}