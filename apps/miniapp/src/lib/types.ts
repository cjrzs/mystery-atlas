export type { ArchiveWork, LibraryItem, CurrentUser, ReaderBook, ReaderChapter, ReaderBlock, WorkbenchAnalysis, GraphNode, GraphEdge } from '../../../web/src/lib/api'

export type ReadingRecord = {
  key: string
  slug: string
  itemId?: string
  editionId: string
  title: string
  author: string
  chapter: number
  total: number
  updatedAt: number
  demo?: boolean
}

export type ReadingSettings = { fontSize: number; theme: 'light' | 'sepia' | 'dark' }
