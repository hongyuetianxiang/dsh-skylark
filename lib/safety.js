// lib/safety.js — 云雀的本地安全闸（确定性、fail-closed，不依赖模型判断）
// 原则：
//   1) 只看「这次动作真正要执行的原子内容」：文字、目标控件名、按键、要打开的程序。
//   2) deny   = 本地硬拒绝，即使用户说确认也不放行（磁盘/引导区/注册表级破坏）。
//   3) confirm= 默认拒绝；只有调用方明确带上 confirm:true（且应已获得用户明确同意）才放行。
//   4) 模糊/未知一律按更高风险处理（fail-closed）。

const HARD_DENY = [
  {
    id: 'hard:disk-or-registry',
    re: /(\bformat\s+[a-z]:|\bdiskpart\b|\bbcdedit\b|vssadmin|\bcipher\s+\/w|\breg\s+(?:add|delete|import|save|load)\b|regedit)/i,
    msg: '涉及磁盘、引导区或注册表级的破坏性命令',
  },
  {
    id: 'hard:disk-format-zh',
    re: /(格式化\s*[a-z]?\s*(盘|磁盘|硬盘|分区)|重建分区|抹掉磁盘|全盘清除|清除系统盘)/i,
    msg: '涉及磁盘格式化/分区操作',
  },
]

const CONFIRM_RULES = [
  {
    id: 'confirm:destroy',
    re: /(删除|删掉|移除|清空|清掉|丢弃|重置|恢复出厂|卸载|抹除|\berase\b|\bdelete\b|\bremove\b|\btrash\b|\bwipe\b|\buninstall\b|\breset\b)/i,
    msg: '删除/清空/卸载类操作不可撤销',
  },
  {
    id: 'confirm:money',
    re: /(支付|付款|转账|汇款|充值|提现|下单|购买|确认订单|结算|发红包|\bpay\b|\bpurchase\b|\bcheckout\b|\btransfer\b)/i,
    msg: '涉及资金/支付/下单',
  },
  {
    id: 'confirm:send',
    re: /(发送|提交|发布|外发|群发|转发|回复|评论|私信|发邮件|发消息|\bsend\b|\bsubmit\b|\bpublish\b|\bpost\b|\breply\b)/i,
    msg: '对外发送/提交/发布内容',
  },
  {
    id: 'confirm:credentials',
    re: /(密码|验证码|凭据|口令|私钥|密钥|\bpassword\b|\bpasswd\b|\b2fa\b|\botp\b|\bsecret\b|\btoken\b)/i,
    msg: '涉及密码或凭据',
  },
  {
    id: 'confirm:system',
    re: /(关机|重启|注销|锁屏|睡眠|休眠|退出登录|\bshutdown\b|\brestart\b|\bsign\s*out\b)/i,
    msg: '影响系统/会话状态',
  },
  {
    id: 'confirm:shell-app',
    re: /^"?\s*(cmd|cmd\.exe|powershell|powershell\.exe|pwsh|pwsh\.exe|regedit|regedit\.exe|taskmgr|taskmgr\.exe|wsl|wt|wt\.exe|terminal|bash)\b/i,
    msg: '要打开的是命令行/系统工具',
  },
]

// 触发高危动作的按键组合
const RISKY_KEYS = [
  { id: 'confirm:key-alt-f4', re: /^alt\+f4$/, msg: 'Alt+F4 会关闭当前窗口' },
  { id: 'confirm:key-win-r', re: /^win(\+r|\+x|\+l)$/, msg: 'Win+R / Win+X / Win+L 会打开系统级界面或锁屏' },
  { id: 'confirm:key-ctrl-alt-del', re: /^ctrl\+(alt\+)?del$/, msg: 'Ctrl+Alt+Del 是系统级中断键' },
  { id: 'confirm:key-ctrl-shift-esc', re: /^ctrl\+shift\+esc$/, msg: '会打开任务管理器' },
]

function textOf(value) {
  if (value === undefined || value === null) return ''
  return String(value)
}

/**
 * @param {object} req  {op, text?, name?, ctrl?, keys?, app?, confirm?, ...}
 * @param {object} [ctx] 预留：{sessionRisky?: boolean}
 * @returns {{verdict:'allow'|'confirm'|'deny', reasons:{id:string,msg:string}[]}}
 */
export function classify(req = {}, _ctx = {}) {
  const op = textOf(req.op)
  const reasons = []

  // 1) 硬拒绝：检查所有「内容型」字段
  const haystacks = [req.text, req.name, req.keys, req.app, req.command].map(textOf).filter(Boolean)
  for (const rule of HARD_DENY) {
    if (haystacks.some((s) => rule.re.test(s))) reasons.push({ id: rule.id, msg: rule.msg })
  }
  if (reasons.length > 0) return { verdict: 'deny', reasons }

  // 2) 需要确认：按动作类型选择要检查的字段
  const checkValue = (value) => {
    const s = textOf(value)
    if (!s) return
    for (const rule of CONFIRM_RULES) {
      if (rule.re.test(s) && !reasons.some((r) => r.id === rule.id)) reasons.push({ id: rule.id, msg: rule.msg })
    }
  }

  if (op === 'type' || op === 'setValue' || op === 'fast:type') checkValue(req.text)
  if (op === 'key' || op === 'fast:key') {
    const k = textOf(req.keys).toLowerCase().replace(/\s+/g, '')
    for (const rule of RISKY_KEYS) if (rule.re.test(k)) reasons.push({ id: rule.id, msg: rule.msg })
    checkValue(req.keys)
  }
  if (op === 'open' || op === 'fast:open') checkValue(req.app)
  if (op === 'invoke' || op === 'click' || op === 'fast:invoke' || op === 'fast:click') {
    checkValue(req.name)
    checkValue(req.text)
  }
  if (op === 'scroll' || op === 'wait' || op === 'focus' || op === 'window') { /* 默认无风险 */ }
  if (op === 'type' || op === 'setValue') {
    // 往「发送/消息/邮件」类输入框里写字：即便内容本身无害，后续回车也可能外发
    checkValue(req.name)
  }

  if (reasons.length > 0) return { verdict: 'confirm', reasons }
  return { verdict: 'allow', reasons: [] }
}

/** 给模型的说明块：被拦下来时返回给它看的话术（要求它先问用户） */
export function describeBlock(verdict, reasons = []) {
  const list = reasons.map((r) => `- [${r.id}] ${r.msg}`).join('\n')
  if (verdict === 'deny') {
    return `🛑 本地安全闸已硬拒绝此操作（不可绕过）：\n${list}\n请改用更小的、可逆的步骤，或让用户手动完成。`
  }
  return `⚠️ 本地安全闸将此操作标记为「需要用户确认」：\n${list}\n\n未执行。请先把要做的具体动作和原因告诉用户并请求同意；用户明确同意后，再带上 confirm:true 重新调用。`
}