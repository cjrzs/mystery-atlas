import Taro from '@tarojs/taro'
import { currentUser } from './api'
import type { ReadingRecord, ReadingSettings } from './types'

const origin = API_ORIGIN.replace(/\/$/, '')
function key(guest = false) { return `ma:reading:${origin}:${guest ? 'guest' : currentUser()?.id || 'guest'}` }
export function history(guest = false): ReadingRecord[] {
  const stored = Taro.getStorageSync(key(guest))
  return Array.isArray(stored) ? stored : []
}
export function savedChapter(editionId: string, demo = false) {
  const id = `${demo ? 'demo:' : ''}${editionId}`
  const own = history().find(record => record.key === id)?.chapter || 1
  const guest = history(true).find(record => record.key === id)?.chapter || 1
  return Math.max(own, guest)
}
export function remember(record: ReadingRecord) {
  const records = history().filter(item => item.key !== record.key)
  Taro.setStorageSync(key(), [record, ...records].slice(0, 100))
}
export function settings(): ReadingSettings {
  return Taro.getStorageSync('ma:reader-settings') || { fontSize: 18, theme: 'sepia' }
}
export function saveSettings(value: ReadingSettings) { Taro.setStorageSync('ma:reader-settings', value) }
