import test from 'node:test'
import assert from 'node:assert/strict'
import { classify } from '../lib/safety.js'

test('普通无害动作直接放行', () => {
  assert.equal(classify({ op: 'scroll', dir: 'down' }).verdict, 'allow')
  assert.equal(classify({ op: 'click', name: '保存' }).verdict, 'allow')
  assert.equal(classify({ op: 'type', text: 'hello world' }).verdict, 'allow')
  assert.equal(classify({ op: 'key', keys: 'ctrl+s' }).verdict, 'allow')
})

test('删除/发送/支付/密码 需要用户确认', () => {
  assert.equal(classify({ op: 'invoke', name: '删除' }).verdict, 'confirm')
  assert.equal(classify({ op: 'invoke', name: '发送' }).verdict, 'confirm')
  assert.equal(classify({ op: 'type', text: '我的密码是 abc' }).verdict, 'confirm')
  assert.equal(classify({ op: 'type', name: '收件人', text: 'a@b.com' }).verdict, 'allow')
  assert.equal(classify({ op: 'click', name: '确认付款' }).verdict, 'confirm')
})

test('危险快捷键与命令行需要确认', () => {
  assert.equal(classify({ op: 'key', keys: 'win+r' }).verdict, 'confirm')
  assert.equal(classify({ op: 'key', keys: 'alt+f4' }).verdict, 'confirm')
  assert.equal(classify({ op: 'open', app: 'cmd.exe' }).verdict, 'confirm')
  assert.equal(classify({ op: 'open', app: 'notepad.exe' }).verdict, 'allow')
})

test('磁盘/注册表级破坏被硬拒绝（即使 confirm 也不放行）', () => {
  const r1 = classify({ op: 'type', text: 'format c:', confirm: true })
  assert.equal(r1.verdict, 'deny')
  const r2 = classify({ op: 'type', text: 'reg add HKLM\\Software\\X', confirm: true })
  assert.equal(r2.verdict, 'deny')
  const r3 = classify({ op: 'setValue', text: '格式化 C 盘', confirm: true })
  assert.equal(r3.verdict, 'deny')
})

test('一个动作命中多条规则时全部列出', () => {
  const r = classify({ op: 'invoke', name: '删除并发送' })
  assert.equal(r.verdict, 'confirm')
  assert.ok(r.reasons.length >= 2)
})