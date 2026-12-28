import { useEffect, useState } from 'react'
import Taro, { useDidShow } from '@tarojs/taro'
import { Button, Input, ScrollView, Text, View } from '@tarojs/components'
import { Action, Empty, Icon } from '../../components/ui'
import { refreshUser, request, signIn, signOut } from '../../lib/api'
import { history } from '../../lib/storage'
import type { ArchiveWork, CurrentUser, LibraryItem, ReadingRecord } from '../../lib/types'

type Tab = 'public' | 'private' | 'account'
export default function Home() {
  const [tab, setTab] = useState<Tab>('public')
  const [works, setWorks] = useState<ArchiveWork[]>([])
  const [library, setLibrary] = useState<LibraryItem[]>([])
  const [user, setUser] = useState<CurrentUser | null>(null)
  const [authReady, setAuthReady] = useState(false)
  const [records, setRecords] = useState<ReadingRecord[]>([])
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('全部')
  const [busy, setBusy] = useState(true)
  const [privateBusy, setPrivateBusy] = useState(false)
  const [error, setError] = useState('')
  const [privateError, setPrivateError] = useState('')
  const [revision, setRevision] = useState(0)
  const [register, setRegister] = useState(false)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [name, setName] = useState('')
  const [authBusy, setAuthBusy] = useState(false)
  const [authError, setAuthError] = useState('')

  useDidShow(() => { setRecords(history()); setRevision(value => value + 1) })
  useEffect(() => {
    let active = true
    refreshUser().then(next => { if (active) { setUser(next); setRecords(history()) } })
      .catch(() => { if (active) setAuthError('账户服务暂时不可用，公共档案仍可浏览') })
      .finally(() => { if (active) setAuthReady(true) })
    return () => { active = false }
  }, [])
  useEffect(() => {
    let active = true
    setBusy(true); setError('')
    request<ArchiveWork[]>('/works').then(data => { if (active) setWorks(data) })
      .catch(error => { if (active) setError(error.message) })
      .finally(() => { if (active) setBusy(false) })
    return () => { active = false }
  }, [revision])
  useEffect(() => {
    let active = true
    setLibrary([]); setPrivateError('')
    if (!user) { setPrivateBusy(false); return }
    setPrivateBusy(true)
    request<LibraryItem[]>('/library').then(data => { if (active) setLibrary(data) })
      .catch(error => { if (active) setPrivateError(error.message) })
      .finally(() => { if (active) setPrivateBusy(false) })
    return () => { active = false }
  }, [user, revision])

  const openBook = (slug: string, itemId?: string, editionId?: string, chapter?: number, demo = false) => {
    const params = `slug=${encodeURIComponent(slug)}${itemId ? `&item=${encodeURIComponent(itemId)}` : ''}${editionId ? `&edition=${encodeURIComponent(editionId)}` : ''}${chapter ? `&chapter=${chapter}` : ''}${demo ? '&demo=1' : ''}`
    void Taro.navigateTo({ url: `/pages/reader/index?${params}` })
  }
  const resume = (record: ReadingRecord) => openBook(record.slug, record.itemId, record.editionId, record.chapter, record.demo)
  const changeTab = (next: Tab) => { setTab(next); setQuery(''); setFilter('全部'); setAuthError('') }
  const tags = ['全部', ...new Set((tab === 'private' ? library : works).flatMap(item => item.tags))]
  const matches = (item: { title: string; author: string; tags: string[] }) =>
    `${item.title} ${item.author} ${item.tags.join(' ')}`.toLowerCase().includes(query.trim().toLowerCase()) && (filter === '全部' || item.tags.includes(filter))
  const recent = records[0]

  async function login() {
    if (authBusy) return
    if (!email.includes('@') || password.length < 8 || (register && !name.trim())) {
      setAuthError('请填写有效邮箱、至少 8 位密码' + (register ? '和昵称' : '')); return
    }
    setAuthBusy(true); setAuthError('')
    try {
      const next = await signIn(email, password, register ? name : undefined)
      setUser(next); setPassword(''); setRecords(history()); setTab('private')
    } catch (error) { setAuthError((error as Error).message) }
    finally { setAuthBusy(false) }
  }
  async function logout() {
    setAuthBusy(true); setAuthError('')
    try { await signOut(); setUser(null); setLibrary([]); setRecords(history()) }
    catch (error) { setAuthError((error as Error).message) }
    finally { setAuthBusy(false) }
  }

  return <View className='app-shell'>
    <View className='brand-row'><View className='brand-mark'><Icon name='bookWhite' size={23} /></View><View><Text className='brand-name'>谜案经纬</Text><Text className='brand-en'>MYSTERY ATLAS</Text></View><View className='edition-badge'>随身档案馆</View></View>
    {tab !== 'account' ? <>
      <View className='page-heading'><Text className='eyebrow'>{tab === 'public' ? 'THE MYSTERY ARCHIVE' : 'YOUR READING SPACE'}</Text><Text className='page-title'>{tab === 'public' ? '故事之中，线索之间。' : '私人档案'}</Text><Text className='subtitle'>{tab === 'public' ? '读原文，理人物，让每一条线索都有来处。' : '从上次停下的地方，继续你的推理。'}</Text></View>
      {tab === 'public' && <View className='safety-banner'><Icon name='shield' /><View><Text className='safety-title'>安心阅读，不被剧透</Text><Text className='small muted'>人物与线索，只展开到你读到的章节。</Text></View></View>}
      {recent && <Button className='continue-card' onClick={() => resume(recent)}><View className='continue-top'><Text className='eyebrow'>继续阅读{recent.demo ? ' · 演示' : ''}</Text><Icon name='chevron' /></View><Text className='continue-title'>{recent.title}</Text><View className='continue-bottom'><Text className='small muted'>上次读到第 {recent.chapter} 章 · 共 {recent.total} 章</Text><Text className='teal small'>接着读</Text></View><View className='progress-track'><View className='progress-fill' style={{ width: `${Math.min(100, Math.round(recent.chapter / Math.max(1, recent.total) * 100))}%` }} /></View></Button>}
      <View className='section-heading'><Text className='section-title'>{tab === 'public' ? '公共档案' : '我的藏书'}</Text><Text className='small muted'>{tab === 'public' ? `${works.length} 部作品` : user ? `${library.length} 个档案` : '本机阅读记录'}</Text></View>
      {(tab === 'public' || user) && <><View className='search-box'><Icon name='search' size={19} /><Input className='search-input' value={query} onInput={event => setQuery(event.detail.value)} placeholder='搜索书名、作者、标签' confirmType='search' /><Button className='search-clear' ariaLabel='清空搜索' onClick={() => setQuery('')} style={{ visibility: query ? 'visible' : 'hidden' }}><Icon name='close' size={16} /></Button></View><ScrollView className='filter-scroll' scrollX><View className='filter-row'>{tags.map(tag => <Button key={tag} className={`chip ${tag === filter ? 'selected' : ''}`} onClick={() => setFilter(tag)}>{tag}</Button>)}</View></ScrollView></>}
      {tab === 'public' ? busy ? <Empty title='正在打开档案馆…' /> : error ? <Empty title='档案馆暂时无法连接' detail={error} retry={() => setRevision(value => value + 1)} /> : works.filter(matches).length ? <View className='book-list'>{works.filter(matches).map((work, index) => <Button className='book-card' key={work.slug} onClick={() => openBook(work.slug)}><View className={`book-symbol tone-${index % 3}`}><Icon name='book' size={28} /><Text className='archive-number'>档案 {String(index + 1).padStart(2, '0')}</Text></View><View className='book-info'><Text className='book-title'>{work.title}</Text><Text className='book-author'>{work.author}</Text><View className='tag-row'>{work.tags.slice(0, 2).map(tag => <Text className='tag' key={tag}>{tag}</Text>)}</View><Text className='book-meta'>{work.people} 人物 · {work.clues} 线索 · {work.edition_count} 版本</Text></View><Icon name='chevron' size={17} /></Button>)}</View> : <Empty title={query || filter !== '全部' ? '没有找到匹配的档案' : '档案馆等待第一本书'} detail={query || filter !== '全部' ? '换个关键词或分类试试。' : '上传作品后，这里会展示公共档案。'} />
      : !authReady || privateBusy ? <Empty title='正在读取私人档案…' /> : !user ? <View className='login-prompt'><Icon name='lock' size={25} /><Text className='section-title'>让阅读进度，跟着你走</Text><Text className='muted small'>登录已有账号，查看私人藏书与云端阅读进度。</Text><Action onClick={() => changeTab('account')}>登录 / 注册</Action>{records.length > 0 && <View className='local-records'><Text className='muted small'>本机最近阅读</Text>{records.map(record => <Button className='plain-row' key={record.key} onClick={() => resume(record)}><Text>{record.title}</Text><Icon name='chevron' /></Button>)}</View>}</View>
      : privateError ? <Empty title='私人档案读取失败' detail={privateError} retry={() => setRevision(value => value + 1)} /> : library.filter(matches).length ? <View className='book-list'>{library.filter(matches).map(item => <Button className='private-card' key={item.id} onClick={() => openBook(item.work_slug || '', item.id, item.edition_id || undefined, item.current_chapter)}><View className='row-between'><Text className='tag'>{item.kind === 'private_upload' ? '仅自己可见' : '公共阅读记录'}</Text><Icon name='chevron' /></View><Text className='book-title'>{item.title}</Text><Text className='book-author'>{item.author}</Text><View className='continue-bottom'><Text className='small muted'>第 {item.current_chapter} 章</Text><Text className='small teal'>{Math.round(item.progress * 100)}%</Text></View><View className='progress-track'><View className='progress-fill' style={{ width: `${item.progress * 100}%` }} /></View></Button>)}</View> : <Empty title='这里还没有匹配的档案' detail='登录后阅读公共作品，会自动保存到私人档案。' />}
      <View className='archive-footnote'><Icon name='shield' size={14} /><Text>保持好奇，把真相留到最后。</Text></View>
    </> : <>
      <View className='page-heading'><Text className='eyebrow'>MY MYSTERY ATLAS</Text><Text className='page-title'>{user ? `你好，${user.display_name}` : '你的私人推理空间'}</Text><Text className='subtitle'>每一次阅读，都留下自己的经纬。</Text></View>
      {user ? <View className='account-card'><View className='account-heading'><View className='avatar'><Icon name='userActive' size={30} /></View><View><Text className='section-title'>{user.display_name}</Text><Text className='small muted'>{user.email}</Text></View></View><Button className='plain-row' onClick={() => changeTab('private')}><View className='inline'><Icon name='bookmarkActive' /><Text>私人档案</Text></View><Icon name='chevron' /></Button><Button className='plain-row' disabled={authBusy || undefined} onClick={() => void logout()}><View className='inline'><Icon name='logout' /><Text>退出登录</Text></View><Icon name='chevron' /></Button></View> : <View className='account-card'><View className='segmented'><Button className={!register ? 'active' : ''} onClick={() => { setRegister(false); setAuthError('') }}>登录</Button><Button className={register ? 'active' : ''} onClick={() => { setRegister(true); setAuthError('') }}>注册</Button></View>{register && <View className='form-field'><Text>昵称</Text><Input value={name} maxlength={120} onInput={e => setName(e.detail.value)} placeholder='怎么称呼你' /></View>}<View className='form-field'><Text>邮箱</Text><Input value={email} onInput={e => setEmail(e.detail.value)} placeholder='你的账号邮箱' /></View><View className='form-field'><Text>密码</Text><Input value={password} password maxlength={128} onInput={e => setPassword(e.detail.value)} placeholder='至少 8 位' onConfirm={() => void login()} /></View><Action loading={authBusy} onClick={() => void login()}>{register ? '创建账号' : '登录并同步'}</Action><Text className='form-note'>与网页版使用同一账号，阅读进度按版本保存。</Text></View>}
      {authError && <Text className='error-note'>{authError}</Text>}
      <View className='section-heading'><Text className='section-title'>先来体验一段推理</Text></View><Button className='demo-card' onClick={() => openBook('fogbound-post', undefined, undefined, undefined, true)}><View className='row-between'><Text className='tag'>原创演示 · 3 章</Text><Icon name='chevron' /></View><Text className='demo-title'>雾港来信</Text><Text className='small muted'>一封干燥的信，一只走快的表。<Text className='block'>试试阅读、人物关系和防剧透线索。</Text></Text></Button><View className='safety-banner account-tip'><Icon name='shield' /><Text className='small muted'>私人上传与档案维护可在网页版完成。小程序专注随身阅读与查阅线索。</Text></View>
    </>}
    <View className='bottom-tabs'>{([{ key: 'public', label: '档案馆', icon: 'book', active: 'book' }, { key: 'private', label: '私人档案', icon: 'bookmark', active: 'bookmarkActive' }, { key: 'account', label: '我的', icon: 'user', active: 'userActive' }] as const).map(item => <Button key={item.key} className={`bottom-tab ${tab === item.key ? 'active' : ''}`} ariaLabel={item.label} onClick={() => changeTab(item.key)}><Icon name={tab === item.key ? item.active : item.icon} size={22} /><Text>{item.label}</Text></Button>)}</View>
  </View>
}
