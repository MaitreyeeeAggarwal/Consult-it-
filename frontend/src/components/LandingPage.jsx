import React, { useEffect, useRef, useState } from 'react'

const CAPABILITIES = [
  {
    eyebrow: 'SECONDARY RESEARCH',
    title: "Understand what's already out there.",
    description:
      'Company intelligence, market research, competitor analysis, financials and industry trends—grounded in SEC filings, live sources, and claim-level verification.',
    icon: 'travel_explore',
    badge: 'Available',
    variant: 'light',
  },
  {
    eyebrow: 'ACTIVE RESEARCH',
    title: "Find out what you're missing.",
    description:
      'AI-designed interviews, adaptive questions and real customer conversations built directly from your secondary research hypotheses and evidence gaps.',
    icon: 'record_voice_over',
    badge: 'Coming Soon · Planner in Early Access',
    variant: 'subtle',
  },
  {
    eyebrow: 'RESEARCH INTELLIGENCE',
    title: 'Turn evidence into action.',
    description:
      'Connect research findings, identify patterns and contradictions, evaluate strategic alternatives and produce actionable, auditable recommendations.',
    icon: 'alt_route',
    badge: 'Available',
    variant: 'dark',
  },
]

const WORKFLOW_STEPS = [
  {
    num: '01',
    title: 'Start with a research question.',
    desc: 'Define the company, market, target audience, and the exact decision your research needs to inform.',
  },
  {
    num: '02',
    title: 'Build a research foundation using secondary research.',
    desc: 'Gather filings, competitors, market sizing, and live citations into a verified, claim-audited dossier.',
  },
  {
    num: '03',
    title: 'Identify information gaps and generate interview questions.',
    desc: 'Separate what is already known from untested hypotheses and design neutral, behaviour-based interview guides.',
  },
  {
    num: '04',
    title: 'Gather real-world evidence through interviews.',
    desc: 'Capture firsthand workflows, failure modes, and spending behaviour through consenting customer conversations.',
    tag: 'Coming soon',
  },
  {
    num: '05',
    title: 'Combine findings and make better decisions.',
    desc: 'Weigh trade-offs across alternatives, expose contradictions, and commit with explicit KPIs and reversal triggers.',
  },
]

