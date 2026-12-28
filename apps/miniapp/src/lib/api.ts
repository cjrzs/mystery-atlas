import Taro from '@tarojs/taro'
import { cookieFromResponse, errorMessage } from './domain'
import type { CurrentUser } from './types'

const NATIVE = process.env.TARO_ENV !== 'h5'
const ORIGIN = API_ORIGIN.replace(/\/$/, '')
const COOKIE_KEY = `ma:session:${ORIGIN}`
const USER_KEY = `ma:user:${ORIGIN}`

export class ApiError extends Error {
  constructor(message: string, public status: number) { super(message) }
}

export function currentUser(): CurrentUser | null { return Taro.getStorageSync(USER_KEY) || null }
export function saveUser(user: CurrentUser | null) {
  if (user) Taro.setStorageSync(USER_KEY, user)
  else { Taro.removeStorageSync(USER_KEY); Taro.removeStorageSync(COOKIE_KEY) }
}

export async function request<T>(path: string, method: 'GET' | 'POST' | 'PATCH' = 'GET', data?: object): Promise<T> {
  let response: Taro.request.SuccessCallbackResult<unknown>
  try {
    const cookie = NATIVE ? Taro.getStorageSync(COOKIE_KEY) : ''
    response = await Taro.request({
      url: `${NATIVE ? ORIGIN : ''}/api/v1${path}`,
      method,
      data,
      timeout: 15000,
      header: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
      credentials: 'include',
    })
  } catch { throw new ApiError('连接失败，请检查网络后重试', 0) }
  if (NATIVE) {
    const cookie = cookieFromResponse(response.cookies || [], response.header || {})
    if (cookie !== undefined) Taro.setStorageSync(COOKIE_KEY, cookie)
  }
  if (response.statusCode < 200 || response.statusCode >= 300) {
    if (response.statusCode === 401) saveUser(null)
    throw new ApiError(errorMessage(response.data), response.statusCode)
  }
  return response.data as T
}

export async function refreshUser() {
  try { const user = await request<CurrentUser>('/auth/me'); saveUser(user); return user }
  catch (error) {
    if (error instanceof ApiError && error.status === 401) return null
    throw error
  }
}

export async function signIn(email: string, password: string, name?: string) {
  const user = await request<CurrentUser>(name === undefined ? '/auth/login' : '/auth/register', 'POST', {
    email: email.trim(), password, ...(name === undefined ? {} : { display_name: name.trim() }),
  })
  saveUser(user)
  return user
}

export async function signOut() { await request('/auth/logout', 'POST'); saveUser(null) }
