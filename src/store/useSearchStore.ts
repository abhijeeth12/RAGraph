import { create } from 'zustand'
import type {
  Thread,
  Message,
  Source,
  RetrievedImage,
  FocusMode,
  CitationEntry,
  DocumentInfo,
  Notebook,
  AppView,
} from '@/lib/types'
import { ENABLE_IMAGES } from '@/lib/config'
import { generateId } from '@/lib/utils'
import {
  listNotebooks,
  createNotebook as createNotebookApi,
  ensureNotebookPersisted,
  deleteNotebook as deleteNotebookApi,
  updateNotebook as updateNotebookApi,
  listDocuments,
  listConversations,
  createConversation,
  deleteConversation,
  saveMessage,
  logout as logoutApi,
} from '@/lib/api'
import {
  getStoredAuth,
  parseCurrentRoute,
  getLastActiveNotebookId,
  setLastActiveNotebookId,
  getLastActiveThreadId,
  setLastActiveThreadId,
  getPersistedDocSelection,
  setPersistedDocSelection,
  clearUserWorkState,
  getPendingAuthDestination,
  setPendingAuthDestination as persistPendingAuthDestination,
} from '@/lib/routing'

interface AuthUser {
  user_id: string
  email: string
}

// Compute synchronous initial state from local storage & current URL
const initialAuth = typeof window !== 'undefined' ? getStoredAuth() : null
const initialRoute = typeof window !== 'undefined' ? parseCurrentRoute() : null

const initialView: AppView =
  initialRoute?.view === 'dashboard' || initialRoute?.view === 'workspace'
    ? initialAuth
      ? initialRoute.view
      : 'landing'
    : 'landing'
const initialNotebookId: string | null =
  initialAuth ? (initialRoute?.notebookId || getLastActiveNotebookId()) : null
const initialThreadId: string | null =
  initialAuth && initialNotebookId ? (initialRoute?.threadId || getLastActiveThreadId(initialNotebookId)) : null
const initialPendingDest: string | null =
  typeof window !== 'undefined' ? getPendingAuthDestination() : null

// Tracks in-flight conversation-persist requests so repeated calls (double
// submits, effects, retries) share a single POST /api/conversations/ request
// instead of racing to create the same id twice.
const _conversationPersistInFlight = new Map<string, Promise<boolean>>()
let _activeNotebookRequestToken = 0

export interface DocumentProcessingInfo {
  filename: string
  status: string
  startedAt: Date
}

export interface SearchState {
  // Navigation / View State
  currentView: AppView
  setAppView: (view: AppView) => void

  // Auth
  user: AuthUser | null
  token: string | null
  session_id: string

  isAuthLoading: boolean
  documentProcessingState: Record<string, DocumentProcessingInfo>

  isUploading: boolean
  uploadPct: number

  // Notebooks
  notebooks: Notebook[]
  isNotebooksLoading: boolean
  isWorkspaceLoading: boolean
  notebooksError: string | null
  setNotebooksError: (error: string | null) => void
  pendingAuthDestination: string | null
  setPendingAuthDestination: (dest: string | null) => void
  authModalOpen: boolean
  setAuthModalOpen: (open: boolean) => void
  activeNotebookId: string | null
  setActiveNotebookId: (id: string | null) => Promise<void>
  createNotebook: (title: string, description?: string, focus?: FocusMode) => Promise<Notebook>
  ensureNotebookId: (id: string | null) => Promise<string | null>
  ensureActiveNotebookId: () => Promise<string | null>
  deleteNotebook: (id: string) => Promise<void>
  renameNotebook: (id: string, newTitle: string) => Promise<void>
  loadNotebooks: () => Promise<void>

  // Threads & Active Chat
  currentThreadId: string | null
  threads: Thread[]
  isLoading: boolean
  isStreaming: boolean
  streamText: string
  _targetStreamText: string
  _typingInterval: ReturnType<typeof setInterval> | null
  abortController: AbortController | null

  notebookTheme: 'light' | 'dark'
  setNotebookTheme: (theme: 'light' | 'dark') => void
  toggleNotebookTheme: () => void

  model: string
  focus: FocusMode
  sidebarOpen: boolean
  useHyde: boolean
  useDualPath: boolean
  backendOnline: boolean

