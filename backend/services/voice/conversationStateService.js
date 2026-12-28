const OPT_OUT_PATTERNS = [
  /\bopt\s*out\b/i,
  /\bstop\s+calling\b/i,
  /\bdo\s+not\s+call\b/i,
  /\bdon'?t\s+call\b/i,
  /\bremove\s+me\b/i,
  /\bplease\s+stop\b/i,
  /\bno\s+thanks,?\s+bye\b/i,
  /\bend\s+the\s+call\b/i,
  /\bhang\s+up\b/i,
  /\bi\s+want\s+to\s+stop\b/i,
];

const CONSENT_NO_PATTERNS = [
  /^\s*(no|nope|nah)\b/i,
  /\bi\s+do\s+not\s+consent\b/i,
  /\bi\s+don'?t\s+consent\b/i,
  /\bnot\s+comfortable\b/i,
  /\bdon'?t\s+record\b/i,
  /\bdo\s+not\s+record\b/i,
  /\bdecline\b/i,
];

const CONSENT_YES_PATTERNS = [
  /\byes\b/i,
  /\bsure\b/i,
  /\bi\s+consent\b/i,
  /\bi\s+agree\b/i,
  /\bgo\s+ahead\b/i,
  /\bokay\b/i,
  /\bok\b/i,
  /\bfine\b/i,
  /\bthat'?s\s+fine\b/i,
];

export function detectOptOut(utterance = '') {
  const text = String(utterance || '').trim();
  if (!text) return false;
  return OPT_OUT_PATTERNS.some((re) => re.test(text));
}

export function detectConsentResponse(utterance = '') {
  const text = String(utterance || '').trim();
  if (!text) return 'unclear';
  if (detectOptOut(text) || CONSENT_NO_PATTERNS.some((re) => re.test(text))) return 'declined';
  if (CONSENT_YES_PATTERNS.some((re) => re.test(text))) return 'granted';
  return 'unclear';
}

export function buildInitialInterviewState({ campaign, interviewPlan, interviewId, participantProfile = {} }) {
  const durationSeconds = (Number(interviewPlan.durationMinutes) || 15) * 60;
  return {
    campaignId: campaign.campaignId,
    interviewId,
    participantProfile: {
      segment: campaign.targetSegment,
      ...participantProfile,
    },
    approvedPlanSnapshot: {
      planId: interviewPlan.planId,
      version: interviewPlan.version,
      researchMode: interviewPlan.researchMode,
      durationMinutes: interviewPlan.durationMinutes,
      consentRequirements: interviewPlan.consentRequirements,
    },
    interviewGuide: interviewPlan.interviewGuide || [],
    conversationHistory: [],
    learningObjectives: (interviewPlan.learningObjectives || []).map((o) => ({
      objectiveId: o.objectiveId,
      description: o.description,
      status: 'unanswered',
    })),
    hypotheses: [],
    answeredQuestionIds: [],
    discoveredTopics: [],
    remainingTimeSeconds: durationSeconds,
    maxDurationSeconds: durationSeconds,
    questionsAsked: 0,
    consent: {
      disclosedAi: true,
      recordingConsent: false,
      optedOut: false,
      consentTimestamp: null,
      optOutAt: null,
    },
    stage: 'awaiting_consent', // awaiting_consent | active | closing | ended
    turnCounter: 0,
    elapsedStartMs: null,
  };
}

export function computeRemainingTimeSeconds(state, nowMs = Date.now()) {
  const maxSeconds = Number(state?.maxDurationSeconds) || 900;
  if (!state?.elapsedStartMs) return Number(state?.remainingTimeSeconds) || maxSeconds;
  const elapsed = Math.max(0, Math.floor((nowMs - state.elapsedStartMs) / 1000));
  return Math.max(0, maxSeconds - elapsed);
}

export function getOpeningQuestion(state) {
  const first = (state?.interviewGuide || []).find(
    (q) => !state.answeredQuestionIds?.includes(q.questionId)
  );
  return first || null;
}

export function applyTurnUpdatesToState(state, { latestParticipantText, agentDecision, nowIso = new Date().toISOString() }) {
  const nextHistory = [...(state.conversationHistory || [])];
  if (latestParticipantText) {
    nextHistory.push({ role: 'participant', text: latestParticipantText, timestamp: nowIso });
  }
  if (agentDecision?.nextQuestion) {
    nextHistory.push({ role: 'agent', text: agentDecision.nextQuestion, timestamp: nowIso });
  }

  const updatesById = new Map(
    (agentDecision?.objectiveUpdates || []).map((u) => [u.objectiveId, u.status])
  );
  const nextObjectives = (state.learningObjectives || []).map((o) =>
    updatesById.has(o.objectiveId) ? { ...o, status: updatesById.get(o.objectiveId) } : o
  );

  const answeredSet = new Set(state.answeredQuestionIds || []);
  if (agentDecision?.nextQuestion) {
    const matched = (state.interviewGuide || []).find(
      (q) => q.text.trim().toLowerCase() === agentDecision.nextQuestion.trim().toLowerCase()
    );
    if (matched) answeredSet.add(matched.questionId);
  }

  const isEnding = agentDecision?.action === 'end_interview';
  return {
    ...state,
    conversationHistory: nextHistory,
    learningObjectives: nextObjectives,
    answeredQuestionIds: Array.from(answeredSet),
    questionsAsked: (state.questionsAsked || 0) + (agentDecision?.nextQuestion && !isEnding ? 1 : 0),
    remainingTimeSeconds: computeRemainingTimeSeconds(state),
    stage: isEnding ? 'closing' : state.stage,
  };
}
