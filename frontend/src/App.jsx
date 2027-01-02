import React, { useEffect, useState } from 'react'
import LandingPage from './components/LandingPage'
import AuthView from './components/AuthView'
import ReportForm from './components/ReportForm'
import ReportLoading from './components/ReportLoading'
import { SAMPLE_REPORT_PAYLOAD } from './data/sampleReport'
import { apiUrl } from './config/api'
import { supabase, isSupabaseAuthConfigured, authFetch } from './config/supabase'

import ReportView from './components/ReportView'
import ReportHistory from './components/ReportHistory'
import ResearchPlannerView from './components/ResearchPlannerView'
import PublicRecruitmentPage from './components/PublicRecruitmentPage'

class ViewErrorBoundary extends React.Component {
  constructor(props) {
    super(props)
    this.state = { hasError: false, message: '' }
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, message: error?.message || 'Unexpected rendering error.' }
  }

  componentDidCatch(error) {
    console.error('[ViewErrorBoundary] Caught view error:', error)
  }

  render() {
    if (this.state.hasError) {
      return (
        <div style={{ minHeight: '60vh', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '40px', fontFamily: 'var(--font-sans)', textAlign: 'center' }}>
          <h2 style={{ fontFamily: 'var(--font-serif)', fontSize: '1.6rem', color: '#0b253a', marginBottom: '10px' }}>
            Could not load this view
          </h2>
          <p style={{ color: '#52606d', fontSize: '0.9rem', maxWidth: '460px', marginBottom: '20px', lineHeight: 1.5 }}>
            {this.state.message}
          </p>
          <div style={{ display: 'flex', gap: '12px' }}>
            <button className="btn-primary" onClick={() => window.location.reload()}>
              Reload Page
            </button>
            <button
              className="btn-secondary"
              onClick={() => {
                this.setState({ hasError: false, message: '' })
                this.props.onHome?.()
              }}
            >
              Go Home
            </button>
          </div>
        </div>
      )
    }
    return this.props.children
  }
}

const CACHE_KEY = 'consultit_reports_cache'

function saveToLocalCache(entry) {
  try {
    const existing = JSON.parse(localStorage.getItem(CACHE_KEY) || '[]')
    const id = entry.content?.reportId || entry.id
    const filtered = existing.filter((item) => (item.content?.reportId || item.id) !== id)
    const updated = [entry, ...filtered].slice(0, 25)
    localStorage.setItem(CACHE_KEY, JSON.stringify(updated))
  } catch (e) {
    console.warn('Local cache write skipped:', e)
  }
}

