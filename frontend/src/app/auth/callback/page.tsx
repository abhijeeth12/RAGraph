'use client'

import { useEffect, useRef, Suspense } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { Loader2 } from 'lucide-react'
import { googleCallback, cleanupSession } from '@/lib/api'
import { useSearchStore } from '@/store/useSearchStore'
import { getPendingAuthDestination, setPendingAuthDestination, getStoredAuth } from '@/lib/routing'

function broadcastAuthEvent(message: { type: string; payload?: unknown; error?: string }) {
  // 1. BroadcastChannel works across same-origin windows even when Google COOP severs window.opener
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      const bc = new BroadcastChannel('ragraph_auth_channel')
      bc.postMessage(message)
      bc.close()
    }
  } catch {}

  // 2. localStorage event fallback for any open tabs
  try {
    localStorage.setItem('ragraph_oauth_result', JSON.stringify({ ...message, ts: Date.now() }))
  } catch {}

  // 3. Direct window.opener if still available
  try {
    if (window.opener && !window.opener.closed) {
      window.opener.postMessage(message, window.location.origin)
    }
  } catch {}
}

function CallbackHandler() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const setUser = useSearchStore((s) => s.setUser)
  const startedRef = useRef(false)

  useEffect(() => {
    if (startedRef.current) return
    startedRef.current = true

    const code = searchParams.get('code')
    // Google OAuth COOP severs window.opener, so also detect popup via window.name
    const isPopup =
      typeof window !== 'undefined' &&
      (Boolean(window.opener && !window.opener.closed) || window.name === 'ragraph_google_oauth')

    if (!code) {
      if (isPopup) {
        broadcastAuthEvent({ type: 'RAGRAPH_GOOGLE_AUTH_ERROR', error: 'No authorization code provided' })
        window.close()
        return
      }
      router.replace('/?error=No+code+provided')
      return
    }

    // Guard against re-using an already-exchanged OAuth code (e.g. StrictMode or browser back)
    const processedKey = 'ragraph_processed_oauth_code'
    try {
      if (sessionStorage.getItem(processedKey) === code) {
        const existingAuth = getStoredAuth()
        if (existingAuth) {
          if (isPopup) {
            broadcastAuthEvent({
              type: 'RAGRAPH_GOOGLE_AUTH_SUCCESS',
              payload: {
                user: existingAuth.user,
                access_token: existingAuth.token,
                refresh_token: existingAuth.refreshToken,
              },
            })
            window.close()
            return
          }
          router.replace('/#dashboard')
          return
        }
      }
      sessionStorage.setItem(processedKey, code)
    } catch {}

    async function handleAuth() {
      try {
        const result = await googleCallback(code as string)

        const state = useSearchStore.getState()
        if (!state.user && state.session_id) {
          cleanupSession(state.session_id).catch(() => {})
        }

        const authPayload = {
          user: { user_id: result.user.user_id, email: result.user.email },
          access_token: result.access_token,
          refresh_token: result.refresh_token,
        }

        setUser(authPayload.user, authPayload.access_token, authPayload.refresh_token)

        if (isPopup) {
          broadcastAuthEvent({ type: 'RAGRAPH_GOOGLE_AUTH_SUCCESS', payload: authPayload })
          window.close()
          // Fallback in case browser blocks window.close()
          setTimeout(() => {
            if (!window.closed) {
              router.replace('/#dashboard')
            }
          }, 600)
          return
        }

        const rawDest = getPendingAuthDestination() || state.pendingAuthDestination || 'dashboard'
        setPendingAuthDestination(null)
        state.setPendingAuthDestination(null)

        const cleanDest = rawDest.replace(/^#\/?/, '').replace(/^\/+/, '')
        if (cleanDest.startsWith('notebook/')) {
          const parts = cleanDest.replace('notebook/', '').split('?')
          const nbId = parts[0]
          const queryParams = parts[1] ? new URLSearchParams(parts[1]) : null
          const threadId = queryParams?.get('thread') || null
          await state.setActiveNotebookId(nbId)
          if (threadId) {
            state.setCurrentThreadId(threadId)
          }
          state.setAppView('workspace')
          router.replace(threadId ? `/#notebook/${nbId}?thread=${encodeURIComponent(threadId)}` : `/#notebook/${nbId}`)
        } else {
          state.setAppView('dashboard')
          router.replace('/#dashboard')
        }
      } catch (error) {
        console.error('Google auth error', error)
        if (isPopup) {
          broadcastAuthEvent({ type: 'RAGRAPH_GOOGLE_AUTH_ERROR', error: 'Google login failed' })
          window.close()
          return
        }
        // If user already has a valid session (e.g. accidental back-navigation), do not drop them to an error state
        const existingAuth = getStoredAuth()
        if (existingAuth) {
          router.replace('/#dashboard')
        } else {
          router.replace('/?error=Google+login+failed')
        }
      }
    }

    handleAuth()
  }, [searchParams, router, setUser])

  return (
    <div style={{ height: '100vh', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', color: 'white', background: 'black' }}>
      <Loader2 size={40} style={{ animation: 'spin 1s linear infinite', marginBottom: '20px' }} />
      <p style={{ fontFamily: 'var(--font-display)', fontSize: 20 }}>Completing Sign In...</p>
      <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
    </div>
  )
}

export default function AuthCallbackPage() {
  return (
    <Suspense fallback={<div style={{height: '100vh', background: 'black'}}></div>}>
      <CallbackHandler />
    </Suspense>
  )
}
