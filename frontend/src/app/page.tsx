'use client'
import { useCallback, useState, useEffect, useRef } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { X, Layers } from 'lucide-react'
import { SearchBar } from '@/components/SearchBar'
import { HistoryPanel } from '@/components/HistoryPanel'
import { SourcesPanel } from '@/components/SourcesPanel'
import { Navbar } from '@/components/Navbar'
import { AnswerCard } from '@/components/AnswerCard'
import { CitationMap } from '@/components/CitationMap'
import { ThinkingIndicator } from '@/components/ThinkingIndicator'
import { DocumentManager } from '@/components/DocumentManager'
import { LandingPage } from '@/components/Landing/LandingPage'
import { NotebookDashboard } from '@/components/Dashboard/NotebookDashboard'
import { NotebookHero } from '@/components/NotebookHero'
import { useSearchStore } from '@/store/useSearchStore'
import { streamSearch, healthCheck, cleanupSession, saveMessage, restoreSession } from '@/lib/api'
import {
  parseCurrentRoute,
  updateBrowserUrl,
  getPendingAuthDestination,
  setPendingAuthDestination,
  getStoredAuth,
} from '@/lib/routing'
import type { Source, RetrievedImage, SearchRequest, CitationEntry } from '@/lib/types'

export default function App() {
  const store = useSearchStore()

  const {
    currentView,
    setAppView,
    user,
    isAuthLoading,
    setUser,
    setAuthLoading,
    notebooks,
    activeNotebookId,
    setActiveNotebookId,
    ensureActiveNotebookId,
    currentThreadId,
    threads,
    isLoading,
    isStreaming,
    streamText,
    model,
    focus,
    useHyde,
    useDualPath,
    _currentImages,
    _currentCitations,
    setBackendOnline,
    startStream,
    appendStream,
    endStream,
    addUserMessage,
    createThread,
    ensureConversationPersisted,
    setSources,
    setImages,
    setCitations,
  } = store

  const [thinkStep, setThinkStep] = useState(0)
  const [docManagerOpen, setDocManagerOpen] = useState(false)
  const bottomRef = useRef<HTMLDivElement>(null)

  // Track initial mount and whether a navigation event was triggered by browser Back/Forward (popstate/hashchange)
  const isInitialMount = useRef(true)
  const isPopstateNavigation = useRef(false)
  const prevViewRef = useRef(currentView)
  const prevNotebookIdRef = useRef(activeNotebookId)
  const prevThreadIdRef = useRef(currentThreadId)

  const activeNotebook = notebooks.find((n) => n.id === activeNotebookId)
  const currentThread = threads.find((t) => t.id === currentThreadId) ?? null
  const isHomePage = !currentThreadId || (currentThread?.messages?.length ?? 0) === 0

  // 1. Session Restoration on App Mount
  useEffect(() => {
    let isCancelled = false

    restoreSession()
      .then((session) => {
        if (isCancelled) return
        if (session) {
          setUser(session.user, session.token)
        } else {
          setAuthLoading(false)
        }
      })
      .catch((err) => {
        console.warn('Session restore error:', err)
        if (!isCancelled) setAuthLoading(false)
      })

    return () => {
      isCancelled = true
    }
  }, [setUser, setAuthLoading])

  // 2. Unified Route Resolution & Navigation Event Listener (popstate + hashchange)
  useEffect(() => {
    const applyCurrentRoute = () => {
      const route = parseCurrentRoute()
      const cachedAuth = getStoredAuth()
      const currentUser = useSearchStore.getState().user || cachedAuth?.user
      const authLoading = useSearchStore.getState().isAuthLoading
      const currentStoreView = useSearchStore.getState().currentView
      const currentActiveNb = useSearchStore.getState().activeNotebookId
      const currentThId = useSearchStore.getState().currentThreadId

      if (route.view === 'dashboard') {
        if (!currentUser && !authLoading) {
          setPendingAuthDestination('dashboard')
          store.setPendingAuthDestination('dashboard')
          store.setAuthModalOpen(true)
          if (currentStoreView !== 'landing') {
            setAppView('landing')
          }
          return
        }
        if (currentStoreView !== 'dashboard') {
          setAppView('dashboard')
        }
      } else if (route.view === 'workspace' && route.notebookId) {
        const nbId = route.notebookId
        if (!currentUser && !authLoading) {
          setPendingAuthDestination(`notebook/${nbId}`)
          store.setPendingAuthDestination(`notebook/${nbId}`)
          store.setAuthModalOpen(true)
          if (currentStoreView !== 'landing') {
            setAppView('landing')
          }
          return
        }
        if (currentActiveNb !== nbId) {
          setActiveNotebookId(nbId)
        }
        if (route.threadId && currentThId !== route.threadId) {
          store.setCurrentThreadId(route.threadId)
        }
        if (currentStoreView !== 'workspace') {
          setAppView('workspace')
        }
      } else if (route.view === 'workspace') {
        if (!currentUser && !authLoading) {
          setPendingAuthDestination('dashboard')
          store.setPendingAuthDestination('dashboard')
          store.setAuthModalOpen(true)
          if (currentStoreView !== 'landing') {
            setAppView('landing')
          }
          return
        }
        if (currentStoreView !== 'dashboard' && !currentActiveNb) {
          setAppView('dashboard')
        }
      } else if (route.sectionId) {
        if (currentStoreView !== 'landing') {
          setAppView('landing')
        }
        setTimeout(() => {
          document.getElementById(route.sectionId!)?.scrollIntoView({ behavior: 'smooth' })
        }, 50)
      } else {
        if (currentStoreView !== 'landing') {
          setAppView('landing')
        }
      }
    }

    const handlePopState = () => {
      isPopstateNavigation.current = true
      applyCurrentRoute()
    }

    const handleHashChange = () => {
      isPopstateNavigation.current = true
      applyCurrentRoute()
    }

    // Process route on startup
    applyCurrentRoute()

    window.addEventListener('hashchange', handleHashChange)
    window.addEventListener('popstate', handlePopState)
    return () => {
      window.removeEventListener('hashchange', handleHashChange)
      window.removeEventListener('popstate', handlePopState)
    }
  }, [setAppView, setActiveNotebookId, user])

  // 3. Keep URL in sync with state transitions, creating history entries on user navigation
  useEffect(() => {
    if (isInitialMount.current) {
      isInitialMount.current = false
      prevViewRef.current = currentView
      prevNotebookIdRef.current = activeNotebookId
      prevThreadIdRef.current = currentThreadId
      // Normalize URL on initial mount without creating duplicate history entries
      updateBrowserUrl(currentView, activeNotebookId, currentThreadId, true)
      return
    }

    if (isPopstateNavigation.current) {
      isPopstateNavigation.current = false
      prevViewRef.current = currentView
      prevNotebookIdRef.current = activeNotebookId
      prevThreadIdRef.current = currentThreadId
      // Traversal via browser Back/Forward already updated the browser address bar.
      // Call updateBrowserUrl with replace: true so no extra forward/back entry is introduced.
      updateBrowserUrl(currentView, activeNotebookId, currentThreadId, true)
      return
    }

    const viewChanged = prevViewRef.current !== currentView
    const notebookChanged = prevNotebookIdRef.current !== activeNotebookId
    const threadChanged = prevThreadIdRef.current !== currentThreadId

    prevViewRef.current = currentView
    prevNotebookIdRef.current = activeNotebookId
    prevThreadIdRef.current = currentThreadId

    // When the user navigates between views or notebooks, push a new history entry (replace = false).
    // When only the thread changes within the same workspace, replace in-place to keep history clean.
    const shouldReplace = !viewChanged && !notebookChanged && threadChanged

    updateBrowserUrl(currentView, activeNotebookId, currentThreadId, shouldReplace)
  }, [currentView, activeNotebookId, currentThreadId])

  useEffect(() => {
    let cancelled = false
    let retryTimeout: ReturnType<typeof setTimeout> | null = null

    const check = () => {
      healthCheck()
        .then((ok) => {
          if (!cancelled) {
            setBackendOnline(ok)
            if (!ok) {
              retryTimeout = setTimeout(check, 5000)
            }
          }
        })
        .catch(() => {
          if (!cancelled) {
            setBackendOnline(false)
            retryTimeout = setTimeout(check, 5000)
          }
        })
    }

    check()
    const interval = setInterval(check, 30000)
    return () => {
      cancelled = true
      clearInterval(interval)
      if (retryTimeout) clearTimeout(retryTimeout)
    }
  }, [setBackendOnline])

  useEffect(() => {
    const handleUnload = () => {
      const state = useSearchStore.getState()
      if (!state.user && state.session_id) {
        cleanupSession(state.session_id).catch(() => { })
      }
    }
    window.addEventListener('beforeunload', handleUnload)
    return () => window.removeEventListener('beforeunload', handleUnload)
  }, [])

  useEffect(() => {
    if (isStreaming || isLoading) {
      bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
    }
  }, [streamText, isStreaming, isLoading])

  useEffect(() => {
    if (!isLoading) {
      setTimeout(() => setThinkStep(0), 0)
      return
    }
    const timers = [400, 900, 1600].map((d, i) =>
      setTimeout(() => setThinkStep(i + 1), d)
    )
    return () => timers.forEach(clearTimeout)
  }, [isLoading])

  const handleSearch = useCallback(
    async (query: string, imageBase64?: string) => {
      // Make sure the active notebook exists server-side before we create a
      // conversation/message scoped to it (same FK guardrail as uploads).
      let persistedNotebookId: string | null = activeNotebookId ?? null
      try {
        persistedNotebookId = await ensureActiveNotebookId()
      } catch (e) {
        console.error('Notebook sync failed:', e)
      }

      let threadId = currentThreadId

      if (!threadId || isHomePage) {
        const thread = createThread(query)
        threadId = thread.id
        // Persist the conversation exactly once, before any message is written
        // against it. `ensureConversationPersisted` dedupes concurrent calls and
        // never re-creates an already-persisted conversation.
        await ensureConversationPersisted(thread.id)
      }

      addUserMessage(threadId!, query)

      const ownerId = useSearchStore.getState().getOwnerId()
      if (!ownerId) {
        console.error('No owner_id - cannot search')
        return
      }

      const ac = startStream()

      const selected_doc_ids = Object.entries(useSearchStore.getState().selectedDocuments)
        .filter(([_, isSelected]) => isSelected)
        .map(([id]) => id)

      const request: SearchRequest = {
        session_id: ownerId,
        query,
        model,
        focus,
        thread_id: threadId ?? undefined,
        notebook_id: persistedNotebookId ?? undefined,
        image: imageBase64,
        use_hyde: useHyde,
        use_dual_path: useDualPath,
        selected_doc_ids: selected_doc_ids.length > 0 ? selected_doc_ids : undefined,
        conversation_history: currentThread?.messages.map((m) => ({
          role: m.role,
          content: m.content,
        })),
      }

      let finalSources: Source[] = []
      let finalImages: RetrievedImage[] = []
      let finalRelated: string[] = []
      let finalCitations: Record<string, CitationEntry> = {}
      let finalMeta: Record<string, unknown> = {}
      let hadError = false

      await streamSearch(
        request,
        {
          onText: appendStream,
          onSources: (s) => {
            finalSources = s
            setSources(s)
          },
          onImages: (i) => {
            finalImages = i
            setImages(i)
          },
          onCitations: (c) => {
            finalCitations = c
            setCitations(c)
          },
          onRelated: (r) => {
            finalRelated = r
          },
          onDone: (m) => {
            finalMeta = m
          },
          onError: (e) => {
            console.error('Stream error:', e)
            hadError = true
            appendStream(`⚠️ ${e}`)
            endStream([], [], [], {}, {})
          },
        },
        ac.signal
      )

      if (!hadError) {
        endStream(finalSources, finalImages, finalRelated, finalCitations, finalMeta)

        // The user message was already persisted by addUserMessage; only the
        // assistant reply needs to be stored. We must NOT create the
        // conversation again here — it was persisted once before the stream.
        if (useSearchStore.getState().user) {
          const assistantContent =
            useSearchStore
              .getState()
              .threads.find((t) => t.id === threadId)
              ?.messages.slice(-1)[0]?.content || ''
          saveMessage(threadId!, {
            role: 'assistant',
            content: assistantContent,
            sources: finalSources,
            images: finalImages,
            citation_map: finalCitations,
            related_questions: finalRelated,
            meta: finalMeta,
          }).catch(console.error)
        }
      }
    },
    [
      currentThreadId,
      isHomePage,
      currentThread,
      model,
      focus,
      useHyde,
      useDualPath,
      ensureActiveNotebookId,
      createThread,
      ensureConversationPersisted,
      addUserMessage,
      startStream,
      appendStream,
      endStream,
      setSources,
      setImages,
      setCitations,
    ]
  )

  const messages = currentThread?.messages ?? []

  // Global Auth Verification / Initializing State
  if (isAuthLoading && !user) {
    return (
      <div
        style={{
          height: '100vh',
          width: '100vw',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          background: 'var(--bg-app)',
          color: 'var(--text-secondary)',
          gap: 16,
        }}
      >
        <div
          style={{
            width: 48,
            height: 48,
            borderRadius: 12,
            background: 'linear-gradient(135deg, rgba(168, 199, 250, 0.2) 0%, rgba(255, 223, 153, 0.1) 100%)',
            border: '1px solid rgba(168, 199, 250, 0.3)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            animation: 'pulse 1.8s infinite ease-in-out',
          }}
        >
          <img src="/logo.png" alt="Study Space" style={{ width: 32, height: 32, objectFit: 'contain' }} />
        </div>
        <div style={{ fontSize: 13, letterSpacing: '0.2px', opacity: 0.8 }}>Initializing session…</div>
      </div>
    )
  }

  const effectiveView =
    !user && (currentView === 'dashboard' || currentView === 'workspace')
      ? 'landing'
      : currentView

  return (
    <AnimatePresence mode="wait" initial={false}>
      {effectiveView === 'landing' ? (
        <motion.div
          key="view-landing"
          className="landing-page-wrapper light"
          data-theme="light"
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -6 }}
          transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
        >
          <LandingPage
            onStartDemo={() => {
              if (!user) {
                store.setPendingAuthDestination('dashboard')
                store.setAuthModalOpen(true)
                return
              }
              setAppView('dashboard')
            }}
            onOpenDashboard={() => {
              if (!user) {
                store.setPendingAuthDestination('dashboard')
                store.setAuthModalOpen(true)
                return
              }
              setAppView('dashboard')
            }}
            onSelectNotebook={(id) => {
              if (!user) {
                store.setPendingAuthDestination(`notebook/${id}`)
                store.setAuthModalOpen(true)
                return
              }
              setAppView('workspace')
              if (activeNotebookId !== id) {
                setActiveNotebookId(id)
              }
            }}
          />
        </motion.div>
      ) : effectiveView === 'dashboard' ? (
        <motion.div
          key="view-dashboard"
          className="dashboard-workspace light"
          data-theme="dark"
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -8 }}
          transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
          style={{ minHeight: '100vh', background: '#FFFFFF', color: '#111827' }}
        >
          <NotebookDashboard
            onSelectNotebook={(id) => {
              setAppView('workspace')
              if (activeNotebookId !== id) {
                setActiveNotebookId(id)
              }
            }}
            onBackToLanding={() => {
              setAppView('landing')
            }}
          />
        </motion.div>
      ) : (
        <motion.div
          key={`view-workspace-${activeNotebookId || 'none'}`}
          className="notebook-workspace dark"
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -8 }}
          transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
          style={{
            display: 'flex',
            flexDirection: 'column',
            height: '100vh',
            overflow: 'hidden',
            background: 'var(--bg-app)',
          }}
        >
      <Navbar
        onOpenDocManager={() => setDocManagerOpen(true)}
        onBackToDashboard={() => setAppView('dashboard')}
      />

      <main
        className="main-layout"
        style={{
          flex: 1,
          display: 'flex',
          overflow: 'hidden',
          padding: '10px 14px 14px',
          gap: 10,
        }}
      >
        {/* Left Panel: History */}
        <HistoryPanel />

        {/* Center Panel: Chat */}
        <div
          className="panel-container"
          style={{ flex: 1, display: 'flex', flexDirection: 'column', position: 'relative' }}
        >
          {/* Header for Chat */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '10px 16px',
              borderBottom: '1px solid rgba(255, 255, 255, 0.05)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <h2
                style={{
                  fontSize: 15,
                  fontWeight: 500,
                  color: 'var(--text-primary)',
                  fontFamily: 'var(--font-display)',
                }}
              >
                {activeNotebook ? activeNotebook.title : 'Chat & Synthesis'}
              </h2>
              {currentThread && (
                <span
                  style={{
                    fontSize: 10,
                    background: 'var(--bg-hover)',
                    color: 'var(--accent-blue)',
                    padding: '1.5px 6px',
                    borderRadius: 10,
                  }}
                >
                  {currentThread.messages.length} messages
                </span>
              )}
            </div>

            <div style={{ display: 'flex', gap: 5 }}>
              <button
                className="btn-ghost"
                onClick={() => setDocManagerOpen(true)}
                style={{ fontSize: 11.5, padding: '3px 8px' }}
              >
                <Layers size={12} /> Manage Docs
              </button>
            </div>
          </div>

          <div
            style={{
              flex: 1,
              overflowY: 'auto',
              padding: '14px 16px',
              paddingBottom: 130,
            }}
          >
            {isHomePage ? (
              <NotebookHero
                notebookTitle={activeNotebook?.title}
                notebookDescription={activeNotebook?.description}
                documentCount={store.documents?.length ?? 0}
                onSearch={handleSearch}
                onOpenDocManager={() => setDocManagerOpen(true)}
              />
            ) : (
              /* --- CHAT MESSAGES --- */
              <div style={{ maxWidth: 680, margin: '0 auto' }}>
                {messages.map((msg, idx) => (
                  <div key={`msg-item-v2-${idx}`} style={{ marginBottom: 20 }}>
                    {msg.role === 'user' ? (
                      <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                        <div
                          style={{
                            background: 'var(--bg-hover)',
                            padding: '10px 15px',
                            borderRadius: 18,
                            maxWidth: '82%',
                            fontSize: 13.5,
                            lineHeight: 1.5,
                            color: 'var(--text-primary)',
                            border: '1px solid rgba(255, 255, 255, 0.05)',
                          }}
                        >
                          {msg.content}
                        </div>
                      </div>
                    ) : (
                      <div>
                        <AnswerCard
                          content={msg.content}
                          images={msg.images ?? []}
                          relatedQuestions={msg.related_questions ?? []}
                          meta={msg.meta}
                          onFollowUp={handleSearch}
                          onRetry={() => {
                            const lastUser = [...messages]
                              .reverse()
                              .find((m) => m.role === 'user')
                            if (lastUser) handleSearch(lastUser.content)
                          }}
                        />
                        {msg.citation_map && Object.keys(msg.citation_map).length > 0 && (
                          <CitationMap citationMap={msg.citation_map} />
                        )}
                      </div>
                    )}
                  </div>
                ))}

                {isLoading && !isStreaming && (
                  <ThinkingIndicator visible={true} step={thinkStep} />
                )}

                {isStreaming && (
                  <div style={{ marginBottom: 20 }}>
                    <AnswerCard
                      content={streamText}
                      images={_currentImages}
                      relatedQuestions={[]}
                      isStreaming={true}
                      onFollowUp={handleSearch}
                    />
                    {_currentCitations && Object.keys(_currentCitations).length > 0 && (
                      <CitationMap citationMap={_currentCitations} />
                    )}
                  </div>
                )}

                <div ref={bottomRef} />
              </div>
            )}
          </div>

          {/* Floating Search Bar */}
          <div
            style={{
              position: 'absolute',
              bottom: 14,
              left: 14,
              right: 14,
              display: 'flex',
              justifyContent: 'center',
            }}
          >
            <SearchBar
              onSearch={handleSearch}
              onAttachClick={() => setDocManagerOpen(true)}
            />
          </div>
        </div>

        {/* Right Panel: Sources */}
        <SourcesPanel />
      </main>

      {/* Document Manager Drawer Modal */}
      <AnimatePresence>
        {docManagerOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            style={{
              position: 'fixed',
              inset: 0,
              background: 'rgba(0,0,0,0.6)',
              backdropFilter: 'blur(6px)',
              zIndex: 9999,
              display: 'flex',
              justifyContent: 'flex-end',
            }}
            onClick={() => setDocManagerOpen(false)}
          >
            <motion.div
              initial={{ x: '100%' }}
              animate={{ x: 0 }}
              exit={{ x: '100%' }}
              transition={{ type: 'spring', damping: 26, stiffness: 260 }}
              style={{
                width: 440,
                maxWidth: '90vw',
                height: '100%',
                background: 'var(--bg-panel)',
                borderLeft: '1px solid var(--border)',
                boxShadow: '-8px 0 32px rgba(0,0,0,0.5)',
                display: 'flex',
                flexDirection: 'column',
              }}
              onClick={(e) => e.stopPropagation()}
            >
              <DocumentManager onClose={() => setDocManagerOpen(false)} />
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
