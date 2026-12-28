import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chapterWithin, cookieFromResponse, errorMessage, visibleAnalysis } from '../src/lib/domain'
import { demoAnalysis } from '../src/lib/demo'

test('a first chapter snapshot does not disclose later characters, relationships or evidence', () => {
  const first = visibleAnalysis(demoAnalysis, 1)
  assert.deepEqual(first.graph.nodes.map(node => node.name), ['沈砚', '顾青禾'])
  assert.equal(first.graph.edges.length, 0)
  assert.deepEqual(first.evidence.map(item => item.title), ['干燥的信封'])
  assert.equal(demoAnalysis.graph.nodes.length, 3, 'the source remains unchanged for later chapters')
})
test('returning to an earlier chapter contracts the spoiler boundary', () => {
  assert.equal(visibleAnalysis(demoAnalysis, 3).evidence.length, 3)
  assert.equal(visibleAnalysis(demoAnalysis, 2).evidence.length, 2)
  assert.equal(visibleAnalysis(demoAnalysis, 1).evidence.length, 1)
})
test('restoring obsolete or invalid chapter numbers returns the first actual chapter', () => {
  assert.equal(chapterWithin(9, [{ number: 2 }, { number: 4 }]), 2)
  assert.equal(chapterWithin(NaN, [{ number: 2 }]), 2)
  assert.equal(chapterWithin(4, [{ number: 2 }, { number: 4 }]), 4)
})
test('native session transport supports cookies, case-insensitive headers and logout', () => {
  assert.equal(cookieFromResponse(['mystery_atlas_session=test-token; HttpOnly; Path=/'], {}), 'mystery_atlas_session=test-token')
  assert.equal(cookieFromResponse([], { 'Set-Cookie': 'mystery_atlas_session=another; Path=/' }), 'mystery_atlas_session=another')
  assert.equal(cookieFromResponse([], { 'set-cookie': 'mystery_atlas_session=; Max-Age=0' }), '')
  assert.equal(cookieFromResponse([], { 'set-cookie': 'unrelated=secret' }), undefined)
})
test('API validation messages are readable instead of object coercion', () => {
  assert.match(errorMessage({ detail: [{ loc: ['body', 'password'] }] }), /密码/)
  assert.equal(errorMessage({ detail: '邮箱或密码错误' }), '邮箱或密码错误')
})
