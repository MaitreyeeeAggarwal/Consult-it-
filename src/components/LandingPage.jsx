import React from 'react'

export default function LandingPage({ onGenerateReport }) {
  return (
    <>
      <div className="container">
        <nav className="navbar">
          <a href="/" className="nav-logo">ConsultIt.</a>
          <div className="nav-links">
            <a href="#templates" className="nav-link">Templates</a>
          </div>
          <button className="nav-btn">Login</button>
        </nav>
      </div>

      <section className="hero container">
        <h1 className="hero-title">
          Automated<br />
          Secondary Research.<br />
          <span className="hero-title-italic">In Minutes.</span>
        </h1>
        <p className="hero-subtitle">
          Get structured, source-backed company reports in seconds.
        </p>
        <div className="hero-actions">
          <button className="btn-primary" onClick={onGenerateReport}>Generate Report</button>
          <button className="btn-secondary">View Sample</button>
        </div>

        <div className="hero-steps">
          <div className="step-item">
            <span className="material-symbols-outlined step-icon">search</span>
            <span className="step-text">Search</span>
          </div>
          <div className="step-line"></div>
          <div className="step-item">
            <span className="material-symbols-outlined step-icon">hub</span>
            <span className="step-text">Analyze</span>
          </div>
          <div className="step-line"></div>
          <div className="step-item">
            <span className="material-symbols-outlined step-icon">description</span>
            <span className="step-text">Report</span>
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
                Every claim, figure, and trend is traceable to original sources. No hallucinations, only rigorous research.
              </p>
            </div>
            
            <div className="feature-card dark">
              <div className="card-icon">
                <span className="material-symbols-outlined" style={{fontSize: '32px'}}>edit_document</span>
              </div>
              <h3 className="card-title">Structured reports</h3>
              <p className="card-desc">
                Beautiful, professional white papers formatted for executive review immediately after analysis.
              </p>
            </div>
          </div>
        </div>
      </section>

      <section className="use-cases-section container">
        <div className="use-cases-grid">
          <div>
            <div className="uc-label">STUDENTS</div>
            <p className="uc-desc">Literature reviews and citation mapping simplified.</p>
          </div>
          <div>
            <div className="uc-label">STARTUPS</div>
            <p className="uc-desc">Map your market landscape and competitors in hours.</p>
          </div>
          <div>
            <div className="uc-label">CONSULTANTS</div>
            <p className="uc-desc">Turbo-charge secondary research with client-ready data.</p>
          </div>
        </div>
      </section>

      <section className="cta-section">
        <div className="container">
          <h2 className="cta-title">Ready to evolve your research?</h2>
          <p className="cta-subtitle">Start your first report in seconds.</p>
          <button className="btn-primary" onClick={onGenerateReport}>Get Started Free</button>
        </div>
      </section>

      <footer className="footer">
        <div className="container footer-inner">
          <div>
            <div className="footer-logo">ConsultIt.</div>
            <div className="footer-copy">&copy; 2024 ConsultIt</div>
          </div>
          <div className="footer-links">
            <a href="#" className="footer-link">Privacy Policy</a>
            <a href="#" className="footer-link">Terms</a>
            <a href="#" className="footer-link">Methodology</a>
          </div>
        </div>
      </footer>
    </>
  )
}
