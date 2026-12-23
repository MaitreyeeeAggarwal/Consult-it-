import React from 'react'

export default function LandingPage({ onGenerateReport, onViewHistory, onViewSample }) {
  return (
    <>
      <div className="container">
        <nav className="navbar">
          <a href="/" className="nav-logo" onClick={(e) => e.preventDefault()}>ConsultIt.</a>
          <div className="nav-links">
            <a href="#history" className="nav-link" onClick={(e) => { e.preventDefault(); onViewHistory(); }}>My Research</a>
          </div>
          <button className="nav-btn" onClick={onViewHistory}>Saved Dossiers</button>
        </nav>
      </div>

      <section className="hero container">
        <h1 className="hero-title">
          Automated<br />
          Secondary Research.<br />
          <span className="hero-title-italic">In Minutes.</span>
        </h1>
        <p className="hero-subtitle">
          Sequoia-grade IC memos and McKinsey SCQA dossiers backed by SEC filings and live citations.
        </p>
        <div className="hero-actions">
          <button className="btn-primary" onClick={onGenerateReport}>Generate Report</button>
          <button className="btn-secondary" onClick={onViewSample}>View Sample</button>
        </div>

        <div className="hero-steps">
          <div className="step-item">
            <span className="material-symbols-outlined step-icon">search</span>
            <span className="step-text">Ground</span>
          </div>
          <div className="step-line"></div>
          <div className="step-item">
            <span className="material-symbols-outlined step-icon">hub</span>
            <span className="step-text">Analyze</span>
          </div>
          <div className="step-line"></div>
          <div className="step-item">
            <span className="material-symbols-outlined step-icon">description</span>
            <span className="step-text">Audit</span>
          </div>
        </div>
      </section>

      <section className="features-section">
        <div className="container">
          <h2 className="section-title">Precision-Engineered Intelligence</h2>
          
          <div className="cards-grid">
            <div className="feature-card light">
              <div className="card-icon">
                <span className="material-symbols-outlined" style={{fontSize: '32px'}}>verified</span>
              </div>
              <h3 className="card-title">Source-backed insights</h3>
              <p className="card-desc">
                Parallel web-search specialists and SEC EDGAR 10-K GAAP retrieval feed an automated citation auditor so facts and estimates stay clearly separated.
              </p>
            </div>
            
            <div className="feature-card dark">
              <div className="card-icon">
                <span className="material-symbols-outlined" style={{fontSize: '32px'}}>edit_document</span>
              </div>
              <h3 className="card-title">Structured executive exhibits</h3>
              <p className="card-desc">
                SCQA summaries, TAM/SAM/SOM sizing, financial bridges, 2×2 positioning matrices, 7 Powers audits, and Bull/Base/Bear scenarios ready for board review.
              </p>
            </div>
          </div>
        </div>
      </section>

      <section className="use-cases-section container">
        <div className="use-cases-grid">
          <div>
            <div className="uc-label">INVESTORS</div>
            <p className="uc-desc">Sequoia-style Why Now catalysts, pre-mortems, and scenario sensitivity.</p>
          </div>
          <div>
            <div className="uc-label">FOUNDERS &amp; STARTUPS</div>
            <p className="uc-desc">Triangulate TAM/SAM/SOM, competitor moats, and GTM ICP economics.</p>
          </div>
          <div>
            <div className="uc-label">CONSULTANTS</div>
            <p className="uc-desc">Pyramid Principle action titles and client-ready exhibits in minutes.</p>
          </div>
        </div>
      </section>

      <section className="cta-section">
        <div className="container">
          <h2 className="cta-title">Ready to evolve your research?</h2>
          <p className="cta-subtitle">Start your first grounded dossier in seconds.</p>
          <button className="btn-primary" onClick={onGenerateReport}>Get Started Free</button>
        </div>
      </section>

      <footer className="footer">
        <div className="container footer-inner">
          <div>
            <div className="footer-logo">ConsultIt.</div>
            <div className="footer-copy">&copy; 2026 ConsultIt AI</div>
          </div>
          <div className="footer-links">
            <a href="#sample" className="footer-link" onClick={(e) => { e.preventDefault(); onViewSample(); }}>Sample Dossier</a>
            <a href="#history" className="footer-link" onClick={(e) => { e.preventDefault(); onViewHistory(); }}>My Research</a>
            <a href="#start" className="footer-link" onClick={(e) => { e.preventDefault(); onGenerateReport(); }}>New Report</a>
          </div>
        </div>
      </footer>
    </>
  )
}
