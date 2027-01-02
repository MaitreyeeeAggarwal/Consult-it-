import React, { useEffect, useState } from 'react';
import { apiUrl } from '../config/api';

export default function PublicRecruitmentPage({ shareToken, onHome }) {
  const [brief, setBrief] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState(null);
  const [confirmation, setConfirmation] = useState(null);

  const [form, setForm] = useState({
    displayName: '',
    email: '',
    phoneE164: '',
    roleTitle: '',
    company: '',
    geography: '',
    segment: '',
    availability: '',
    contactConsentGranted: false,
    researchConsentPreference: 'granted',
    recordingConsentPreference: 'declined',
    transcriptionAcknowledged: false,
  });
  const [screeningAnswers, setScreeningAnswers] = useState({});

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadError(null);
    fetch(apiUrl(`/api/recruit/${encodeURIComponent(shareToken)}`))
      .then(async (res) => {
        const json = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(json?.error || 'Could not load recruitment page.');
        return json;
      })
      .then((data) => {
        if (!active) return;
        setBrief(data);
        setForm((prev) => ({ ...prev, segment: prev.segment || data.segments?.[0] || '' }));
      })
      .catch((err) => {
        if (!active) return;
        setLoadError(err.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [shareToken]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSubmitting(true);
    setSubmitError(null);
    try {
      const res = await fetch(apiUrl(`/api/recruit/${encodeURIComponent(shareToken)}/submit`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...form,
          screeningAnswers,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json?.error || 'Submission failed. Please check all required fields.');
      }
      setConfirmation(json);
    } catch (err) {
      setSubmitError(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-[#fcfbf9] flex items-center justify-center p-6 font-sans text-sm text-[#52606d]">
        Loading research invitation...
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="min-h-screen bg-[#fcfbf9] flex flex-col items-center justify-center p-6 text-center font-sans">
        <div className="max-w-md bg-white border border-[#e6dcc0] rounded-2xl p-8 space-y-4">
          <div className="text-lg font-serif font-bold text-[#0b253a]">ConsultIt.</div>
          <h1 className="text-xl font-serif text-[#0b253a]">Invitation Unavailable</h1>
          <p className="text-xs text-[#52606d] leading-relaxed">{loadError}</p>
          {onHome && (
            <button type="button" onClick={onHome} className="btn-secondary text-xs">
              Return to ConsultIt
            </button>
          )}
        </div>
      </div>
    );
  }

  if (confirmation) {
    return (
      <div className="min-h-screen bg-[#fcfbf9] flex flex-col items-center justify-center p-6 font-sans">
        <div className="max-w-lg w-full bg-white border border-[#d8d3c8] rounded-2xl p-8 space-y-4 shadow-sm">
          <div className="text-[10px] font-black uppercase tracking-widest text-[#8c7233]">
            ConsultIt Research Opt-In Confirmed
          </div>
          <h1 className="text-2xl font-serif text-[#0b253a]">Thank you, {form.displayName}.</h1>
          <p className="text-sm text-[#52606d] leading-relaxed">{confirmation.confirmationMessage}</p>
          <div className="bg-[#faf8f4] border border-[#e6dcc0] rounded-xl p-4 text-xs text-[#0b253a] space-y-1.5">
            <div>
              <strong>Eligibility Status:</strong> {String(confirmation.eligibilityStatus || '').toUpperCase()}
            </div>
            <div>
              <strong>Contact Permission:</strong> {String(confirmation.contactConsentStatus || '').toUpperCase()}
            </div>
            <div>
              <strong>Research Consent:</strong> {String(confirmation.researchConsentStatus || '').toUpperCase()}
            </div>
            <div>
              <strong>Audio Recording:</strong> {String(confirmation.recordingConsentStatus || '').toUpperCase()}
              {confirmation.recordingConsentStatus === 'declined' && (
                <span className="text-[#52606d]"> (you can still participate; live speech transcription is used during the call)</span>
              )}
            </div>
          </div>
          <p className="text-[11px] text-[#52606d]">
            Preferred availability recorded: <strong>{form.availability}</strong>. You may withdraw your consent at any time.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#fcfbf9] py-10 px-4 sm:px-6 font-sans text-[#0b253a]">
      <div className="max-w-2xl mx-auto space-y-6">
        <header className="space-y-2 border-b border-[#e6dcc0] pb-5">
          <div className="flex items-center justify-between">
            <span className="font-serif font-bold text-lg text-[#8c7233]">ConsultIt.</span>
            <span className="text-[10px] font-bold uppercase tracking-widest text-[#52606d]">
              Research Participation Form
            </span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-serif text-[#0b253a]">{brief.campaignName}</h1>
          <p className="text-xs sm:text-sm text-[#52606d] leading-relaxed">{brief.researchObjective}</p>
          <div className="flex flex-wrap gap-3 text-[11px] text-[#52606d] pt-1">
            <span>Est. duration: <strong>{brief.durationMinutes} min</strong></span>
            <span>Method: <strong>{String(brief.interviewMethod || '').replace(/_/g, ' ')}</strong></span>
            {brief.callingSchedule && <span>Window: <strong>{brief.callingSchedule}</strong></span>}
          </div>
        </header>

        <section className="bg-[#fdfaf3] border border-[#e6dcc0] rounded-xl p-4 text-xs text-[#3b4754] space-y-1.5 leading-relaxed">
          <div className="text-[10px] font-black uppercase tracking-wider text-[#8c7233]">
            Research Purpose, AI Disclosure &amp; Privacy Notice
          </div>
          <p>{brief.privacyNotice}</p>
        </section>

        <form onSubmit={handleSubmit} className="bg-white border border-[#e2ddd3] rounded-2xl p-6 space-y-5 shadow-sm">
          <div className="text-sm font-serif font-semibold text-[#0b253a] border-b border-gray-100 pb-2">
            1. Your Details
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div>
              <label className="block text-[10px] font-bold uppercase tracking-wider text-gray-500 mb-1">Full Name *</label>
              <input
                type="text"
                required
                value={form.displayName}
                onChange={(e) => setForm({ ...form, displayName: e.target.value })}
                className="w-full border border-gray-200 rounded-lg p-2.5 outline-none focus:border-[#c8a84b]"
              />
            </div>
            <div>
              <label className="block text-[10px] font-bold uppercase tracking-wider text-gray-500 mb-1">Work Email</label>
              <input
                type="email"
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                className="w-full border border-gray-200 rounded-lg p-2.5 outline-none focus:border-[#c8a84b]"
              />
            </div>
            <div>
              <label className="block text-[10px] font-bold uppercase tracking-wider text-gray-500 mb-1">Phone Number (E.164) *</label>
              <input
                type="tel"
                required
                placeholder="+61412345678"
                value={form.phoneE164}
                onChange={(e) => setForm({ ...form, phoneE164: e.target.value })}
                className="w-full border border-gray-200 rounded-lg p-2.5 outline-none focus:border-[#c8a84b]"
              />
            </div>
            <div>
              <label className="block text-[10px] font-bold uppercase tracking-wider text-gray-500 mb-1">Geography / City *</label>
              <input
                type="text"
                required
                placeholder="e.g. Sydney, Australia"
                value={form.geography}
                onChange={(e) => setForm({ ...form, geography: e.target.value })}
                className="w-full border border-gray-200 rounded-lg p-2.5 outline-none focus:border-[#c8a84b]"
              />
            </div>
            <div>
              <label className="block text-[10px] font-bold uppercase tracking-wider text-gray-500 mb-1">Current Role *</label>
              <input
                type="text"
                required
                value={form.roleTitle}
                onChange={(e) => setForm({ ...form, roleTitle: e.target.value })}
                className="w-full border border-gray-200 rounded-lg p-2.5 outline-none focus:border-[#c8a84b]"
              />
            </div>
            <div>
              <label className="block text-[10px] font-bold uppercase tracking-wider text-gray-500 mb-1">Company / Organisation</label>
              <input
                type="text"
                value={form.company}
                onChange={(e) => setForm({ ...form, company: e.target.value })}
                className="w-full border border-gray-200 rounded-lg p-2.5 outline-none focus:border-[#c8a84b]"
              />
            </div>
          </div>

          <div className="text-xs">
            <label className="block text-[10px] font-bold uppercase tracking-wider text-gray-500 mb-1">Participant Segment *</label>
            <select
              required
              value={form.segment}
              onChange={(e) => setForm({ ...form, segment: e.target.value })}
              className="w-full border border-gray-200 rounded-lg p-2.5 bg-white outline-none focus:border-[#c8a84b]"
            >
              {(brief.segments || []).map((seg) => (
                <option key={seg} value={seg}>{seg}</option>
              ))}
            </select>
          </div>

          {brief.screeningQuestions?.length > 0 && (
            <div className="space-y-3 pt-2">
              <div className="text-sm font-serif font-semibold text-[#0b253a] border-b border-gray-100 pb-2">
                2. Screening Questions
              </div>
              {brief.screeningQuestions.map((q) => (
                <div key={q.questionId} className="text-xs space-y-1">
                  <label className="block font-medium text-[#0b253a]">
                    {q.prompt} {q.required && <span className="text-red-600">*</span>}
                  </label>
                  {q.type === 'yes_no' ? (
                    <div className="flex gap-4 pt-1">
                      {['yes', 'no'].map((opt) => (
                        <label key={opt} className="flex items-center gap-1.5 cursor-pointer capitalize">
                          <input
                            type="radio"
                            name={q.questionId}
                            value={opt}
                            required={q.required}
                            checked={screeningAnswers[q.questionId] === opt}
                            onChange={(e) =>
                              setScreeningAnswers((prev) => ({ ...prev, [q.questionId]: e.target.value }))
                            }
                            className="accent-[#0b253a]"
                          />
                          <span>{opt}</span>
                        </label>
                      ))}
                    </div>
                  ) : (
                    <input
                      type="text"
                      required={q.required}
                      value={screeningAnswers[q.questionId] || ''}
                      onChange={(e) =>
                        setScreeningAnswers((prev) => ({ ...prev, [q.questionId]: e.target.value }))
                      }
                      className="w-full border border-gray-200 rounded-lg p-2.5 outline-none focus:border-[#c8a84b]"
                    />
                  )}
                </div>
              ))}
            </div>
          )}

          <div className="space-y-3 pt-2">
            <div className="text-sm font-serif font-semibold text-[#0b253a] border-b border-gray-100 pb-2">
              3. Preferred Call Time &amp; Separate Permissions
            </div>
            <div className="text-xs">
              <label className="block text-[10px] font-bold uppercase tracking-wider text-gray-500 mb-1">
                Suitable Call Time / Availability *
              </label>
              <input
                type="text"
                required
                placeholder="e.g. Tue–Thu 10:00 AM–1:00 PM AEST"
                value={form.availability}
                onChange={(e) => setForm({ ...form, availability: e.target.value })}
                className="w-full border border-gray-200 rounded-lg p-2.5 outline-none focus:border-[#c8a84b]"
              />
            </div>

            <div className="space-y-2.5 bg-[#faf8f4] border border-[#e6dcc0] rounded-xl p-4 text-xs">
              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  required
                  checked={form.contactConsentGranted}
                  onChange={(e) => setForm({ ...form, contactConsentGranted: e.target.checked })}
                  className="mt-0.5 accent-[#0b253a]"
                />
                <span>
                  <strong>Contact permission (required):</strong> I agree to be contacted at the phone number above to schedule and conduct this research interview.
                </span>
              </label>

              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  required
                  checked={form.transcriptionAcknowledged}
                  onChange={(e) => setForm({ ...form, transcriptionAcknowledged: e.target.checked })}
                  className="mt-0.5 accent-[#0b253a]"
                />
                <span>
                  <strong>Live speech transcription disclosure (required):</strong> I understand this AI voice interview uses live speech transcription during the call to process my answers.
                </span>
              </label>

              <div className="pt-2 border-t border-[#e6dcc0] space-y-2">
                <div className="font-semibold text-[#0b253a]">Research participation preference:</div>
                <div className="flex flex-wrap gap-4">
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="radio"
                      name="researchConsentPreference"
                      value="granted"
                      checked={form.researchConsentPreference === 'granted'}
                      onChange={(e) => setForm({ ...form, researchConsentPreference: e.target.value })}
                      className="accent-[#0b253a]"
                    />
                    <span>I consent to participate</span>
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="radio"
                      name="researchConsentPreference"
                      value="declined"
                      checked={form.researchConsentPreference === 'declined'}
                      onChange={(e) => setForm({ ...form, researchConsentPreference: e.target.value })}
                      className="accent-[#0b253a]"
                    />
                    <span>I decline participation</span>
                  </label>
                </div>
              </div>

              <div className="pt-2 border-t border-[#e6dcc0] space-y-2">
                <div className="font-semibold text-[#0b253a]">Optional audio recording permission:</div>
                <p className="text-[11px] text-[#52606d]">
                  Declining audio recording does <strong>not</strong> decline the research interview. Live speech transcription is still used during the voice call to process responses.
                </p>
                <div className="flex flex-wrap gap-4">
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="radio"
                      name="recordingConsentPreference"
                      value="granted"
                      checked={form.recordingConsentPreference === 'granted'}
                      onChange={(e) => setForm({ ...form, recordingConsentPreference: e.target.value })}
                      className="accent-[#0b253a]"
                    />
                    <span>Allow audio recording</span>
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="radio"
                      name="recordingConsentPreference"
                      value="declined"
                      checked={form.recordingConsentPreference === 'declined'}
                      onChange={(e) => setForm({ ...form, recordingConsentPreference: e.target.value })}
                      className="accent-[#0b253a]"
                    />
                    <span>No audio recording</span>
                  </label>
                </div>
              </div>
            </div>
          </div>

          {submitError && (
            <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">
              {submitError}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full py-3 rounded-lg bg-[#0b253a] text-white text-sm font-bold hover:bg-[#173b59] disabled:opacity-50 transition-colors"
          >
            {submitting ? 'Submitting...' : 'Submit Opt-In & Preferred Call Time'}
          </button>
        </form>
      </div>
    </div>
  );
}
