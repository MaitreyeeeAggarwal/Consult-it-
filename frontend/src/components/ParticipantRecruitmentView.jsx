import React, { useCallback, useEffect, useState } from 'react';
import { apiUrl } from '../config/api';
import { authFetch } from '../config/supabase';

const STATUS_BADGE = {
  recruited: 'bg-slate-100 text-slate-700',
  screened: 'bg-blue-50 text-blue-700',
  approved: 'bg-emerald-50 text-emerald-700',
  scheduled: 'bg-indigo-50 text-indigo-700',
  interviewed: 'bg-[#fdfaf3] text-[#8c7233] border border-[#e6dcc0]',
  rejected: 'bg-red-50 text-red-700',
};

const CONSENT_BADGE = {
  granted: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  declined: 'bg-amber-50 text-amber-800 border-amber-200',
  revoked: 'bg-red-50 text-red-700 border-red-200',
  pending: 'bg-gray-50 text-gray-500 border-gray-200',
};

export default function ParticipantRecruitmentView({ campaignId, campaignName }) {
  const [dashboard, setDashboard] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [copied, setCopied] = useState(false);
  const [showAddForm, setShowAddForm] = useState(false);
  const [manual, setManual] = useState({
    displayName: '',
    email: '',
    phoneE164: '',
    roleTitle: '',
    company: '',
    geography: '',
    segment: '',
    recruitmentSource: 'referral',
    availability: '',
  });
  const [saving, setSaving] = useState(false);

  // Voice agent state: readiness, call launch modal, and live transcript viewer
  const [voiceHealth, setVoiceHealth] = useState(null);
  const [callTarget, setCallTarget] = useState(null); // participant selected for call
  const [callConfirmed, setCallConfirmed] = useState(false);
  const [calling, setCalling] = useState(false);
  const [callError, setCallError] = useState(null);
  const [callSuccess, setCallSuccess] = useState(null);
  const [activeInterviewId, setActiveInterviewId] = useState(null);
  const [interviewSession, setInterviewSession] = useState(null);
  const [loadingSession, setLoadingSession] = useState(false);

  const loadVoiceHealth = useCallback(async () => {
    try {
      const res = await fetch(apiUrl('/api/voice/health'));
      if (res.ok) setVoiceHealth(await res.json());
    } catch {
      // Non-fatal: voice banner just stays hidden
    }
  }, []);

  const loadInterviewSession = useCallback(async (interviewId) => {
    if (!interviewId) return;
    setLoadingSession(true);
    try {
      const res = await authFetch(apiUrl(`/api/voice/interviews/${encodeURIComponent(interviewId)}`));
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.error || 'Failed to load interview session.');
      setInterviewSession(json);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoadingSession(false);
    }
  }, []);

  useEffect(() => {
    loadVoiceHealth();
  }, [loadVoiceHealth]);

  useEffect(() => {
    if (!activeInterviewId) return undefined;
    loadInterviewSession(activeInterviewId);
    const interval = setInterval(() => {
      loadInterviewSession(activeInterviewId);
    }, 5000);
    return () => clearInterval(interval);
  }, [activeInterviewId, loadInterviewSession]);

  const handleLaunchPilotCall = async (e) => {
    e.preventDefault();
    if (!callTarget || !callConfirmed) return;
    setCalling(true);
    setCallError(null);
    setCallSuccess(null);
    try {
      const idempotencyKey = `call_${campaignId}_${callTarget.participantId}_${Date.now()}`;
      const res = await authFetch(apiUrl('/api/voice/calls'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          campaignId,
          participantId: callTarget.participantId,
          toPhoneNumber: callTarget.phoneE164,
          participantName: callTarget.displayName || undefined,
          idempotencyKey,
          contactConsent: {
            granted: true,
            consentSource:
              callTarget.recruitmentSource === 'shareable_link'
                ? 'shareable_recruitment_form'
                : 'verified_manual_opt_in',
            purpose: 'Conduct consented pilot AI research interview',
            wordingShown:
              'I agree to be contacted at the phone number provided to schedule and conduct this research interview.',
            grantedAt: new Date().toISOString(),
          },
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json?.error || 'Failed to initiate pilot call.');
      }
      setCallSuccess(
        `Pilot call initiated for ${callTarget.displayName} (Call SID: ${json.callSid || 'pending'}). Opening live transcript...`
      );
      setCallTarget(null);
      setCallConfirmed(false);
      await loadDashboard();
      if (json.interviewId) {
        setActiveInterviewId(json.interviewId);
      }
    } catch (err) {
      setCallError(err.message);
    } finally {
      setCalling(false);
    }
  };

  const loadDashboard = useCallback(async () => {
    if (!campaignId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await authFetch(apiUrl(`/api/campaigns/${encodeURIComponent(campaignId)}/recruitment/dashboard`));
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.error || 'Failed to load recruitment dashboard.');
      setDashboard(json);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [campaignId]);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  const shareUrl = dashboard?.brief?.shareToken
    ? `${window.location.origin}/?recruit=${encodeURIComponent(dashboard.brief.shareToken)}`
    : '';

  const handleCopy = async () => {
    if (!shareUrl) return;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      window.prompt('Copy recruitment link:', shareUrl);
    }
  };

  const handleStatusChange = async (participantId, updates) => {
    setError(null);
    try {
      const res = await authFetch(
        apiUrl(`/api/campaigns/${encodeURIComponent(campaignId)}/recruitment/participants/${encodeURIComponent(participantId)}`),
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(updates),
        }
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.error || 'Failed to update participant.');
      await loadDashboard();
    } catch (err) {
      setError(err.message);
    }
  };

  const handleAddManual = async (e) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const res = await authFetch(
        apiUrl(`/api/campaigns/${encodeURIComponent(campaignId)}/recruitment/participants`),
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(manual),
        }
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.error || 'Failed to add participant.');
      setManual({
        displayName: '',
        email: '',
        phoneE164: '',
        roleTitle: '',
        company: '',
        geography: '',
        segment: '',
        recruitmentSource: 'referral',
        availability: '',
      });
      setShowAddForm(false);
      await loadDashboard();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  if (!campaignId) {
    return (
      <div className="bg-white border border-dashed border-gray-300 rounded-2xl p-8 text-center text-xs text-gray-500">
        Save a Pilot Campaign configuration first to generate a Recruitment Brief and shareable opt-in link.
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {error && (
        <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-800">{error}</div>
      )}

      {callSuccess && (
        <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 flex items-center justify-between gap-2">
          <span>{callSuccess}</span>
          <button type="button" onClick={() => setCallSuccess(null)} className="text-[10px] font-bold underline">
            Dismiss
          </button>
        </div>
      )}

      {/* Voice Agent Readiness Banner */}
      {voiceHealth?.twilio && (
        <div
          className={`rounded-xl border px-4 py-2.5 text-xs flex flex-wrap items-center justify-between gap-2 ${
            voiceHealth.twilio.configured
              ? 'bg-emerald-50/70 border-emerald-200 text-emerald-900'
              : 'bg-amber-50/80 border-amber-200 text-amber-900'
          }`}
        >
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-bold uppercase text-[10px] tracking-wider">
              Twilio Voice Agent: {voiceHealth.twilio.configured ? 'Ready' : 'Not Fully Configured'}
            </span>
            {voiceHealth.twilio.testMode && (
              <span className="px-2 py-0.5 rounded-full bg-white/80 border border-current text-[9px] font-bold uppercase">
                Test Mode {voiceHealth.twilio.hasTestAllowlist ? 'Allowlist Active' : 'Allowlist Empty'}
              </span>
            )}
          </div>
          {!voiceHealth.twilio.configured && voiceHealth.twilio.missing?.length > 0 && (
            <span className="text-[10px]">
              Missing env: <strong>{voiceHealth.twilio.missing.join(', ')}</strong>
            </span>
          )}
        </div>
      )}

      {/* Shareable Link & Brief Summary */}
      <div className="bg-white border border-gray-200 rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="text-[10px] font-black uppercase tracking-widest text-[#8c7233]">
              Participant Recruitment Stage · {campaignName || campaignId}
            </div>
            <h3 className="text-xl font-serif text-[#0b253a] mt-0.5">
              Recruitment Brief &amp; Shareable Opt-In Link
            </h3>
            <p className="text-xs text-gray-500 mt-1">
              Target counts are planning assumptions, not evidence of participant availability. Share this opt-in link with real candidates to screen and collect separate permissions.
            </p>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setShowAddForm((v) => !v)}
              className="px-3 py-1.5 rounded-lg border border-gray-200 text-xs font-semibold text-[#0b253a] hover:bg-gray-50"
            >
              {showAddForm ? 'Close Form' : '+ Add Contact'}
            </button>
            <button
              type="button"
              onClick={loadDashboard}
              disabled={loading}
              className="px-3 py-1.5 rounded-lg border border-gray-200 text-xs font-semibold text-[#0b253a] hover:bg-gray-50"
            >
              {loading ? 'Refreshing...' : 'Refresh'}
            </button>
          </div>
        </div>

        {shareUrl && (
          <div className="flex flex-wrap items-center gap-2 bg-[#fdfaf3] border border-[#e6dcc0] rounded-xl p-3">
            <input
              type="text"
              readOnly
              value={shareUrl}
              className="flex-1 min-w-[220px] bg-transparent text-xs text-[#0b253a] outline-none font-mono"
            />
            <button
              type="button"
              onClick={handleCopy}
              className="px-3 py-1.5 rounded-lg bg-[#0b253a] text-white text-xs font-bold hover:bg-[#173b59]"
            >
              {copied ? 'Copied ✓' : 'Copy Link'}
            </button>
            <a
              href={shareUrl}
              target="_blank"
              rel="noreferrer"
              className="px-3 py-1.5 rounded-lg border border-[#c8a84b] text-[#8c7233] text-xs font-bold hover:bg-[#faf4e4]"
            >
              Preview Form ↗
            </a>
          </div>
        )}

        {/* Segment Quota Planning Table */}
        {dashboard?.quotaProgress?.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="border-b border-gray-200 text-[10px] uppercase tracking-wider text-gray-500 text-left">
                  <th className="py-2 pr-3">Target Segment</th>
                  <th className="py-2 px-3">Recruited</th>
                  <th className="py-2 pl-3">Target (Assumption)</th>
                </tr>
              </thead>
              <tbody>
                {dashboard.quotaProgress.map((q, idx) => (
                  <tr key={idx} className="border-b border-gray-100">
                    <td className="py-2 pr-3 font-medium text-[#0b253a]">{q.segment}</td>
                    <td className="py-2 px-3">{q.recruitedCount}</td>
                    <td className="py-2 pl-3 text-gray-600">{q.targetCount}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Recruitment Funnel Counts */}
      {dashboard?.funnel && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
          {[
            ['recruited', 'Recruited'],
            ['screened', 'Screened'],
            ['approved', 'Approved'],
            ['scheduled', 'Scheduled'],
            ['interviewed', 'Interviewed'],
            ['rejected', 'Rejected'],
          ].map(([key, label]) => (
            <div key={key} className="bg-white border border-gray-200 rounded-xl p-3 text-center">
              <div className="text-xl font-serif font-bold text-[#0b253a]">{dashboard.funnel[key] ?? 0}</div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-gray-500">{label}</div>
            </div>
          ))}
        </div>
      )}

      {/* Manual Participant Form */}
      {showAddForm && (
        <form onSubmit={handleAddManual} className="bg-white border border-[#e6dcc0] rounded-2xl p-5 space-y-3 text-xs">
          <div className="font-serif text-base text-[#0b253a]">Add Manually Recruited Contact</div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <input required placeholder="Full name *" value={manual.displayName} onChange={(e) => setManual({ ...manual, displayName: e.target.value })} className="border border-gray-200 rounded-lg p-2" />
            <input placeholder="Email" type="email" value={manual.email} onChange={(e) => setManual({ ...manual, email: e.target.value })} className="border border-gray-200 rounded-lg p-2" />
            <input placeholder="Phone (+61...)" value={manual.phoneE164} onChange={(e) => setManual({ ...manual, phoneE164: e.target.value })} className="border border-gray-200 rounded-lg p-2" />
            <input placeholder="Role" value={manual.roleTitle} onChange={(e) => setManual({ ...manual, roleTitle: e.target.value })} className="border border-gray-200 rounded-lg p-2" />
            <input placeholder="Company" value={manual.company} onChange={(e) => setManual({ ...manual, company: e.target.value })} className="border border-gray-200 rounded-lg p-2" />
            <input placeholder="Geography" value={manual.geography} onChange={(e) => setManual({ ...manual, geography: e.target.value })} className="border border-gray-200 rounded-lg p-2" />
            <input placeholder="Segment" value={manual.segment} onChange={(e) => setManual({ ...manual, segment: e.target.value })} className="border border-gray-200 rounded-lg p-2" />
            <input placeholder="Source (referral, linkedin...)" value={manual.recruitmentSource} onChange={(e) => setManual({ ...manual, recruitmentSource: e.target.value })} className="border border-gray-200 rounded-lg p-2" />
            <input placeholder="Availability" value={manual.availability} onChange={(e) => setManual({ ...manual, availability: e.target.value })} className="border border-gray-200 rounded-lg p-2" />
          </div>
          <button type="submit" disabled={saving} className="px-4 py-2 rounded-lg bg-[#0b253a] text-white font-bold hover:bg-[#173b59] disabled:opacity-50">
            {saving ? 'Saving...' : 'Save Participant'}
          </button>
        </form>
      )}

      {/* Participant Database Table */}
      <div className="bg-white border border-gray-200 rounded-2xl p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h4 className="font-serif text-lg text-[#0b253a]">
            Participant Database ({dashboard?.participants?.length || 0})
          </h4>
          <span className="text-[10px] text-gray-500">
            Contact, research, and recording permissions are tracked independently.
          </span>
        </div>

        {!dashboard?.participants?.length ? (
          <p className="text-xs text-gray-500 py-6 text-center">
            No participants recruited yet. Share the opt-in link above or add a pilot contact manually.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse min-w-[760px]">
              <thead>
                <tr className="border-b border-gray-200 text-[10px] uppercase tracking-wider text-gray-500 text-left">
                  <th className="py-2 pr-3">Participant</th>
                  <th className="py-2 px-2">Segment / Source</th>
                  <th className="py-2 px-2">Status</th>
                  <th className="py-2 px-2">Permissions (C / R / Rec)</th>
                  <th className="py-2 px-2">Availability</th>
                  <th className="py-2 pl-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {dashboard.participants.map((p) => (
                  <tr key={p.participantId} className="border-b border-gray-100 align-top">
                    <td className="py-3 pr-3">
                      <div className="font-semibold text-[#0b253a]">{p.displayName || 'Unnamed'}</div>
                      <div className="text-[11px] text-gray-500">
                        {[p.roleTitle, p.company].filter(Boolean).join(' · ') || '—'}
                      </div>
                      <div className="text-[10px] text-gray-400">
                        {[p.geography, p.email, p.phoneE164].filter(Boolean).join(' · ')}
                      </div>
                    </td>
                    <td className="py-3 px-2">
                      <div className="text-[#0b253a]">{p.segment || '—'}</div>
                      <div className="text-[10px] text-gray-400 uppercase">{p.recruitmentSource}</div>
                    </td>
                    <td className="py-3 px-2">
                      <span className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${STATUS_BADGE[p.effectiveStatus] || STATUS_BADGE.recruited}`}>
                        {p.effectiveStatus}
                      </span>
                      {p.screeningNotes && (
                        <div className="text-[10px] text-gray-500 mt-1 max-w-[160px]">{p.screeningNotes}</div>
                      )}
                    </td>
                    <td className="py-3 px-2">
                      <div className="flex flex-wrap gap-1">
                        <span className={`px-1.5 py-0.5 rounded border text-[9px] font-bold uppercase ${CONSENT_BADGE[p.contactConsentStatus] || CONSENT_BADGE.pending}`}>
                          C:{p.contactConsentStatus}
                        </span>
                        <span className={`px-1.5 py-0.5 rounded border text-[9px] font-bold uppercase ${CONSENT_BADGE[p.researchConsentStatus] || CONSENT_BADGE.pending}`}>
                          R:{p.researchConsentStatus}
                        </span>
                        <span className={`px-1.5 py-0.5 rounded border text-[9px] font-bold uppercase ${CONSENT_BADGE[p.recordingConsentStatus] || CONSENT_BADGE.pending}`}>
                          Rec:{p.recordingConsentStatus}
                        </span>
                      </div>
                    </td>
                    <td className="py-3 px-2 text-gray-600">
                      <div>{p.availability || '—'}</div>
                      {p.interviewCount > 0 && (
                        <div className="text-[10px] text-[#8c7233] font-semibold mt-0.5">
                          {p.interviewCount} call(s)
                        </div>
                      )}
                    </td>
                    <td className="py-3 pl-2 text-right space-x-1 whitespace-nowrap">
                      {p.contactConsentStatus === 'granted' &&
                        p.phoneE164 &&
                        !p.optedOut &&
                        p.effectiveStatus !== 'rejected' && (
                          <button
                            type="button"
                            onClick={() => {
                              setCallTarget(p);
                              setCallConfirmed(false);
                              setCallError(null);
                            }}
                            className="px-2 py-1 rounded bg-[#8c7233] text-white text-[10px] font-bold hover:bg-[#735c26]"
                          >
                            Call
                          </button>
                        )}
                      {p.interviewHistory?.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setActiveInterviewId(p.interviewHistory[0].interviewId)}
                          className="px-2 py-1 rounded border border-[#c8a84b] text-[#8c7233] text-[10px] font-bold hover:bg-[#fdfaf3]"
                        >
                          Transcript
                        </button>
                      )}
                      {p.effectiveStatus !== 'approved' && p.effectiveStatus !== 'interviewed' && (
                        <button
                          type="button"
                          onClick={() =>
                            handleStatusChange(p.participantId, {
                              recruitmentStatus: 'approved',
                              eligibilityStatus: 'eligible',
                            })
                          }
                          className="px-2 py-1 rounded bg-emerald-700 text-white text-[10px] font-bold hover:bg-emerald-800"
                        >
                          Approve
                        </button>
                      )}
                      {p.effectiveStatus === 'approved' && (
                        <button
                          type="button"
                          onClick={() =>
                            handleStatusChange(p.participantId, {
                              recruitmentStatus: 'scheduled',
                            })
                          }
                          className="px-2 py-1 rounded bg-[#0b253a] text-white text-[10px] font-bold hover:bg-[#173b59]"
                        >
                          Mark Scheduled
                        </button>
                      )}
                      {p.effectiveStatus !== 'rejected' && p.effectiveStatus !== 'interviewed' && (
                        <button
                          type="button"
                          onClick={() =>
                            handleStatusChange(p.participantId, {
                              recruitmentStatus: 'rejected',
                              eligibilityStatus: 'ineligible',
                            })
                          }
                          className="px-2 py-1 rounded border border-red-200 text-red-700 text-[10px] font-bold hover:bg-red-50"
                        >
                          Reject
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Pilot Call Confirmation Drawer */}
      {callTarget && (
        <div className="bg-[#fdfaf3] border-2 border-[#c8a84b] rounded-2xl p-5 space-y-4 text-xs">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="text-[10px] font-black uppercase tracking-widest text-[#8c7233]">
                Start Consented Pilot Call
              </div>
              <h4 className="text-lg font-serif text-[#0b253a] mt-0.5">
                {callTarget.displayName} ({callTarget.phoneE164})
              </h4>
              <p className="text-[11px] text-gray-600 mt-0.5">
                Segment: <strong>{callTarget.segment || 'Unassigned'}</strong> · Availability: <strong>{callTarget.availability || 'Not specified'}</strong>
              </p>
            </div>
            <button
              type="button"
              onClick={() => setCallTarget(null)}
              className="text-gray-400 hover:text-gray-700 font-bold"
            >
              ✕
            </button>
          </div>

          <div className="bg-white border border-[#e6dcc0] rounded-xl p-3 text-[11px] text-gray-700 space-y-1">
            <div><strong>Contact Permission:</strong> {callTarget.contactConsentStatus.toUpperCase()}</div>
            <div><strong>Research Consent:</strong> {callTarget.researchConsentStatus.toUpperCase()} (re-verified live on the call)</div>
            <div><strong>Audio Recording:</strong> {callTarget.recordingConsentStatus.toUpperCase()} (declining audio recording does not block live speech transcription)</div>
            <div className="text-[10px] text-amber-800 pt-1">
              In test mode, Twilio will only dial numbers listed in <code>VOICE_TEST_ALLOWLIST</code>. Session is persisted in Supabase before dialing.
            </div>
          </div>

          {callError && (
            <div className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-red-800 text-[11px]">
              {callError}
            </div>
          )}

          <form onSubmit={handleLaunchPilotCall} className="space-y-3">
            <label className="flex items-start gap-2 cursor-pointer">
              <input
                type="checkbox"
                required
                checked={callConfirmed}
                onChange={(e) => setCallConfirmed(e.target.checked)}
                className="mt-0.5 accent-[#0b253a]"
              />
              <span>
                I confirm this participant has granted contact permission, is within the approved calling window, and understands this is an AI research interviewer using live speech transcription.
              </span>
            </label>
            <div className="flex gap-2">
              <button
                type="submit"
                disabled={calling || !callConfirmed}
                className="px-4 py-2 rounded-lg bg-[#0b253a] text-white font-bold hover:bg-[#173b59] disabled:opacity-50"
              >
                {calling ? 'Initiating Call...' : 'Place Single Pilot Call'}
              </button>
              <button
                type="button"
                onClick={() => setCallTarget(null)}
                className="px-4 py-2 rounded-lg border border-gray-300 text-gray-700 font-semibold hover:bg-gray-50"
              >
                Cancel
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Live Call Status, Transcript & Evidence Viewer */}
      {activeInterviewId && (
        <div className="bg-white border border-[#0b253a]/20 rounded-2xl p-5 space-y-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-100 pb-3">
            <div>
              <div className="text-[10px] font-black uppercase tracking-widest text-[#8c7233]">
                Live Interview Transcript &amp; Evidence
              </div>
              <div className="text-base font-serif text-[#0b253a]">
                Session {activeInterviewId}
                {interviewSession?.status && (
                  <span className="ml-2 px-2 py-0.5 rounded-full text-[9px] font-sans font-bold uppercase bg-blue-50 text-blue-800 border border-blue-200">
                    {interviewSession.status}
                  </span>
                )}
              </div>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => loadInterviewSession(activeInterviewId)}
                disabled={loadingSession}
                className="px-3 py-1 rounded-lg border border-gray-200 font-semibold text-[#0b253a] hover:bg-gray-50"
              >
                {loadingSession ? 'Refreshing...' : 'Refresh'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveInterviewId(null);
                  setInterviewSession(null);
                }}
                className="px-3 py-1 rounded-lg border border-gray-200 text-gray-600 hover:bg-gray-50"
              >
                Close
              </button>
            </div>
          </div>

          {interviewSession && (
            <>
              <div className="flex flex-wrap gap-3 text-[11px] text-gray-600">
                <span>Call SID: <strong className="font-mono">{interviewSession.callSid || 'pending'}</strong></span>
                <span>Plan: <strong>v{interviewSession.interviewPlanVersion}</strong></span>
                {interviewSession.durationSeconds != null && (
                  <span>Duration: <strong>{interviewSession.durationSeconds}s</strong></span>
                )}
                {interviewSession.completionReason && (
                  <span>Reason: <strong>{interviewSession.completionReason}</strong></span>
                )}
              </div>

              {interviewSession.consent && (
                <div className="flex flex-wrap gap-2 text-[10px]">
                  <span className="px-2 py-0.5 rounded bg-gray-100 text-gray-700 font-bold uppercase">
                    AI Disclosed: {interviewSession.consent.disclosedAi ? 'Yes' : 'No'}
                  </span>
                  <span className="px-2 py-0.5 rounded bg-gray-100 text-gray-700 font-bold uppercase">
                    Research Consent: {interviewSession.consent.researchConsent ? 'Granted' : 'Pending'}
                  </span>
                  <span className="px-2 py-0.5 rounded bg-gray-100 text-gray-700 font-bold uppercase">
                    Audio Recording: {interviewSession.consent.recordingConsent ? 'Granted' : 'Declined/Off'}
                  </span>
                  {interviewSession.consent.optedOut && (
                    <span className="px-2 py-0.5 rounded bg-red-100 text-red-800 font-bold uppercase">
                      Opted Out
                    </span>
                  )}
                </div>
              )}

              <div className="space-y-2 max-h-[340px] overflow-y-auto pr-1">
                {!interviewSession.turns?.length ? (
                  <p className="text-gray-500 italic py-4 text-center">
                    Waiting for call to connect and transcript turns to arrive... (auto-refreshes every 5s)
                  </p>
                ) : (
                  interviewSession.turns.map((t) => (
                    <div
                      key={t.turn_id || `${t.turn_index}-${t.role}`}
                      className={`p-3 rounded-xl border ${
                        t.role === 'agent'
                          ? 'bg-[#fdfaf3] border-[#e6dcc0]'
                          : 'bg-slate-50 border-slate-200'
                      }`}
                    >
                      <div className="text-[9px] font-black uppercase tracking-wider text-[#8c7233] mb-0.5">
                        {t.role === 'agent' ? 'ConsultIt AI Interviewer' : 'Participant'} · Turn {t.turn_index}
                      </div>
                      <div className="text-[#0b253a] leading-relaxed">{t.text}</div>
                    </div>
                  ))
                )}
              </div>

              {interviewSession.evidence?.length > 0 && (
                <div className="pt-3 border-t border-gray-100 space-y-2">
                  <div className="text-[10px] font-black uppercase tracking-widest text-emerald-700">
                    Extracted Primary Evidence ({interviewSession.evidence.length})
                  </div>
                  {interviewSession.evidence.map((ev, idx) => (
                    <div key={ev.evidence_id || idx} className="p-3 rounded-xl bg-emerald-50/50 border border-emerald-200 space-y-1">
                      <div className="font-semibold text-[#0b253a]">{ev.claim}</div>
                      <blockquote className="text-[11px] italic text-gray-600 pl-2 border-l-2 border-emerald-400">
                        “{ev.supporting_quote}”
                      </blockquote>
                      <div className="text-[10px] text-gray-500 uppercase">
                        {ev.evidence_type} · Confidence: {ev.confidence} · Origin: real_primary
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