  documents: DocumentInfo[]
  selectedDocuments: Record<string, boolean>

  _currentSources: Source[]
  _currentImages: RetrievedImage[]
  _currentCitations: Record<string, CitationEntry>

  // Auth actions
  refreshToken: string | null
  setUser: (user: AuthUser | null, token: string | null, refreshToken?: string | null) => void
  setAuthLoading: (loading: boolean) => void
  logout: () => void
  getOwnerId: () => string

  setSessionId: (id: string) => void
  setModel: (m: string) => void
  setFocus: (f: FocusMode) => void
  setUseHyde: (v: boolean) => void
  setUseDualPath: (v: boolean) => void
  toggleSidebar: () => void
  setSidebarOpen: (v: boolean) => void
  setBackendOnline: (v: boolean) => void
  setDocuments: (docs: DocumentInfo[]) => void
  toggleDocumentSelection: (docId: string) => void
  selectAllDocuments: (docIds: string[], select: boolean) => void
  clearDocumentSelection: () => void
  setUploading: (v: boolean) => void
  setUploadPct: (v: number) => void

  addProcessingDoc: (docId: string, info: DocumentProcessingInfo) => void
  removeProcessingDoc: (docId: string) => void
  updateProcessingDoc: (docId: string, status: string) => void

  startStream: () => AbortController
  appendStream: (delta: string) => void
  endStream: (
    sources: Source[],
    images: RetrievedImage[],
    related: string[],
    citations: Record<string, CitationEntry>,
    meta?: Record<string, unknown>
  ) => void
  cancelStream: () => void

  setSources: (s: Source[]) => void
  setImages: (i: RetrievedImage[]) => void
  setCitations: (c: Record<string, CitationEntry>) => void

  createThread: (query: string) => Thread
  ensureConversationPersisted: (threadId: string) => Promise<boolean>
  addUserMessage: (threadId: string, content: string) => void
  getCurrentThread: () => Thread | null
  deleteThread: (id: string) => void
  clearAll: () => void
  setCurrentThreadId: (id: string | null) => void
  setThreads: (threads: Thread[]) => void
  updateThread: (id: string, thread: Partial<Thread>) => void
}