function App() {
  const [step, setStep] = useState('landing') // landing, auth, form, loading, result, error, history, planner
  const [session, setSession] = useState(null)
  const [pendingStep, setPendingStep] = useState('form')

  useEffect(() => {
    if (!isSupabaseAuthConfigured || !supabase) return undefined
    supabase.auth.getSession().then(({ data }) => {
      setSession(data?.session || null)
    })
    const { data: listener } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession || null)
    })
    return () => {
      listener?.subscription?.unsubscribe()
    }
  }, [])

  const navigateProtected = (targetStep) => {
    if (isSupabaseAuthConfigured && !session) {
      setPendingStep(targetStep)
      setStep('auth')
      return
    }
    setStep(targetStep)
  }
  const [formData, setFormData] = useState({
    company: '',
    type: 'Entire Report',
    geography: 'Global Markets',
    city: '',
    website: '',
    description: '',
    knownCompetitors: '',
    depth: 'detailed',
  })
  const [reportData, setReportData] = useState(null)
  const [error, setError] = useState(null)
  const [errorCode, setErrorCode] = useState(null)
  const [persistenceStatus, setPersistenceStatus] = useState('PENDING') // SAVED | PENDING | FAILED
  const [persistenceError, setPersistenceError] = useState(null)
  const [streamStatus, setStreamStatus] = useState({
    stage: 'init',
    progress: 0,
    logs: [],
    sourcesCount: 0,
    secMatched: false,
  })

  // Ensure unique guest ID for persistence
  const [guestId] = useState(() => {
    let id = localStorage.getItem('consultit_guest_id')
    if (!id) {
      id = `guest_${Date.now()}_${Math.random().toString(36).slice(2, 11)}`
      localStorage.setItem('consultit_guest_id', id)
    }
    return id
  })

  const persistReportToRemote = async (payload, fallbackForm) => {
    setPersistenceStatus('PENDING')
    setPersistenceError(null)
    try {
      const saveRes = await authFetch(apiUrl('/api/reports/save'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          company: payload.company || fallbackForm.company,
          report: payload.report,
          report_type: payload.type || fallbackForm.type,
          geography: payload.geography || fallbackForm.geography,
          depth: payload.depth || fallbackForm.depth,
        }),
      })
      const saveJson = await saveRes.json().catch(() => ({}))
      if (!saveRes.ok) {
        throw new Error(saveJson?.error || saveJson?.details || `Save failed (${saveRes.status})`)
      }
      setPersistenceStatus('SAVED')
      setPersistenceError(null)
      saveToLocalCache({
        id: payload.report?.reportId || `local_${Date.now()}`,
        user_id: guestId,
        company: payload.company || fallbackForm.company,
        report_type: payload.type || fallbackForm.type,
        created_at: new Date().toISOString(),
        content: { ...payload.report, persistence_status: 'SAVED' },
      })
    } catch (e) {
      console.warn('Remote DB save failed (report preserved locally):', e.message)
      setPersistenceStatus('FAILED')
      setPersistenceError(e.message)
    }
  }

  const handleFormSubmit = async (data) => {
    setFormData(data)
    setStep('loading')
    setError(null)
    setErrorCode(null)
    setStreamStatus({
      stage: 'init',
      progress: 4,
      logs: [`[${new Date().toLocaleTimeString('en-US', { hour12: false })}] Connecting to ConsultIt Research Engine...`],
      sourcesCount: 0,
      secMatched: false,
    })

    try {
      const res = await fetch(apiUrl('/api/reports/generate-stream'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      })

      const contentType = res.headers.get('content-type') || ''

      if (!res.ok && contentType.includes('application/json')) {
        const errPayload = await res.json()
        const err = new Error(errPayload?.details || errPayload?.error || `Server error (${res.status})`)
        err.code = errPayload?.code
        throw err
      }

      if (!contentType.includes('text/event-stream') || !res.body) {
        const text = await res.text()
        throw new Error(text || `Unexpected server response (${res.status})`)
      }

      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      let finalPayload = null

      while (true) {
        const { value, done } = await reader.read()
        if (value) {
          buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n')
        }

        const rawEvents = buffer.split('\n\n')
        buffer = done ? '' : (rawEvents.pop() || '')

        for (const rawEvent of rawEvents) {
          const lines = rawEvent.split('\n')
          let eventName = 'message'
          let dataStr = ''

          for (const line of lines) {
            if (line.startsWith(':')) continue
            if (line.startsWith('event:')) {
              eventName = line.slice(6).trim()
            } else if (line.startsWith('data:')) {
              dataStr += line.slice(5).trim()
            }
          }

          if (!dataStr) continue
          const parsed = JSON.parse(dataStr)

          if (eventName === 'progress') {
            const timeStr = new Date().toLocaleTimeString('en-US', { hour12: false })
            setStreamStatus((prev) => ({
              stage: parsed.stage || prev.stage,
              progress: typeof parsed.progress === 'number' ? parsed.progress : prev.progress,
              sourcesCount: parsed.sourcesCount ?? prev.sourcesCount,
              secMatched: parsed.secMatched ?? prev.secMatched,
              logs: parsed.log ? [...prev.logs, `[${timeStr}] ${parsed.log}`] : prev.logs,
            }))
          } else if (eventName === 'complete') {
            finalPayload = parsed
          } else if (eventName === 'error') {
            const err = new Error(parsed.details || parsed.error || 'Research stream failed')
            err.code = parsed.code
            throw err
          }
        }

        if (done) break
      }

      if (!finalPayload?.report) {
        throw new Error('Research stream closed before completing the report.')
      }

      setReportData(finalPayload)
      setStep('result')

      // Save locally so history always works even if remote DB is offline
      saveToLocalCache({
        id: finalPayload.report?.reportId || `local_${Date.now()}`,
        user_id: guestId,
        company: finalPayload.company || data.company,
        report_type: finalPayload.type || data.type,
        created_at: new Date().toISOString(),
        content: finalPayload.report,
      })

      // Persist to Supabase with explicit SAVED / FAILED status (never silent)
      persistReportToRemote(finalPayload, data)
    } catch (err) {
      console.error('Report generation failed:', err)
      setError(err.message)
      setErrorCode(err.code || null)
      setStep('error')
    }
  }

  const [recruitToken, setRecruitToken] = useState(() => {
    try {
      return new URLSearchParams(window.location.search).get('recruit') || ''
    } catch {
      return ''
    }
  })

  if (recruitToken) {
    return (
      <PublicRecruitmentPage
        shareToken={recruitToken}
        onHome={() => {
          window.history.replaceState({}, '', window.location.pathname)
          setRecruitToken('')
          setStep('landing')
        }}
      />
    )
  }

  return (
    <>
      {step === 'landing' && (
        <LandingPage
          user={session?.user || null}
          onSignIn={() => {
            setPendingStep('landing')
            setStep('auth')
          }}
          onSignOut={async () => {
            if (supabase) await supabase.auth.signOut()
            setSession(null)
            setStep('landing')
          }}
          onGenerateReport={() => navigateProtected('form')}
          onViewHistory={() => navigateProtected('history')}
          onViewSample={() => {
            setReportData(SAMPLE_REPORT_PAYLOAD)
            setStep('result')
          }}
        />
      )}
      {step === 'auth' && (
        <AuthView
          onBack={() => setStep('landing')}
          onAuthenticated={(nextSession) => {
            setSession(nextSession)
            setStep(pendingStep || 'form')
          }}
        />
      )}
      {step === 'form' && (
        <ReportForm
          onBack={() => setStep('landing')}
          onSubmit={handleFormSubmit}
          initialData={formData}
        />
      )}
      {step === 'loading' && (
        <ReportLoading
          company={formData.company}
          depth={formData.depth}
          streamStatus={streamStatus}
        />
      )}
      {step === 'result' && (
        <ViewErrorBoundary onHome={() => setStep('landing')}>
          <ReportView
            report={reportData?.report}
            company={reportData?.company || formData.company}
            type={reportData?.type || formData.type}
            geography={reportData?.geography || formData.geography}
            depth={reportData?.depth || formData.depth}
            persistenceStatus={reportData?.report?.persistence_status === 'SAVED' ? 'SAVED' : persistenceStatus}
            persistenceError={persistenceError}
            onRetrySave={reportData ? () => persistReportToRemote(reportData, formData) : null}
            onSignIn={() => {
              setPendingStep('result')
              setStep('auth')
            }}
            onHome={() => setStep('landing')}
            onNewReport={() => setStep('form')}
            onViewHistory={() => setStep('history')}
            onPlanInterviews={() => setStep('planner')}
          />
        </ViewErrorBoundary>
      )}
      {step === 'planner' && (
        <ViewErrorBoundary onHome={() => setStep('landing')}>
          <ResearchPlannerView
            company={reportData?.company || formData.company}
            geography={reportData?.geography || formData.geography}
            dossier={reportData?.report}
            onBack={() => setStep('result')}
            onHome={() => setStep('landing')}
          />
        </ViewErrorBoundary>
      )}
      {step === 'error' && (
        <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '40px', fontFamily: 'var(--font-sans)' }}>
          <span
            className="material-symbols-outlined"
            style={{ fontSize: '48px', color: errorCode === 'INSUFFICIENT_SOURCES' ? '#ab8624' : '#d14646', marginBottom: '20px' }}
          >
            {errorCode === 'INSUFFICIENT_SOURCES' ? 'search_off' : 'error'}
          </span>
          <h2 style={{ fontFamily: 'var(--font-serif)', fontSize: '2rem', color: '#0b253a', marginBottom: '12px', textAlign: 'center' }}>
            {errorCode === 'INSUFFICIENT_SOURCES' ? 'Insufficient Verified Sources' : 'Report Generation Failed'}
          </h2>
          <p style={{ color: 'var(--color-text-muted)', marginBottom: '24px', textAlign: 'center', maxWidth: '540px', lineHeight: 1.6 }}>
            {error}
          </p>
          {errorCode === 'INSUFFICIENT_SOURCES' && (
            <div style={{ background: '#fdfaf3', border: '1px solid #e6dcc0', borderRadius: '8px', padding: '16px 20px', marginBottom: '28px', maxWidth: '520px', fontSize: '0.85rem', color: '#5e666e' }}>
              <strong style={{ color: '#0b253a', display: 'block', marginBottom: '6px' }}>Suggestions to ground this research:</strong>
              <ul style={{ margin: 0, paddingLeft: '18px', lineHeight: 1.6 }}>
                <li>Use the exact registered legal name (e.g., <em>Alphabet Inc.</em>)</li>
                <li>Enter a public stock ticker (e.g., <em>TSLA</em>, <em>NVDA</em>, <em>MSFT</em>)</li>
                <li>Include the company website domain (e.g., <em>example.com</em>) or broaden Geographic Scope to <em>Global Markets</em></li>
              </ul>
            </div>
          )}
          <div style={{ display: 'flex', gap: '16px' }}>
            <button className="btn-primary" onClick={() => setStep('form')}>
              {errorCode === 'INSUFFICIENT_SOURCES' ? 'Edit Company & Retry' : 'Try Again'}
            </button>
            <button className="btn-secondary" onClick={() => setStep('landing')}>Go Home</button>
          </div>
        </div>
      )}
      {step === 'history' && (
        <ViewErrorBoundary onHome={() => setStep('landing')}>
          <ReportHistory
            userId={guestId}
            onBack={() => setStep('landing')}
            onNewReport={() => setStep('form')}
            onSelectReport={(saved) => {
              setPersistenceStatus(saved.content?.persistence_status || 'SAVED')
              setPersistenceError(null)
              setReportData({
                company: saved.company,
                type: saved.report_type || saved.content?.meta?.type,
                geography: saved.content?.meta?.geography || 'Global Markets',
                depth: saved.content?.meta?.depth || 'detailed',
                report: saved.content,
              })
              setStep('result')
            }}
          />
        </ViewErrorBoundary>
      )}
    </>
  )
}

export default App
