import { useEffect, useRef, useState } from 'react'
import Taro, { usePageScroll, useRouter } from '@tarojs/taro'
import { Button, Text, View } from '@tarojs/components'
import { Action, Empty, Icon, Sheet } from '../../components/ui'
import { RelationshipGraph } from '../../components/relationship-graph'
import { currentUser, refreshUser, request } from '../../lib/api'
import { chapterWithin, visibleAnalysis } from '../../lib/domain'
import { demoAnalysis, demoBook, demoChapter } from '../../lib/demo'
import { remember, savedChapter, saveSettings, settings } from '../../lib/storage'
import type { LibraryItem, ReaderBook, ReaderChapter, ReadingSettings, WorkbenchAnalysis } from '../../lib/types'

type Panel = 'text' | 'people' | 'clues'
type ReaderMode = 'normal' | 'immersive' | 'controls'
const fontSizes = [16, 18, 20, 22, 24, 28, 32, 36]

export default function Reader() {
  const { params } = useRouter()
  const demo = params.demo === '1'
  const slug = params.slug || ''
  const itemId = params.item
  const source = itemId ? `/library/${encodeURIComponent(itemId)}` : `/works/${encodeURIComponent(slug)}`
  const [book, setBook] = useState<ReaderBook | null>(null)
  const [chapter, setChapter] = useState(1)
  const [content, setContent] = useState<ReaderChapter | null>(null)
  const [analysis, setAnalysis] = useState<WorkbenchAnalysis | null>(null)
  const [panel, setPanel] = useState<Panel>('text')
  const [mode, setMode] = useState<ReaderMode>('normal')
  const immersive = mode !== 'normal'
  const [sheet, setSheet] = useState<'chapters' | 'settings' | null>(null)
  const [preferences, setPreferences] = useState<ReadingSettings>(settings)
  const [busy, setBusy] = useState(true)
  const [contentBusy, setContentBusy] = useState(true)
  const [analysisBusy, setAnalysisBusy] = useState(true)
  const [error, setError] = useState('')
  const [contentError, setContentError] = useState('')
  const [analysisError, setAnalysisError] = useState('')
  const [sync, setSync] = useState('进度保存在本机')
  const [expanded, setExpanded] = useState<string | null>(null)
  const [retry, setRetry] = useState(0)
  const cloudId = useRef<string | null>(null)
  const syncQueue = useRef(Promise.resolve())
  const scrollPositions = useRef<Record<Panel, number>>({ text: 0, people: 0, clues: 0 })
  const activePanel = useRef<Panel>('text')
  const restoringScroll = useRef(false)
  const headerHeight = useRef(0)
  const fontAnchor = useRef<{ id: string; top: number; fraction: number } | null>(null)
  usePageScroll(event => { if (!restoringScroll.current) scrollPositions.current[activePanel.current] = event.scrollTop })

  function toggleImmersion() {
    // Sticky tabs cover their own height, so only the book heading shifts the first visible line.
    function changeMode() {
      const top = scrollPositions.current.text
      const scrollTop = immersive ? (top ? top + headerHeight.current : 0) : Math.max(0, top - headerHeight.current)
      setMode(immersive ? 'normal' : 'immersive')
      void Taro.nextTick(() => { void Taro.pageScrollTo({ scrollTop, duration: 0 }) })
    }
    if (immersive) return changeMode()
    Taro.createSelectorQuery().select('.reader-heading').boundingClientRect().exec(([heading]) => {
      headerHeight.current = heading?.height || 0
      changeMode()
    })
  }

  function switchPanel(next: Panel) {
    if (next === activePanel.current) return
    restoringScroll.current = true
    activePanel.current = next
    setPanel(next); setExpanded(null)
    void Taro.nextTick(() => {
      void Taro.pageScrollTo({ scrollTop: scrollPositions.current[next], duration: 0 }).finally(() => { restoringScroll.current = false })
    })
  }

  useEffect(() => {
    let active = true
    setBusy(true); setError(''); setBook(null); cloudId.current = null
    async function load() {
      if (!demo) await refreshUser().catch(error => { if (itemId) throw error })
      const edition = params.edition ? `?edition_id=${encodeURIComponent(params.edition)}` : ''
      const next = demo ? demoBook : await request<ReaderBook>(`${source}/reader${edition}`)
      let cloudChapter = 1
      if (!demo && currentUser()) {
        try {
          if (itemId) {
            const library = await request<LibraryItem[]>('/library')
            cloudChapter = library.find(item => item.id === itemId)?.current_chapter || 1
            if (active) cloudId.current = itemId
          } else {
            const item = await request<LibraryItem>(`/library/public/${next.edition_id}`, 'POST')
            cloudChapter = item.current_chapter
            if (active) cloudId.current = item.id
          }
        } catch { if (active) setSync('暂未连接云端，进度保存在本机') }
      }
      if (!active) return
      const start = chapterWithin(Math.max(Number(params.chapter) || 1, savedChapter(next.edition_id, demo), cloudChapter), next.chapters)
      setChapter(start); setBook(next)
      void Taro.setNavigationBarTitle({ title: next.work_title })
    }
    void load().catch(error => { if (active) setError(error.message) }).finally(() => { if (active) setBusy(false) })
    return () => { active = false }
  }, [source, demo, params.edition, params.chapter, itemId, retry])

  useEffect(() => {
    if (!book) return
    let active = true
    setContentBusy(true); setContentError(''); setContent(null)
    const edition = `?edition_id=${encodeURIComponent(book.edition_id)}`
    const result = demo ? Promise.resolve(demoChapter(chapter)) : request<ReaderChapter>(`${source}/reader/chapters/${chapter}${edition}`)
    result.then(next => {
      if (!active) return
      setContent(next)
      remember({ key: `${demo ? 'demo:' : ''}${book.edition_id}`, slug, itemId, editionId: book.edition_id, title: book.work_title,
        author: book.author, chapter, total: book.chapters.length, updatedAt: Date.now(), demo })
      const id = cloudId.current
      if (id && !demo) {
        setSync('正在同步阅读进度…')
        // Serialize updates so a slow previous chapter cannot overwrite a later one.
        syncQueue.current = syncQueue.current.catch(() => undefined).then(async () => {
          await request(`/library/${id}/progress`, 'PATCH', { current_chapter: chapter, progress: (book.chapters.findIndex(item => item.number === chapter) + 1) / Math.max(1, book.chapters.length) })
        }).then(() => { if (active) setSync('阅读进度已同步') }).catch(() => { if (active) setSync('同步失败，已保存在本机') })
      }
    }).catch(error => { if (active) setContentError(error.message) }).finally(() => { if (active) setContentBusy(false) })
    return () => { active = false }
  }, [book, chapter, demo, source, slug, itemId])

  useEffect(() => {
    if (!book) return
    let active = true
    setAnalysis(null); setAnalysisBusy(true); setAnalysisError(''); setExpanded(null)
    const result = demo ? Promise.resolve(demoAnalysis) : request<WorkbenchAnalysis>(`${source}/analysis?through_chapter=${Math.min(chapter, 999)}`)
    result.then(next => { if (active) setAnalysis(visibleAnalysis(next, chapter)) })
      .catch(error => { if (active) setAnalysisError(error.message) })
      .finally(() => { if (active) setAnalysisBusy(false) })
    return () => { active = false }
  }, [book, chapter, demo, source])

  async function jump(number: number) {
    if (!book || !book.chapters.some(item => item.number === number)) return
    if (number > chapter + 1) {
      const confirmation = await Taro.showModal({ title: '跳到后续章节？', content: `将打开第 ${number} 章，并同步展开截至这一章的人物与线索。可能包含你还没有读到的内容。`, confirmText: '继续阅读', confirmColor: '#087e6d' })
      if (!confirmation.confirm) return
    }
    scrollPositions.current = { text: 0, people: 0, clues: 0 }
    setChapter(number); setSheet(null); setExpanded(null)
    if (immersive) setMode('immersive')
    void Taro.pageScrollTo({ scrollTop: 0, duration: 0 })
  }
  function updateSettings(next: Partial<ReadingSettings>) { const value = { ...preferences, ...next }; setPreferences(value); saveSettings(value) }
  function changeFontSize(fontSize: number) {
    if (fontSize === preferences.fontSize) return
    if (panel !== 'text' || !scrollPositions.current.text) return updateSettings({ fontSize })

    // Keep the visible paragraph in place even when the number of lines changes.
    const query = Taro.createSelectorQuery()
    query.selectAll('.reader-block').boundingClientRect()
    query.select('.reader-quick-nav').boundingClientRect()
    query.exec(([blocks, nav]) => {
      const top = nav?.bottom || 0
      const block = blocks?.find((item: Taro.NodesRef.BoundingClientRectCallbackResult) => item.bottom > top)
      fontAnchor.current = block?.id && block.height
        ? { id: block.id, top, fraction: (top - block.top) / block.height }
        : null
      updateSettings({ fontSize })
    })
  }

  // Wait for React to commit the new font size before measuring the paragraph again.
  useEffect(() => {
    const anchor = fontAnchor.current
    if (!anchor) return
    fontAnchor.current = null
    const restore = () => {
      const query = Taro.createSelectorQuery()
      query.select('.reader-shell').boundingClientRect()
      query.select('#' + anchor.id).boundingClientRect()
      query.exec(([shell, resized]) => {
        if (!shell || !resized) return
        const scrollTop = resized.top - shell.top + resized.height * anchor.fraction - anchor.top
        void Taro.pageScrollTo({ scrollTop: Math.max(0, scrollTop), duration: 0 })
      })
    }
    // H5 selector queries already schedule their own nextTick.
    if (process.env.TARO_ENV === 'h5') restore()
    else void Taro.nextTick(restore)
  }, [preferences.fontSize])

  function back() { if (Taro.getCurrentPages().length > 1) void Taro.navigateBack(); else void Taro.reLaunch({ url: '/pages/home/index' }) }
  const position = book?.chapters.findIndex(item => item.number === chapter) ?? 0
  const visible = analysis?.through_chapter === chapter ? analysis : null
  const nodes = visible?.graph.nodes || []

  const showControls = mode === 'controls' || (immersive && !content)
  return <View className={`app-shell reader-shell theme-${preferences.theme} ${panel === 'text' ? 'reading-text' : ''} ${immersive ? 'reader-immersive' : ''}`}>
    {!immersive && <View className='reader-heading'><Button className='icon-button' ariaLabel='返回档案馆' onClick={back}><Icon name='back' /></Button><View className='reader-identity'><Text className='reader-book-title'>{book?.work_title || '阅读档案'}</Text><Text className='small muted'>{demo ? '原创演示 · ' : ''}{book?.edition_title || '正在准备档案'}</Text></View><Button className='icon-button' ariaLabel='阅读设置' onClick={() => setSheet('settings')}><Icon name='settings' /></Button></View>}
    {showControls && <View className='immersive-toolbar'>
      <Button className='immersion-toggle' onClick={toggleImmersion}>退出沉浸</Button>
      <Text className='reader-book-title'>{book?.work_title}</Text>
      <Button className='icon-button' ariaLabel='阅读设置' onClick={() => setSheet('settings')}><Icon name='settings' /></Button>
    </View>}
    {immersive && <Text className='immersion-hint'>轻点正文显示工具栏</Text>}
    {busy ? <Empty title='正在打开这本书…' /> : error ? <Empty title='暂时无法打开档案' detail={error} retry={() => setRetry(value => value + 1)} /> : book && <>
      {!immersive && <View className='reader-quick-nav'>
        <View className='reader-safety'>
          <Icon name='shield' size={16} /><Text>防剧透已开启</Text><Text className='safety-boundary'>截至第 {chapter} 章</Text>
          {panel === 'text' && <Button className='immersion-toggle' onClick={toggleImmersion}>沉浸阅读</Button>}
        </View>
        <View className='reader-tabs'>{([{ key: 'text', label: '正文', icon: 'book' }, { key: 'people', label: '关系图', icon: 'relation' }, { key: 'clues', label: '线索', icon: 'clue' }] as const).map(item => <Button className={panel === item.key ? 'active' : ''} key={item.key} ariaLabel={`${item.label}${panel === item.key ? '，当前页面' : ''}`} onClick={() => switchPanel(item.key)}><Icon name={item.icon} size={17} /><Text>{item.label}</Text></Button>)}</View>
      </View>}
      {panel === 'text' ? <>
        {contentBusy || content?.number !== chapter ? contentError ? <Empty title='这一章加载失败' detail={contentError} retry={() => setRetry(value => value + 1)} /> : <Empty title='正在翻开下一页…' /> : <View
          className={preferences.fontSize >= 24 ? 'reader-content large-text' : 'reader-content'}
          style={{ fontSize: `${preferences.fontSize}px` }}
          onClick={() => { if (immersive) setMode(mode === 'controls' ? 'immersive' : 'controls') }}
        >
          <Text className='eyebrow'>CHAPTER {String(chapter).padStart(2, '0')}</Text>
          <Text className='chapter-title'>{content.title}</Text>
          <Text className='chapter-byline'>{book.author}</Text>
          <View className='chapter-body'>
            {(content.blocks?.length ? content.blocks : content.text.split(/\n\s*\n/).map(text => ({ type: 'paragraph', text }))).map((block, index) => {
              if (block.type === 'divider' || block.type === 'pagebreak') return <View key={index} className='text-divider' />
              if (block.type === 'figure') return <Text key={index} className='figure-caption'>{block.text || ('alt' in block ? String(block.alt || '原文插图') : '原文插图')}</Text>
              return <Text selectable id={`paragraph-${index}`} key={index} className={`reader-block block-${block.type} ${book.language.startsWith('en') ? 'no-indent' : ''}`}>{block.text}</Text>
            })}
          </View>
          <View className='chapter-end' onClick={event => event.stopPropagation()}>
            {immersive ? position < book.chapters.length - 1
              ? <Action secondary onClick={() => void jump(book.chapters[position + 1].number)}>下一章</Action>
              : <Action secondary onClick={toggleImmersion}>已读完 · 退出沉浸</Action>
              : <>
                <Text className='small muted'>本章结束 · {sync}</Text>
                <Action secondary onClick={() => switchPanel('people')}>看看人物关系图</Action>
                <Button className='text-link' onClick={() => switchPanel('clues')}>查看这一章的线索</Button>
              </>}
          </View>
        </View>}
      </> : <View className='analysis-content'>
        {panel === 'clues' && <View className='section-heading'><View><Text className='section-title'>已知线索</Text><Text className='small muted block'>只看眼前的事实，让推理慢慢发生。</Text></View><Text className='count-badge'>{visible?.evidence.length || 0}</Text></View>}
        {analysisBusy || !visible ? analysisError ? <Empty title='分析暂时无法读取' detail={analysisError} retry={() => setRetry(value => value + 1)} /> : <Empty title='正在整理档案…' /> : panel === 'people' ? nodes.length ? <RelationshipGraph key={`${book.edition_id}:${chapter}`} nodes={nodes} edges={visible.graph.edges} chapter={chapter} /> : <Empty title='人物尚未出场' detail={visible.progress < 100 ? '分析仍在进行，稍后可重新查看。' : '读下去，人物档案会随章节展开。'} /> : visible.evidence.length ? visible.evidence.map((item, index) => <View className='evidence-card' key={item.id}><Button className='evidence-summary' onClick={() => setExpanded(expanded === item.id ? null : item.id)}><View className='row-between'><Text className='eyebrow'>CLUE {String(index + 1).padStart(2, '0')}</Text><Text className={`evidence-state ${item.status === 'confirmed' ? '' : 'uncertain'}`}>{item.status === 'confirmed' ? '已确认' : item.status === 'disputed' ? '存疑' : '待核对'}</Text></View><Text className='evidence-title'>{item.title}</Text><Text className='evidence-description'>{item.summary}</Text><View className='row-between'><Text className='small muted'>出现于第 {item.first_chapter} 章</Text><Text className='small teal'>{expanded === item.id ? '收起证据' : '查看证据'}</Text></View></Button>{expanded === item.id && <View className='evidence-detail'><Text className='small muted'>原文证据</Text><Text selectable className='evidence-quote'>{item.excerpt || '暂未提供原文摘录。'}</Text><Button className='text-link' onClick={() => { switchPanel('text'); void jump(item.first_chapter) }}>回到这一章</Button></View>}</View>) : <Empty title='线索还在路上' detail={visible.progress < 100 ? '分析仍在进行，你可以先继续阅读。' : '继续阅读后，再来看看新发现。'} />}
        <View className='analysis-note'><Icon name='shield' size={15} /><Text>后续章节的信息已隐藏。AI 分析仅供辅助，请以原文为准。</Text></View>
      </View>}
      {(!immersive || showControls) && <View className='reader-bottom'><Button className='reader-nav-button' disabled={position <= 0 || contentBusy || undefined} onClick={() => void jump(book.chapters[position - 1].number)}>上一章</Button><Button className='directory-button' onClick={() => setSheet('chapters')}><Icon name='list' size={19} /><Text>目录</Text><Text className='small muted'>{position + 1}/{book.chapters.length}</Text></Button><Button className='reader-nav-button next' disabled={position >= book.chapters.length - 1 || contentBusy || undefined} onClick={() => void jump(book.chapters[position + 1].number)}>下一章</Button></View>}
    </>}
    {sheet === 'chapters' && book && <Sheet scrollable title='章节目录' onClose={() => setSheet(null)}><View className='directory-note'><Icon name='shield' size={17} /><Text>未读章节标题已隐藏，跳读前会再次提醒。</Text></View>{book.chapters.map(item => <Button key={item.number} className={`chapter-row ${chapter === item.number ? 'active' : ''}`} onClick={() => void jump(item.number)}><Text className='chapter-number'>{String(item.number).padStart(2, '0')}</Text><Text className='flex-one'>{item.number > chapter ? '未读章节' : item.title}</Text><Text className='small muted'>{item.number === chapter ? '在读' : item.number > chapter ? '未读' : ''}</Text></Button>)}</Sheet>}
    {sheet === 'settings' && <Sheet title='阅读设置' onClose={() => setSheet(null)}>
      <Text className='field-label'>文字大小 · {preferences.fontSize}px</Text>
      <View className='setting-options font-options'>{fontSizes.map(size => (
        <Button className={preferences.fontSize === size ? 'selected' : ''} key={size} onClick={() => changeFontSize(size)}>{size}</Button>
      ))}</View>
      <Text className='field-label'>阅读主题</Text><View className='setting-options'>{([{ key: 'light', label: '明亮' }, { key: 'sepia', label: '纸张' }, { key: 'dark', label: '夜间' }] as const).map(theme => <Button className={`theme-choice ${preferences.theme === theme.key ? 'selected' : ''}`} key={theme.key} onClick={() => updateSettings({ theme: theme.key })}>{theme.label}</Button>)}</View><Text className='small muted'>设置会保存在当前设备，下次阅读时自动应用。</Text>
    </Sheet>}
  </View>
}
