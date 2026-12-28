import { Button, Image, ScrollView, Text, View } from '@tarojs/components'
import type { PropsWithChildren } from 'react'
import book from '../assets/book-open-teal.png'
import bookWhite from '../assets/book-open-white.png'
import search from '../assets/search-muted.png'
import shield from '../assets/shield-check-teal.png'
import chevron from '../assets/chevron-right-muted.png'
import user from '../assets/user-round-muted.png'
import userActive from '../assets/user-round-teal.png'
import back from '../assets/arrow-left-ink.png'
import notes from '../assets/notebook-pen-teal.png'
import people from '../assets/users-round-teal.png'
import relation from '../assets/network-teal.png'
import list from '../assets/list-ink.png'
import settings from '../assets/settings-2-ink.png'
import clue from '../assets/lightbulb-teal.png'
import close from '../assets/x-ink.png'
import bookmark from '../assets/bookmark-muted.png'
import bookmarkActive from '../assets/bookmark-teal.png'
import logout from '../assets/log-out-muted.png'
import refresh from '../assets/refresh-cw-teal.png'
import arrow from '../assets/arrow-right-white.png'
import lock from '../assets/lock-keyhole-teal.png'

const icons = { book, bookWhite, search, shield, chevron, user, userActive, back, notes, people, relation, list, settings, clue, close, bookmark, bookmarkActive, logout, refresh, arrow, lock }
export function Icon({ name, size = 20 }: { name: keyof typeof icons; size?: number }) {
  return <Image className='icon' src={icons[name]} style={{ width: `${size}px`, height: `${size}px` }} mode='aspectFit' ariaHidden />
}
export function Action({ children, onClick, secondary = false, disabled = false, loading = false }: PropsWithChildren<{ onClick: () => void; secondary?: boolean; disabled?: boolean; loading?: boolean }>) {
  return <Button className={`action ${secondary ? 'secondary' : ''}`} onClick={onClick} disabled={disabled || loading || undefined} loading={loading}>{children}</Button>
}
export function Empty({ title, detail, retry }: { title: string; detail?: string; retry?: () => void }) {
  return <View className='empty'><View className='empty-symbol'><Icon name='book' size={30} /></View><Text className='empty-title'>{title}</Text>{detail && <Text className='muted empty-detail'>{detail}</Text>}{retry && <Action secondary onClick={retry}>重新加载</Action>}</View>
}
export function Sheet({ title, onClose, children, scrollable = false }: PropsWithChildren<{ title: string; onClose: () => void; scrollable?: boolean }>) {
  return <View className='sheet-mask' onClick={onClose}><View className='sheet' onClick={event => event.stopPropagation()}><View className='sheet-head'><Text className='section-title'>{title}</Text><Button className='icon-button' ariaLabel='关闭' onClick={onClose}><Icon name='close' /></Button></View>{scrollable ? <ScrollView scrollY className='sheet-body sheet-scroll-body'>{children}</ScrollView> : <View className='sheet-body'>{children}</View>}</View></View>
}