export default function LandingPage({
  onGenerateReport,
  onViewHistory,
  onViewSample,
  user = null,
  onSignIn,
  onSignOut,
}) {
  const [menuOpen, setMenuOpen] = useState(false)
  const menuRef = useRef(null)

  useEffect(() => {
    const handleOutside = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) {
        setMenuOpen(false)
      }
    }
    document.addEventListener('mousedown', handleOutside)
    return () => document.removeEventListener('mousedown', handleOutside)
  }, [])

  const initials = (() => {
    const raw = user?.user_metadata?.full_name || user?.email || ''
    if (!raw) return 'U'
    const parts = raw.split(/[\s@._-]+/).filter(Boolean)
    return (parts[0]?.[0] || 'U').toUpperCase() + (parts[1]?.[0] || '').toUpperCase()
  })()

  return (
    <>
      <div className="container">
        <nav className="navbar">
          <a href="/" className="nav-logo" onClick={(e) => e.preventDefault()}>ConsultIt.</a>
          <div className="nav-links">
            <a
              href="#workspace"
              className="nav-link"
              onClick={(e) => {
                e.preventDefault()
                onGenerateReport()
              }}
            >
              Research Workspace
            </a>
          </div>
          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <button className="nav-btn whitespace-nowrap" onClick={onViewHistory}>Saved Research</button>
            {user ? (
              <div className="relative" ref={menuRef}>
                <button
                  type="button"
                  onClick={() => setMenuOpen((prev) => !prev)}
                  aria-label="Account profile"
                  title={user.email || 'Account'}
                  className="w-9 h-9 rounded-full bg-[#0b253a] text-[#c8a84b] border border-[#c8a84b]/50 text-xs font-bold flex items-center justify-center hover:bg-[#173b59] transition-colors cursor-pointer"
                >
                  {initials}
                </button>
                {menuOpen && (
                  <div className="absolute right-0 mt-2 w-56 rounded-xl bg-white border border-gray-200 shadow-lg py-2 z-50 text-left">
                    <div className="px-3.5 py-2 border-b border-gray-100">
                      <div className="text-[10px] font-bold uppercase tracking-wider text-gray-400">Signed in as</div>
                      <div className="text-xs font-semibold text-[#0b253a] truncate mt-0.5">{user.email}</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false)
                        onGenerateReport()
                      }}
                      className="w-full px-3.5 py-2 text-left text-xs text-gray-700 hover:bg-[#fbfaf8] hover:text-[#0b253a]"
                    >
                      Research Workspace
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false)
                        onViewHistory()
                      }}
                      className="w-full px-3.5 py-2 text-left text-xs text-gray-700 hover:bg-[#fbfaf8] hover:text-[#0b253a]"
                    >
                      Saved Research
                    </button>
                    <div className="my-1 border-t border-gray-100" />
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false)
                        onSignOut?.()
                      }}
                      className="w-full px-3.5 py-2 text-left text-xs font-semibold text-red-700 hover:bg-red-50"
                    >
                      Sign Out
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <button
                type="button"
                onClick={onSignIn}
                className="px-4 py-2 rounded-lg bg-[#0b253a] text-white text-xs font-semibold hover:bg-[#173b59] transition-colors cursor-pointer"
              >
                Log in
              </button>
            )}
          </div>
        </nav>
      </div>

      <section className="hero container">
        <h1 className="hero-title">
          From research to<br />
          real-world insight.<br />
          <span className="hero-title-italic">And better decisions.</span>
        </h1>
        <p className="hero-subtitle">
          Research markets, uncover what you don&apos;t know, and talk to the people who matter. All in one intelligent research workspace.
        </p>
        <div className="hero-actions">
          <button className="btn-primary" onClick={onGenerateReport}>Start a Research Project</button>
          <button className="btn-secondary" onClick={onViewSample}>Explore a Sample</button>
        </div>

        <div className="hero-steps" aria-label="Research workflow">
          <div className="step-item">
            <span className="material-symbols-outlined step-icon">search</span>
            <span className="step-text">Discover</span>
          </div>
          <div className="step-line"></div>
          <div className="step-item">
            <span className="material-symbols-outlined step-icon">forum</span>
            <span className="step-text">Investigate</span>
          </div>
          <div className="step-line"></div>
          <div className="step-item">
            <span className="material-symbols-outlined step-icon">fact_check</span>
            <span className="step-text">Decide</span>
          </div>
        </div>
      </section>

      <section className="features-section">
        <div className="container">
          <div className="landing-section-head">
            <p className="landing-eyebrow">THREE CORE CAPABILITIES</p>
            <h2 className="section-title">One End-to-End Research Platform</h2>
          </div>

          <div className="cards-grid cards-grid-3">
            {CAPABILITIES.map((cap) => (
              <div key={cap.eyebrow} className={`feature-card ${cap.variant}`}>
                <div className="cap-header">
                  <div className="card-icon">
                    <span className="material-symbols-outlined" style={{ fontSize: '30px' }}>
                      {cap.icon}
                    </span>
                  </div>
                  <span
                    className={`cap-badge ${
                      cap.badge.includes('Coming') ? 'coming-soon' : cap.variant === 'dark' ? 'on-dark' : ''
                    }`}
                  >
                    {cap.badge}
                  </span>
                </div>
                <p className="cap-eyebrow">{cap.eyebrow}</p>
                <h3 className="card-title">{cap.title}</h3>
                <p className="card-desc">{cap.description}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="workflow-section">
        <div className="container">
          <div className="landing-section-head">
            <p className="landing-eyebrow">HOW IT WORKS</p>
            <h2 className="section-title">From Question to Defensible Decision</h2>
          </div>

          <div className="workflow-grid">
            {WORKFLOW_STEPS.map((step) => (
              <div key={step.num} className="workflow-step">
                <div className="workflow-step-top">
                  <span className="workflow-num">{step.num}</span>
                  {step.tag && <span className="workflow-tag">{step.tag}</span>}
                </div>
                <h3 className="workflow-title">{step.title}</h3>
                <p className="workflow-desc">{step.desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="use-cases-section">
        <div className="container">
          <div className="use-cases-grid">
            <div>
              <div className="uc-label">INVESTORS</div>
              <p className="uc-desc">
                Build conviction with audited secondary diligence, expose key unknowns before committing capital, and pressure-test investment theses against structured alternatives and scenarios.
              </p>
            </div>
            <div>
              <div className="uc-label">FOUNDERS &amp; STARTUPS</div>
              <p className="uc-desc">
                Move from market assumptions to real customer evidence—sizing reachable demand, mapping competitor moats, preparing better discovery interviews, and prioritizing high-leverage moves.
              </p>
            </div>
            <div>
              <div className="uc-label">CONSULTANTS</div>
              <p className="uc-desc">
                Go from brief to client-ready recommendation faster, with traceable citations, verified financial calculations, targeted interview guides, and transparent strategic trade-offs.
              </p>
            </div>
          </div>
        </div>
      </section>

      <section className="cta-section">
        <div className="container">
          <h2 className="cta-title">Ready to ask better questions?</h2>
          <p className="cta-subtitle">Start with what is known. Discover what isn&apos;t.</p>
          <button className="btn-primary" onClick={onGenerateReport}>Start Your Research</button>
        </div>
      </section>

      <footer className="footer">
        <div className="container footer-inner">
          <div>
            <div className="footer-logo">ConsultIt.</div>
            <div className="footer-copy">&copy; 2026 ConsultIt AI</div>
          </div>
          <div className="footer-links">
            <a href="#sample" className="footer-link" onClick={(e) => { e.preventDefault(); onViewSample(); }}>Explore a Sample</a>
            <a href="#history" className="footer-link" onClick={(e) => { e.preventDefault(); onViewHistory(); }}>Saved Research</a>
            <a href="#start" className="footer-link" onClick={(e) => { e.preventDefault(); onGenerateReport(); }}>Research Workspace</a>
          </div>
        </div>
      </footer>
    </>
  )
}
