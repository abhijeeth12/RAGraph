'use client'
import { useState, useEffect, useRef } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { X, Mail, Lock, LogIn, UserPlus } from 'lucide-react'
import { login, signup, cleanupSession, getGoogleAuthUrl } from '@/lib/api'
import { useSearchStore } from '@/store/useSearchStore'
import {
  getPendingAuthDestination,
  setPendingAuthDestination,
  updateBrowserUrl,
} from '@/lib/routing'

interface AuthModalProps {
  isOpen: boolean
  onClose: () => void
}

export default function AuthModal({ isOpen, onClose }: AuthModalProps) {
  const [tab, setTab] = useState<'login' | 'signup'>('login')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const setUser = useSearchStore((s) => s.setUser)
  const popupRef = useRef<Window | null>(null)
  const popupTimerRef = useRef<ReturnType<typeof setInterval> | null>(null)

  const completeAuthNavigation = async (
    authUser: { user_id: string; email: string },
    accessToken: string,
    refreshToken?: string | null
  ) => {
    const state = useSearchStore.getState()
    if (!state.user && state.session_id) {
      cleanupSession(state.session_id).catch(() => {})
    }

    setUser(authUser, accessToken, refreshToken)
    setEmail('')
    setPassword('')

    const rawDest = getPendingAuthDestination() || state.pendingAuthDestination || 'dashboard'
    setPendingAuthDestination(null)
    state.setPendingAuthDestination(null)
    state.setAuthModalOpen(false)
    onClose()

    const cleanDest = rawDest.replace(/^#\/?/, '').replace(/^\/+/, '')
    if (cleanDest.startsWith('notebook/')) {
      const parts = cleanDest.replace('notebook/', '').split('?')
      const nbId = parts[0]
      const queryParams = parts[1] ? new URLSearchParams(parts[1]) : null
      const threadId = queryParams?.get('thread') || null
      state.setAppView('workspace')
      updateBrowserUrl('workspace', nbId, threadId, false)
      await state.setActiveNotebookId(nbId)
      if (threadId) {
        state.setCurrentThreadId(threadId)
      }
    } else {
      state.setAppView('dashboard')
      updateBrowserUrl('dashboard', null, null, false)
    }
  }

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return
      const data = event.data
      if (!data || typeof data !== 'object') return

      if (data.type === 'RAGRAPH_GOOGLE_AUTH_SUCCESS' && data.payload) {
        if (popupTimerRef.current) {
          clearInterval(popupTimerRef.current)
          popupTimerRef.current = null
        }
        popupRef.current = null
        setLoading(false)
        const { user: u, access_token, refresh_token } = data.payload
        if (u && access_token) {
          completeAuthNavigation(u, access_token, refresh_token)
        }
      } else if (data.type === 'RAGRAPH_GOOGLE_AUTH_ERROR') {
        if (popupTimerRef.current) {
          clearInterval(popupTimerRef.current)
          popupTimerRef.current = null
        }
        popupRef.current = null
        setLoading(false)
        setError(data.error || 'Google login failed')
      }
    }

    window.addEventListener('message', handleMessage)
    return () => {
      window.removeEventListener('message', handleMessage)
      if (popupTimerRef.current) {
        clearInterval(popupTimerRef.current)
        popupTimerRef.current = null
      }
    }
  }, [])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    setLoading(true)

    try {
      const fn = tab === 'login' ? login : signup
      const result = await fn(email, password)
      await completeAuthNavigation(
        { user_id: result.user.user_id, email: result.user.email },
        result.access_token,
        result.refresh_token
      )
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Something went wrong')
    } finally {
      setLoading(false)
    }
  }

  const handleGoogleLogin = async () => {
    try {
      setError('')
      setLoading(true)
      const state = useSearchStore.getState()
      const dest = state.pendingAuthDestination || getPendingAuthDestination() || 'dashboard'
      setPendingAuthDestination(dest)

      const data = await getGoogleAuthUrl()
      if (!data?.url) {
        setError('Google Sign-In is not configured on this server. Please use email and password.')
        setLoading(false)
        return
      }

      // Open OAuth in a centered popup so the main browser tab's Back/Forward history stays clean
      const width = 520
      const height = 640
      const left = Math.max(0, Math.round(window.screenX + (window.outerWidth - width) / 2))
      const top = Math.max(0, Math.round(window.screenY + (window.outerHeight - height) / 2))
      const popup = window.open(
        data.url,
        'ragraph_google_oauth',
        `width=${width},height=${height},left=${left},top=${top},scrollbars=yes,resizable=yes`
      )

      if (popup && !popup.closed) {
        popupRef.current = popup
        if (popupTimerRef.current) clearInterval(popupTimerRef.current)
        popupTimerRef.current = setInterval(() => {
          if (popup.closed) {
            if (popupTimerRef.current) {
              clearInterval(popupTimerRef.current)
              popupTimerRef.current = null
            }
            popupRef.current = null
            setLoading(false)
          }
        }, 300)
      } else {
        // Fallback to same-tab redirect if popup was blocked by browser
        window.location.href = data.url
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to redirect to Google')
      setLoading(false)
    }
  }

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          key="auth-overlay"
          className="auth-overlay"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onClose}
        >
          <motion.div
            className="auth-modal auth-modal-permanent-dark dark"
            data-theme="dark"
            initial={{ opacity: 0, scale: 0.95, y: 20 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: 20 }}
            onClick={(e) => e.stopPropagation()}
            style={{
              background: '#121417',
              color: '#F3F4F6',
              border: '2px solid #282C35',
            }}
          >
            <button className="auth-close" onClick={onClose} aria-label="Close authentication modal">
              <X size={18} />
            </button>

            <div className="auth-header" style={{ textAlign: 'center' }}>
              <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 16 }}>
                <img
                  src="/logo.png"
                  alt="Study Space Logo"
                  style={{
                    width: 64,
                    height: 64,
                    objectFit: 'contain',
                    filter: 'drop-shadow(0 4px 12px rgba(59, 130, 246, 0.35))',
                  }}
                />
              </div>
              <h2 style={{ fontSize: 20, marginBottom: 8, color: '#FFFFFF', fontWeight: 700 }}>
                Welcome to Study Space
              </h2>
              <p style={{ color: '#9CA3AF' }}>Sign in to persist your document trees and research notebooks</p>
            </div>

            <div className="auth-tabs">
              <button
                type="button"
                className={`auth-tab ${tab === 'login' ? 'active' : ''}`}
                onClick={() => {
                  setTab('login')
                  setError('')
                }}
              >
                <LogIn size={14} />
                Login
              </button>
              <button
                type="button"
                className={`auth-tab ${tab === 'signup' ? 'active' : ''}`}
                onClick={() => {
                  setTab('signup')
                  setError('')
                }}
              >
                <UserPlus size={14} />
                Sign Up
              </button>
            </div>

            <form onSubmit={handleSubmit} className="auth-form">
              <div className="auth-field">
                <Mail size={16} />
                <input
                  type="email"
                  placeholder="Email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  autoFocus
                />
              </div>
              <div className="auth-field">
                <Lock size={16} />
                <input
                  type="password"
                  placeholder="Password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  minLength={6}
                />
              </div>

              {error && <div className="auth-error">{error}</div>}

              <button type="submit" className="auth-submit" disabled={loading}>
                {loading ? 'Please wait...' : tab === 'login' ? 'Login' : 'Create Account'}
              </button>

              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  margin: '16px 0',
                  width: '100%',
                }}
              >
                <hr style={{ flex: 1, border: 'none', borderTop: '1px solid #282C35' }} />
                <span style={{ padding: '0 10px', fontSize: 12, color: '#6B7280' }}>
                  OR
                </span>
                <hr style={{ flex: 1, border: 'none', borderTop: '1px solid #282C35' }} />
              </div>

              <button
                type="button"
                onClick={handleGoogleLogin}
                className="auth-google-btn"
                disabled={loading}
              >
                <img
                  src="https://www.google.com/favicon.ico"
                  alt="Google"
                  style={{ width: 16, height: 16 }}
                />
                Continue with Google
              </button>
            </form>

            <p className="auth-footer">
              {tab === 'login'
                ? 'No account? Click Sign Up above.'
                : 'Already have an account? Click Login above.'}
            </p>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
