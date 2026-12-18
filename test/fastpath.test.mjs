import test from 'node:test'
import assert from 'node:assert/strict'
import { parseFast } from '../lib/fastpath.js'

test('滚动指令解析', () => {
  assert.deepEqual(parseFast('向下滚动').spec, { op: 'scroll', dir: 'down', amount: 3 })
  assert.deepEqual(parseFast('scroll down 5').spec, { op: 'scroll', dir: 'down', amount: 5 })
  assert.deepEqual(parseFast('向上滚动').spec, { op: 'scroll', dir: 'up', amount: 3 })
})

test('点击编号', () => {
  assert.deepEqual(parseFast('点击 3').spec, { op: 'invoke', ref: 'e3' })
  assert.deepEqual(parseFast('点第三个').spec, { op: 'invoke', ref: 'e3' })
  assert.deepEqual(parseFast('click 12').spec, { op: 'invoke', ref: 'e12' })
})

test('按键 / 打开 / 输入 / 窗口', () => {
  assert.deepEqual(parseFast('按 ctrl+s').spec, { op: 'key', keys: 'ctrl+s' })
  assert.deepEqual(parseFast('打开 notepad').spec, { op: 'open', app: 'notepad' })
  assert.deepEqual(parseFast('输入 你好，世界').spec, { op: 'type', text: '你好，世界' })
  assert.deepEqual(parseFast('最大化窗口').spec, { op: 'window', mode: 'maximize' })
  assert.equal(parseFast('列出窗口').spec.op, 'list')
})

test('非确定性指令不命中', () => {
  assert.equal(parseFast('帮我把周报整理成表格').matched, false)
  assert.equal(parseFast('').matched, false)
})