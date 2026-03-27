import React, { useState } from 'react'
import LandingPage from './components/LandingPage'
import ReportForm from './components/ReportForm'
import ReportLoading from './components/ReportLoading'
import ReportView from './components/ReportView'

function App() {
  const [step, setStep] = useState('landing') // landing, form, loading, result, error
  const [formData, setFormData] = useState({ company: '', type: 'Market Research', geography: 'Global Markets' })
  const [reportData, setReportData] = useState(null)
  const [error, setError] = useState(null)

  const handleFormSubmit = async (data) => {
    setFormData(data)
    setStep('loading')
    setError(null)
    try {
      const res = await fetch('/api/reports/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      })
      if (!res.ok) {
        const errData = await res.json()
        throw new Error(errData.error || 'Server error')
      }
      const json = await res.json()
      setReportData(json)
      setStep('result')
    } catch (err) {
      console.error('Report generation failed:', err)
      setError(err.message)
      setStep('error')
    }
  }

  return (
    <>
      {step === 'landing' && <LandingPage onGenerateReport={() => setStep('form')} />}
      {step === 'form' && (
        <ReportForm
          onBack={() => setStep('landing')}
          onSubmit={handleFormSubmit}
          initialData={formData}
        />
      )}
      {step === 'loading' && <ReportLoading company={formData.company} />}
      {step === 'result' && (
        <ReportView
          report={reportData?.report}
          company={reportData?.company || formData.company}
          type={reportData?.type || formData.type}
          geography={reportData?.geography || formData.geography}
          onHome={() => setStep('landing')}
          onNewReport={() => setStep('form')}
        />
      )}
      {step === 'error' && (
        <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '40px', fontFamily: 'var(--font-sans)' }}>
          <span className="material-symbols-outlined" style={{ fontSize: '48px', color: '#d14646', marginBottom: '24px' }}>error</span>
          <h2 style={{ fontFamily: 'var(--font-serif)', fontSize: '2rem', color: '#0b253a', marginBottom: '16px' }}>Report Generation Failed</h2>
          <p style={{ color: 'var(--color-text-muted)', marginBottom: '32px', textAlign: 'center', maxWidth: '480px' }}>{error}</p>
          <div style={{ display: 'flex', gap: '16px' }}>
            <button className="btn-primary" onClick={() => setStep('form')}>Try Again</button>
            <button className="btn-secondary" onClick={() => setStep('landing')}>Go Home</button>
          </div>
        </div>
      )}
    </>
  )
}

export default App