export const useSearchStore = create<SearchState>()((set, get) => ({
  // View mode
  currentView: initialView,
  setAppView: (currentView) => set({ currentView }),

  user: initialAuth?.user ?? null,
  token: initialAuth?.token ?? null,
  refreshToken: initialAuth?.refreshToken ?? null,
  session_id: typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : 'guest-session-' + Date.now(),
  isAuthLoading: false,
  documentProcessingState: {},
  isUploading: false,
  uploadPct: 0,

  // Notebooks - never populate dummy data; load strictly for authenticated user
  notebooks: [],
  isNotebooksLoading: false,
  isWorkspaceLoading: false,
  notebooksError: null,
  setNotebooksError: (notebooksError) => set({ notebooksError }),
  pendingAuthDestination: initialPendingDest,
  setPendingAuthDestination: (pendingAuthDestination) => {
    persistPendingAuthDestination(pendingAuthDestination)
    set({ pendingAuthDestination })
  },
  authModalOpen: false,
  setAuthModalOpen: (authModalOpen) => set({ authModalOpen }),
  activeNotebookId: initialNotebookId,

  setActiveNotebookId: async (id) => {
    const reqToken = ++_activeNotebookRequestToken

    if (!id || !get().user) {
      setLastActiveNotebookId(null)
      set({
        activeNotebookId: null,
        currentThreadId: null,
        isWorkspaceLoading: false,
        streamText: '',
        _targetStreamText: '',
        isLoading: false,
        isStreaming: false,
        documents: [],
        selectedDocuments: {},
        threads: [],
      })
      return
    }

    setLastActiveNotebookId(id)

    // Pre-populate documents from notebook cache if available to avoid jarring empty flash
    const cachedNb = get().notebooks.find((n) => n.id === id)
    const cachedDocs: DocumentInfo[] = cachedNb?.documents || []
    const savedSel = getPersistedDocSelection(id)
    const preSel: Record<string, boolean> = {}
    cachedDocs.forEach((d) => {
      preSel[d.doc_id] = savedSel && typeof savedSel[d.doc_id] === 'boolean' ? savedSel[d.doc_id] : true
    })

    // 1. Immediately isolate state for this notebook and mark workspace loading
    set({
      activeNotebookId: id,
      currentThreadId: null,
      isWorkspaceLoading: true,
      streamText: '',
      _targetStreamText: '',
      isLoading: false,
      isStreaming: false,
      documents: cachedDocs,
      selectedDocuments: preSel,
      threads: [],
    })

    // 2. Independent retrieval strictly for this notebook from the persistent database
    try {
      const [docsData, convsData] = await Promise.all([
        listDocuments(id),
        listConversations(id),
      ])

      // Ignore stale responses if the user navigated to another notebook or back to dashboard
      if (reqToken !== _activeNotebookRequestToken) return

      const fetchedDocs: DocumentInfo[] = docsData?.documents || []
      const latestSavedSel = getPersistedDocSelection(id)
      const sel: Record<string, boolean> = {}
      fetchedDocs.forEach((d) => {
        sel[d.doc_id] = latestSavedSel && typeof latestSavedSel[d.doc_id] === 'boolean' ? latestSavedSel[d.doc_id] : true
      })

      const fetchedThreads: Thread[] = (convsData || []).map((c: any) => ({
        id: c.id,
        notebook_id: id,
        title: c.title || 'Conversation',
        messages: (c.messages || []).map((m: any, i: number) => ({
          id: m.id || `msg-${i}`,
          role: m.role,
          content: m.content,
          sources: typeof m.sources_json === 'string' ? JSON.parse(m.sources_json || '[]') : m.sources || [],
          images: ENABLE_IMAGES
            ? typeof m.images_json === 'string'
              ? JSON.parse(m.images_json || '[]')
              : m.images || []
            : [],
          citation_map: typeof m.citations_json === 'string' ? JSON.parse(m.citations_json || '{}') : m.citations || m.citation_map || {},
          related_questions: typeof m.related_json === 'string' ? JSON.parse(m.related_json || '[]') : m.related || m.related_questions || [],
          meta: typeof m.meta_json === 'string' ? JSON.parse(m.meta_json || '{}') : m.meta || {},
          timestamp: new Date(m.created_at || Date.now()),
        })),
        createdAt: new Date(c.created_at || Date.now()),
        updatedAt: new Date(c.updated_at || Date.now()),
        model: c.model || 'openrouter/free',
        focus: c.focus || 'all',
        persisted: true,
      }))

      // Restore active conversation: prioritize explicitly requested threadId from route/history, then last active thread
      const lastThread = getLastActiveThreadId(id)
      const threadToActivate =
        fetchedThreads.find((t) => t.id === get().currentThreadId) ||
        fetchedThreads.find((t) => t.id === lastThread) ||
        (fetchedThreads.length > 0 ? fetchedThreads[0] : null)
      const activeThreadId = threadToActivate ? threadToActivate.id : null
      if (activeThreadId) {
        setLastActiveThreadId(id, activeThreadId)
      }

      set((s) => ({
        documents: fetchedDocs,
        selectedDocuments: sel,
        threads: fetchedThreads,
        currentThreadId: activeThreadId,
        isWorkspaceLoading: false,
        notebooks: s.notebooks.map((nb) =>
          nb.id === id
            ? {
                ...nb,
                documents: fetchedDocs,
                document_count: fetchedDocs.length,
                conversation_count: fetchedThreads.length,
                messageCount: fetchedThreads.length,
              }
            : nb
        ),
      }))
    } catch (err) {
      console.warn('Failed to load notebook data from backend:', err)
      if (reqToken === _activeNotebookRequestToken) {
        set({ isWorkspaceLoading: false })
      }
    }
  },

  createNotebook: async (title, description, focus = 'all') => {
    // Persistent creation via dedicated backend API. Failures propagate so the
    // UI can surface them instead of fabricating a notebook that does not
    // exist in the database (which would later break document uploads).
    const newNotebook = await createNotebookApi(title, description, get().model, focus)
    const persistedNotebook: Notebook = { ...newNotebook, persisted: true }

    // A brand new notebook MUST always initialize with 0 documents and 0 conversations
    set((s) => ({
      notebooks: [persistedNotebook, ...s.notebooks.filter((n) => n.id !== persistedNotebook.id)],
      activeNotebookId: persistedNotebook.id,
      currentThreadId: null,
      currentView: 'workspace',
      documents: [],
      selectedDocuments: {},
      threads: [],
      streamText: '',
      _targetStreamText: '',
      isLoading: false,
      isStreaming: false,
    }))

    return persistedNotebook
  },

  ensureNotebookId: async (id) => {
    if (!id) return null
    // A notebook is only safe to upload/scope against once the backend has
    // persisted it. The guest demo notebook ("nb-tree-rag") and any notebook
    // created while the API was unreachable exist only client-side, so we
    // synchronise them here through the real notebook workflow (idempotent,
    // ownership-safe). This is what prevents the FK violation on upload.
    const existing = get().notebooks.find((n) => n.id === id)
    if (existing && existing.persisted !== false) return existing.id

    const seed: Notebook =
      existing ?? {
        id,
        title: 'Untitled Notebook',
        model: get().model,
        focus: get().focus,
        createdAt: new Date(),
        updatedAt: new Date(),
      }

    const persisted = await ensureNotebookPersisted(seed, !seed.isGuestDemo)
    const withFlag: Notebook = { ...persisted, persisted: true }

    set((s) => ({
      notebooks: [
        withFlag,
        ...s.notebooks.filter((n) => n.id !== id && n.id !== withFlag.id),
      ],
      activeNotebookId: s.activeNotebookId === id ? withFlag.id : s.activeNotebookId,
    }))
    return withFlag.id
  },

  ensureActiveNotebookId: async () => {
    const { activeNotebookId } = get()
    if (!activeNotebookId) return null
    return await get().ensureNotebookId(activeNotebookId)
  },

  deleteNotebook: async (id) => {
    await deleteNotebookApi(id).catch(console.error)
    set((s) => {
      const isCurrent = s.activeNotebookId === id
      return {
        notebooks: s.notebooks.filter((n) => n.id !== id),
        activeNotebookId: isCurrent ? null : s.activeNotebookId,
        currentView: isCurrent ? 'dashboard' : s.currentView,
        documents: isCurrent ? [] : s.documents,
        selectedDocuments: isCurrent ? {} : s.selectedDocuments,
        threads: isCurrent ? [] : s.threads,
        currentThreadId: isCurrent ? null : s.currentThreadId,
      }
    })
  },

  renameNotebook: async (id, newTitle) => {
    await updateNotebookApi(id, { title: newTitle }).catch(console.error)
    set((s) => ({
      notebooks: s.notebooks.map((n) =>
        n.id === id ? { ...n, title: newTitle, updatedAt: new Date() } : n
      ),
    }))
  },

  loadNotebooks: async () => {
    const currentUser = get().user
    if (!currentUser) {
      set({ notebooks: [], isNotebooksLoading: false, notebooksError: null })
      return
    }
    set({ isNotebooksLoading: true, notebooksError: null })
    try {
      const remoteNotebooks = await listNotebooks()
      if (remoteNotebooks && Array.isArray(remoteNotebooks)) {
        set({ notebooks: remoteNotebooks, isNotebooksLoading: false, notebooksError: null })
      } else {
        set({ isNotebooksLoading: false })
      }
    } catch (e: any) {
      console.warn('Could not load remote notebooks:', e)
      set({
        isNotebooksLoading: false,
        notebooksError: e?.message || 'Failed to load notebooks. Please retry.',
      })
    }
  },

  currentThreadId: null,
  threads: [],
  isLoading: false,
  isStreaming: false,
  streamText: '',
  _targetStreamText: '',
  _typingInterval: null,
  abortController: null,
  notebookTheme:
    (typeof window !== 'undefined' &&
      (localStorage.getItem('ragraph_notebook_theme') as 'light' | 'dark')) ||
    'dark',
  setNotebookTheme: (notebookTheme: 'light' | 'dark') => {
    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem('ragraph_notebook_theme', notebookTheme)
      } catch (e) {
        console.warn('Failed to persist notebook theme:', e)
      }
    }
    set({ notebookTheme })
  },
  toggleNotebookTheme: () => {
    const next = get().notebookTheme === 'dark' ? 'light' : 'dark'
    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem('ragraph_notebook_theme', next)
      } catch (e) {
        console.warn('Failed to persist notebook theme:', e)
      }
    }
    set({ notebookTheme: next })
  },
  model: 'openrouter/free',
  focus: 'all',
  sidebarOpen: true,
  useHyde: true,
  useDualPath: true,
  backendOnline: false,
  documents: [],
  selectedDocuments: {},
  _currentSources: [],
  _currentImages: [],
  _currentCitations: {},

  setUser: (user, token, refreshToken) => {
    const prevUser = get().user
    // Only reset state if logging out or switching to a completely different user account
    const isDifferentAccount = prevUser && user && prevUser.user_id !== user.user_id
    if (isDifferentAccount || !user) {
      clearUserWorkState()
      set({
        notebooks: [],
        documents: [],
        threads: [],
        activeNotebookId: null,
        currentThreadId: null,
        notebooksError: null,
      })
    }

    const currentRefreshToken = refreshToken !== undefined ? refreshToken : get().refreshToken

    if (user && token) {
      if (typeof window !== 'undefined') {
        try {
          localStorage.setItem(
            'ragraph_auth',
            JSON.stringify({ user, token, refreshToken: currentRefreshToken })
          )
        } catch (e) {
          console.warn('Failed to persist auth to localStorage:', e)
        }
      }
    } else {
      if (typeof window !== 'undefined') {
        try {
          localStorage.removeItem('ragraph_auth')
        } catch (e) {
          console.warn('Failed to clear auth in localStorage:', e)
        }
      }
    }

    set({
      user,
      token,
      refreshToken: currentRefreshToken,
      isAuthLoading: false,
    })

    // If logging in as a new user, load notebooks
    if (user && (!prevUser || prevUser.user_id !== user.user_id)) {
      get().loadNotebooks()
    }
  },
  setAuthLoading: (isAuthLoading) => set({ isAuthLoading }),
  logout: () => {
    clearUserWorkState()
    if (typeof window !== 'undefined') {
      try {
        localStorage.removeItem('ragraph_auth')
      } catch (e) {
        console.warn('Failed to remove auth item:', e)
      }
    }
    logoutApi().catch(console.error)
    set({
      user: null,
      token: null,
      refreshToken: null,
      isAuthLoading: false,
      currentView: 'landing',
      session_id: typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : 'guest-' + Date.now(),
      threads: [],
      currentThreadId: null,
      activeNotebookId: null,
      documents: [],
      selectedDocuments: {},
      notebooks: [],
      isNotebooksLoading: false,
      notebooksError: null,
      pendingAuthDestination: null,
      authModalOpen: false,
    })
    if (typeof window !== 'undefined') {
      window.location.hash = 'landing'
    }
  },
  getOwnerId: () => {
    const { user, session_id } = get()
    return user ? user.user_id : session_id
  },

  setSessionId: (id: string) => set({ session_id: id }),
  setCurrentThreadId: (id) => {
    const activeNb = get().activeNotebookId
    if (activeNb) {
      setLastActiveThreadId(activeNb, id)
    }
    set({ currentThreadId: id })
  },

  setModel: (model) => set({ model }),
  setFocus: (focus) => set({ focus }),
  setUseHyde: (v) => set({ useHyde: v }),
  setUseDualPath: (v) => set({ useDualPath: v }),
  toggleSidebar: () => set((s) => ({ sidebarOpen: !s.sidebarOpen })),
  setSidebarOpen: (v) => set({ sidebarOpen: v }),
  setBackendOnline: (v) => set({ backendOnline: v }),
  setDocuments: (docs) =>
    set((s) => {
      const currentDocs = new Set(docs.map((d) => d.doc_id))
      const nextSelected = { ...s.selectedDocuments }
      Object.keys(nextSelected).forEach((id) => {
        if (!currentDocs.has(id)) delete nextSelected[id]
      })
      docs.forEach((d) => {
        if (nextSelected[d.doc_id] === undefined) nextSelected[d.doc_id] = true
      })
      if (s.activeNotebookId) {
        setPersistedDocSelection(s.activeNotebookId, nextSelected)
      }
      // Update active notebook's document cache and count
      const updatedNotebooks = s.notebooks.map((nb) =>
        nb.id === s.activeNotebookId
          ? {
              ...nb,
              documents: docs,
              document_count: docs.length,
              updatedAt: new Date(),
            }
          : nb
      )
      return { documents: docs, selectedDocuments: nextSelected, notebooks: updatedNotebooks }
    }),
  toggleDocumentSelection: (docId) =>
    set((s) => {
      const next = { ...s.selectedDocuments, [docId]: !s.selectedDocuments[docId] }
      if (s.activeNotebookId) {
        setPersistedDocSelection(s.activeNotebookId, next)
      }
      return { selectedDocuments: next }
    }),
  selectAllDocuments: (docIds, select) =>
    set((s) => {
      const next = { ...s.selectedDocuments }
      docIds.forEach((id) => {
        if (select) next[id] = true
        else delete next[id]
      })
      if (s.activeNotebookId) {
        setPersistedDocSelection(s.activeNotebookId, next)
      }
      return { selectedDocuments: next }
    }),
  clearDocumentSelection: () =>
    set((s) => {
      if (s.activeNotebookId) {
        setPersistedDocSelection(s.activeNotebookId, {})
      }
      return { selectedDocuments: {} }
    }),
  setUploading: (v) => set({ isUploading: v }),
  setUploadPct: (v) => set({ uploadPct: v }),

  addProcessingDoc: (docId, info) =>
    set((s) => ({
      documentProcessingState: { ...s.documentProcessingState, [docId]: info },
    })),
  removeProcessingDoc: (docId) =>
    set((s) => {
      const next = { ...s.documentProcessingState }
      delete next[docId]
      return { documentProcessingState: next }
    }),
  updateProcessingDoc: (docId, status) =>
    set((s) => {
      const info = s.documentProcessingState[docId]
      if (!info) return s
      return {
        documentProcessingState: {
          ...s.documentProcessingState,
          [docId]: { ...info, status },
        },
      }
    }),

  startStream: () => {
    const ac = new AbortController()
    set({
      isLoading: true,
      isStreaming: true,
      streamText: '',
      _targetStreamText: '',
      abortController: ac,
    })
    return ac
  },

  appendStream: (delta: string) => {
    const { _targetStreamText, _typingInterval } = get()
    const nextTarget = _targetStreamText + delta
    set({ _targetStreamText: nextTarget })

    if (!_typingInterval) {
      const interval = setInterval(() => {
        const state = get()
        if (state.streamText.length < state._targetStreamText.length) {
          const step = Math.min(
            3,
            state._targetStreamText.length - state.streamText.length
          )
          set({
            streamText: state._targetStreamText.slice(
              0,
              state.streamText.length + step
            ),
          })
        }
      }, 16)
      set({ _typingInterval: interval })
    }
  },

  endStream: (sources, images, related, citations, meta) => {
    const {
      _typingInterval,
      _targetStreamText,
      currentThreadId,
      threads,
      activeNotebookId,
      notebooks,
    } = get()

    if (_typingInterval) clearInterval(_typingInterval)

    set({ streamText: _targetStreamText })

    if (!currentThreadId) return

    const effectiveImages = ENABLE_IMAGES ? images : []
    const msg: Message = {
      id: generateId(),
      role: 'assistant',
      content: _targetStreamText,
      sources,
      images: effectiveImages,
      related_questions: related,
      citation_map: citations,
      timestamp: new Date(),
      meta: meta as Message['meta'],
    }

    const updatedThreads = threads.map((t) =>
      t.id === currentThreadId
        ? { ...t, messages: [...t.messages, msg], updatedAt: new Date() }
        : t
    )

    const updatedNotebooks = notebooks.map((nb) =>
      nb.id === activeNotebookId
        ? {
            ...nb,
            conversation_count: (nb.conversation_count || 0) + 1,
            messageCount: (nb.messageCount || 0) + 2,
            updatedAt: new Date(),
          }
        : nb
    )

    set({
      isStreaming: false,
      isLoading: false,
      streamText: '',
      _targetStreamText: '',
      _typingInterval: null,
      threads: updatedThreads,
      notebooks: updatedNotebooks,
      abortController: null,
      _currentSources: [],
      _currentImages: [],
      _currentCitations: {},
    })

    // Persist assistant message to backend database
    saveMessage(currentThreadId, {
      role: 'assistant',
      content: _targetStreamText,
      sources,
      images: effectiveImages,
      citation_map: citations,
      related_questions: related,
      meta,
    }).catch(console.error)
  },

  cancelStream: () => {
    get().abortController?.abort()
    if (get()._typingInterval) clearInterval(get()._typingInterval!)
    set({
      isStreaming: false,
      isLoading: false,
      streamText: '',
      _targetStreamText: '',
      _typingInterval: null,
      abortController: null,
    })
  },

  setSources: (sources) => set({ _currentSources: sources }),
  setImages: (images) => set({ _currentImages: ENABLE_IMAGES ? images : [] }),
  setCitations: (citations) => set({ _currentCitations: citations }),

  createThread: (query) => {
    const activeNbId = get().activeNotebookId
    const threadId = generateId()
    const thread: Thread = {
      id: threadId,
      notebook_id: activeNbId || undefined,
      title: query.length > 60 ? query.slice(0, 60) + '…' : query,
      messages: [],
      createdAt: new Date(),
      updatedAt: new Date(),
      model: get().model,
      focus: get().focus,
    }

    set((s) => ({
      threads: [thread, ...s.threads],
      currentThreadId: thread.id,
      notebooks: s.notebooks.map((nb) =>
        nb.id === activeNbId
          ? {
              ...nb,
              conversation_count: (nb.conversation_count || 0) + 1,
              updatedAt: new Date(),
            }
          : nb
      ),
    }))

    // Persistence is intentionally NOT fired here. The caller awaits
    // `ensureConversationPersisted(thread.id)` exactly once before any message
    // is written, so a conversation is created exactly once and never
    // re-created from a second code path.
    return thread
  },

  ensureConversationPersisted: async (threadId) => {
    const thread = get().threads.find((t) => t.id === threadId)
    if (!thread) return false
    if (thread.persisted) return true

    const inFlight = _conversationPersistInFlight.get(threadId)
    if (inFlight) return inFlight

    const promise = (async () => {
      try {
        await createConversation(
          threadId,
          thread.title,
          thread.model,
          thread.focus,
          thread.notebook_id ?? get().activeNotebookId
        )
        set((s) => ({
          threads: s.threads.map((t) => (t.id === threadId ? { ...t, persisted: true } : t)),
        }))
        return true
      } catch (err) {
        console.error('Failed to persist conversation:', err)
        return false
      } finally {
        _conversationPersistInFlight.delete(threadId)
      }
    })()

    _conversationPersistInFlight.set(threadId, promise)
    return promise
  },

  addUserMessage: (threadId, content) => {
    const msg: Message = {
      id: generateId(),
      role: 'user',
      content,
      timestamp: new Date(),
    }

    set((s) => ({
      threads: s.threads.map((t) =>
        t.id === threadId
          ? { ...t, messages: [...t.messages, msg], updatedAt: new Date() }
          : t
      ),
      isLoading: true,
    }))

    // Persist user message to database
    saveMessage(threadId, {
      role: 'user',
      content,
    }).catch(console.error)
  },

  getCurrentThread: () => {
    const { threads, currentThreadId } = get()
    return threads.find((t) => t.id === currentThreadId) ?? null
  },

  deleteThread: (id) => {
    deleteConversation(id).catch(console.error)
    set((s) => ({
      threads: s.threads.filter((t) => t.id !== id),
      currentThreadId: s.currentThreadId === id ? null : s.currentThreadId,
      notebooks: s.notebooks.map((nb) =>
        nb.id === s.activeNotebookId
          ? {
              ...nb,
              conversation_count: Math.max(0, (nb.conversation_count || 1) - 1),
              updatedAt: new Date(),
            }
          : nb
      ),
    }))
  },

  clearAll: () => set({ threads: [], currentThreadId: null }),

  setThreads: (threads) => set({ threads }),
  updateThread: (id, updates) =>
    set((s) => ({
      threads: s.threads.map((t) => (t.id === id ? { ...t, ...updates } : t)),
    })),
}))
