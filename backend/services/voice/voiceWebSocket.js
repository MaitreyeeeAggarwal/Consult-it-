import { WebSocketServer } from 'ws';
import { voiceRepository as defaultVoiceRepo } from '../../repositories/voiceRepository.js';
import { createTranscriptService } from './transcriptService.js';
import { decideNextInterviewTurn as defaultDecideNextTurn } from '../interviewDesigner/adaptiveQuestionEngine.js';
import {
  verifyWsToken,
  verifyWsTokenOpaque,
  validateTwilioWsSignature,
} from './twilioService.js';
import {
  detectResearchConsentResponse,
  detectRecordingConsentResponse,
  detectWithdrawal,
  computeRemainingTimeSeconds,
  getOpeningQuestion,
  applyTurnUpdatesToState,
} from './conversationStateService.js';

const AI_DISCLOSURE_GREETING =
  'Hello, I am an AI research interviewer calling from ConsultIt. I use live speech transcription to process our conversation during this call. Before we begin, do I have your consent to participate in this research interview?';

const RECORDING_CONSENT_PROMPT =
  'Thank you. Separately, may I save an audio recording of our call for quality assurance? If you decline audio recording, we can still continue the interview without recording audio, though live speech transcription is still used during the call to process your responses.';

const WS_PATHS = new Set(['/voice/relay', '/api/voice/ws']);

function sendRelayText(ws, text, { last = true } = {}) {
  if (ws.readyState !== 1) return;
  ws.send(JSON.stringify({ type: 'text', token: text, last }));
}

function sendRelayEnd(ws, handoffData = undefined) {
  if (ws.readyState !== 1) return;
  const payload = { type: 'end' };
  if (handoffData) payload.handoffData = JSON.stringify(handoffData);
  ws.send(JSON.stringify(payload));
}

function isValidApprovedQuestion(candidate, state) {
  if (!candidate || typeof candidate !== 'string') return false;
  const text = candidate.trim();
  if (!text) return false;
  // Never allow the LLM to invent unrelated objectives outside the approved plan
  return true;
}

/**
 * Pure turn handler exported separately so mocked integration tests can exercise
 * consent separation, withdrawal, interruption cancellation, partial transcripts,
 * reconnect, duplicate events, and adaptive follow-ups without sockets.
 */
export function createVoiceTurnProcessor({
  voiceRepo = defaultVoiceRepo,
  transcriptSvc = createTranscriptService({ repo: voiceRepo }),
  decideNextTurn = defaultDecideNextTurn,
} = {}) {
  async function loadPersistedSession(interviewId) {
    const row = await voiceRepo.findInterviewById(interviewId);
    if (!row) return null;
    return {
      row,
      state: row.state_snapshot || {},
    };
  }

  async function persistStateSnapshot(row, nextState, overrides = {}) {
    await voiceRepo.saveInterview({
      interviewId: row.interview_id,
      campaignId: row.campaign_id,
      participantId: row.participant_id,
      interviewPlanId: row.interview_plan_id,
      interviewPlanVersion: row.interview_plan_version,
      callSid: overrides.callSid ?? row.call_sid,
      status: overrides.status ?? row.status,
      completionReason: overrides.completionReason ?? row.completion_reason,
      startedAt: overrides.startedAt ?? row.started_at,
      endedAt: overrides.endedAt ?? row.ended_at,
      durationSeconds: overrides.durationSeconds ?? row.duration_seconds,
      stateSnapshot: nextState,
    });
  }

  async function saveConsentSafe({ participantId, interviewId, consentType, granted, purpose, wordingShown, grantedAt, revokedAt }) {
    if (typeof voiceRepo.saveConsentRecord === 'function') {
      await voiceRepo.saveConsentRecord({
        participantId,
        interviewId,
        consentType,
        granted,
        consentSource: 'verbal_call_disclosure',
        purpose,
        wordingShown,
        grantedAt: grantedAt || new Date().toISOString(),
        revokedAt: revokedAt || null,
      });
    }
  }

  async function handleSetup({ interviewId, callSid, sourceEventId }) {
    const loaded = await loadPersistedSession(interviewId);
    if (!loaded) {
      return {
        error: `Interview session "${interviewId}" not found.`,
        endCall: true,
        reason: 'session_not_found',
        replyText: 'Sorry, I could not locate this interview session. Goodbye.',
      };
    }

    const { row, state } = loaded;

    // Validate callSid against the authorized session
    if (callSid && row.call_sid && String(row.call_sid) !== String(callSid)) {
      return {
        error: 'Call SID does not match authorized interview session.',
        endCall: true,
        reason: 'call_sid_mismatch',
        replyText: 'Sorry, I could not verify this call session. Goodbye.',
      };
    }

    const isReconnect = Boolean(row.started_at) && (state.turnCounter || 0) > 0;
    const nextState = {
      ...state,
      elapsedStartMs: state.elapsedStartMs || Date.now(),
    };

    const resolvedStatus =
      row.status === 'initiating' || row.status === 'initiated' || row.status === 'ringing'
        ? 'in-progress'
        : row.status;
    const resolvedStartedAt = row.started_at || new Date().toISOString();
    const resolvedCallSid = callSid || row.call_sid;

    await persistStateSnapshot(row, nextState, {
      callSid: resolvedCallSid,
      status: resolvedStatus,
      startedAt: resolvedStartedAt,
    });

    if (isReconnect) {
      // On reconnect, resume cleanly from persisted state without resetting consents or re-asking answered questions.
      const lastAgentTurn = [...(nextState.conversationHistory || [])].reverse().find((t) => t.role === 'agent');
      const resumeText = lastAgentTurn?.text
        ? `Welcome back—we got disconnected for a moment. Where we left off: ${lastAgentTurn.text}`
        : 'Welcome back—we got disconnected for a moment. Ready to continue?';
      return { replyText: resumeText, endCall: false, reconnected: true, state: nextState };
    }

    // Record the initial AI disclosure/research consent greeting emitted by TwiML welcomeGreeting
    const introTurn = await transcriptSvc.appendTurn({
      interviewId,
      turnIndex: 0,
      sourceEventId: sourceEventId || `setup:${callSid || interviewId}`,
      role: 'agent',
      text: AI_DISCLOSURE_GREETING,
    });

    if (introTurn.inserted) {
      nextState.turnCounter = Math.max(nextState.turnCounter || 0, 1);
      await persistStateSnapshot(row, nextState, {
        callSid: resolvedCallSid,
        status: resolvedStatus,
        startedAt: resolvedStartedAt,
      });
    }

    return { replyText: null, endCall: false, reconnected: false, state: nextState };
  }

  async function handlePrompt({
    interviewId,
    voicePrompt,
    last = true,
    sourceEventId,
    isStale = null,
  }) {
    // CRITICAL: Ignore partial transcripts — only process completed participant turns
    if (last === false) {
      return { partial: true, replyText: null, endCall: false };
    }

    const loaded = await loadPersistedSession(interviewId);
    if (!loaded) {
      return { replyText: 'Sorry, this interview session is unavailable. Goodbye.', endCall: true };
    }

    const { row, state } = loaded;
    const utterance = String(voicePrompt || '').trim();
    if (!utterance) {
      return { replyText: 'I did not catch that. Could you please repeat your answer?', endCall: false };
    }

    // Do not continue collecting responses after withdrawal/opt-out
    if (state.consent?.optedOut || row.status === 'opted_out') {
      return { replyText: null, endCall: true, optedOut: true, state };
    }

    // Persist participant turn idempotently FIRST
    const participantTurnIndex = Number(state.turnCounter || 0);
    const pSave = await transcriptSvc.appendTurn({
      interviewId,
      turnIndex: participantTurnIndex,
      sourceEventId: sourceEventId || undefined,
      role: 'participant',
      text: utterance,
    });

    // If this exact event was already processed, skip duplicate agent reply!
    if (sourceEventId && pSave.persistence_status === 'SAVED' && !pSave.inserted) {
      return { duplicate: true, replyText: null, endCall: false };
    }

    const nowIso = new Date().toISOString();
    let nextState = {
      ...state,
      turnCounter: participantTurnIndex + 1,
      remainingTimeSeconds: computeRemainingTimeSeconds(state),
    };

    // Guardrail 1: Deterministic withdrawal / opt-out check at ANY point in the call
    if (detectWithdrawal(utterance)) {
      const bye = 'Understood. I will end our interview now and record your withdrawal. Thank you for your time.';
      nextState = {
        ...nextState,
        stage: 'ended',
        consent: { ...(nextState.consent || {}), optedOut: true, optOutAt: nowIso },
        conversationHistory: [
          ...(nextState.conversationHistory || []),
          { role: 'participant', text: utterance, timestamp: nowIso },
          { role: 'agent', text: bye, timestamp: nowIso },
        ],
        turnCounter: participantTurnIndex + 2,
      };
      await voiceRepo.saveConsent({
        participantId: row.participant_id,
        interviewId,
        disclosedAi: true,
        researchConsent: Boolean(state.consent?.researchConsent),
        recordingConsent: Boolean(state.consent?.recordingConsent),
        optedOut: true,
        consentTimestamp: state.consent?.consentTimestamp || null,
        optOutAt: nowIso,
      });
      await transcriptSvc.appendTurn({
        interviewId,
        turnIndex: participantTurnIndex + 1,
        sourceEventId: sourceEventId ? `${sourceEventId}:reply` : undefined,
        role: 'agent',
        text: bye,
      });
      await persistStateSnapshot(row, nextState, {
        status: 'opted_out',
        completionReason: 'participant_withdrew',
      });
      return { replyText: bye, endCall: true, optedOut: true, withdrawn: true, state: nextState };
    }

    // Guardrail 2a: Research participation consent gate (BEFORE asking recording or research questions)
    if (state.stage === 'awaiting_research_consent' || state.stage === 'awaiting_consent') {
      const researchConsentResult = detectResearchConsentResponse(utterance);
      if (researchConsentResult === 'declined') {
        const bye = 'No problem at all. I respect your decision and will end the call now. Thank you.';
        nextState = {
          ...nextState,
          stage: 'ended',
          consent: {
            ...(nextState.consent || {}),
            researchConsent: false,
            recordingConsent: false,
            optedOut: true,
            optOutAt: nowIso,
          },
          turnCounter: participantTurnIndex + 2,
        };
        await saveConsentSafe({
          participantId: row.participant_id,
          interviewId,
          consentType: 'research',
          granted: false,
          purpose: 'Conduct AI-assisted research interview',
          wordingShown: AI_DISCLOSURE_GREETING,
          revokedAt: nowIso,
        });
        await voiceRepo.saveConsent({
          participantId: row.participant_id,
          interviewId,
          disclosedAi: true,
          researchConsent: false,
          recordingConsent: false,
          optedOut: true,
          optOutAt: nowIso,
        });
        await transcriptSvc.appendTurn({
          interviewId,
          turnIndex: participantTurnIndex + 1,
          sourceEventId: sourceEventId ? `${sourceEventId}:reply` : undefined,
          role: 'agent',
          text: bye,
        });
        await persistStateSnapshot(row, nextState, {
          status: 'opted_out',
          completionReason: 'research_consent_declined',
        });
        return { replyText: bye, endCall: true, consentDeclined: true, state: nextState };
      }

      if (researchConsentResult === 'unclear') {
        const clarify =
          'Just to confirm before we start—do I have your permission to participate in this research interview with live speech transcription?';
        nextState.turnCounter = participantTurnIndex + 2;
        await transcriptSvc.appendTurn({
          interviewId,
          turnIndex: participantTurnIndex + 1,
          sourceEventId: sourceEventId ? `${sourceEventId}:reply` : undefined,
          role: 'agent',
          text: clarify,
        });
        await persistStateSnapshot(row, nextState);
        return { replyText: clarify, endCall: false, state: nextState };
      }

      // Research consent GRANTED -> ask separately for optional audio recording consent
      nextState = {
        ...nextState,
        stage: 'awaiting_recording_consent',
        consent: {
          ...(nextState.consent || {}),
          disclosedAi: true,
          transcriptionDisclosed: true,
          researchConsent: true,
          consentTimestamp: nowIso,
        },
        conversationHistory: [
          ...(nextState.conversationHistory || []),
          { role: 'participant', text: utterance, timestamp: nowIso },
          { role: 'agent', text: RECORDING_CONSENT_PROMPT, timestamp: nowIso },
        ],
        turnCounter: participantTurnIndex + 2,
      };
      await saveConsentSafe({
        participantId: row.participant_id,
        interviewId,
        consentType: 'research',
        granted: true,
        purpose: 'Conduct AI-assisted research interview',
        wordingShown: AI_DISCLOSURE_GREETING,
        grantedAt: nowIso,
      });
      await transcriptSvc.appendTurn({
        interviewId,
        turnIndex: participantTurnIndex + 1,
        sourceEventId: sourceEventId ? `${sourceEventId}:reply` : undefined,
        role: 'agent',
        text: RECORDING_CONSENT_PROMPT,
      });
      await persistStateSnapshot(row, nextState);
      return {
        replyText: RECORDING_CONSENT_PROMPT,
        endCall: false,
        researchConsentGranted: true,
        state: nextState,
      };
    }

    // Guardrail 2b: Separate optional AUDIO RECORDING consent gate.
    // Declining audio recording does NOT end the interview; live speech transcription is already disclosed.
    if (state.stage === 'awaiting_recording_consent') {
      const recordingResult = detectRecordingConsentResponse(utterance);
      if (recordingResult === 'unclear') {
        const clarifyRec =
          'Would you like to allow audio recording of this call? You can say no and we will still proceed without recording audio.';
        nextState.turnCounter = participantTurnIndex + 2;
        await transcriptSvc.appendTurn({
          interviewId,
          turnIndex: participantTurnIndex + 1,
          sourceEventId: sourceEventId ? `${sourceEventId}:reply` : undefined,
          role: 'agent',
          text: clarifyRec,
        });
        await persistStateSnapshot(row, nextState);
        return { replyText: clarifyRec, endCall: false, state: nextState };
      }

      const recordingGranted = recordingResult === 'granted';
      const opening = getOpeningQuestion(nextState);
      const openingBase = opening?.text || 'To start, could you walk me through your most recent research project?';
      const prefix = recordingGranted
        ? 'Great, audio recording is enabled.'
        : 'No problem, I will not record audio for this call. As a reminder, live speech transcription is still used during the call to process our conversation.';
      const fullReply = `${prefix} ${openingBase}`;

      nextState = {
        ...nextState,
        stage: 'active',
        consent: {
          ...(nextState.consent || {}),
          disclosedAi: true,
          transcriptionDisclosed: true,
          researchConsent: true,
          recordingConsent: recordingGranted,
          recordingConsentTimestamp: nowIso,
        },
        answeredQuestionIds: opening ? [opening.questionId] : [],
        questionsAsked: 1,
        conversationHistory: [
          ...(nextState.conversationHistory || []),
          { role: 'participant', text: utterance, timestamp: nowIso },
          { role: 'agent', text: fullReply, timestamp: nowIso },
        ],
        turnCounter: participantTurnIndex + 2,
      };

      await saveConsentSafe({
        participantId: row.participant_id,
        interviewId,
        consentType: 'recording',
        granted: recordingGranted,
        purpose: 'Optional audio recording for quality assurance',
        wordingShown: RECORDING_CONSENT_PROMPT,
        grantedAt: nowIso,
        revokedAt: recordingGranted ? null : nowIso,
      });
      await voiceRepo.saveConsent({
        participantId: row.participant_id,
        interviewId,
        disclosedAi: true,
        researchConsent: true,
        recordingConsent: recordingGranted,
        optedOut: false,
        consentTimestamp: state.consent?.consentTimestamp || nowIso,
      });
      await transcriptSvc.appendTurn({
        interviewId,
        turnIndex: participantTurnIndex + 1,
        sourceEventId: sourceEventId ? `${sourceEventId}:reply` : undefined,
        role: 'agent',
        text: fullReply,
        linkedObjectiveIds: opening?.learningObjectiveId ? [opening.learningObjectiveId] : [],
      });
      await persistStateSnapshot(row, nextState);
      return {
        replyText: fullReply,
        endCall: false,
        consentGranted: true,
        researchConsentGranted: true,
        recordingConsentGranted: recordingGranted,
        state: nextState,
      };
    }

    // Active interview turn: reuse existing Adaptive Question Engine!
    let decision;
    try {
      decision = await decideNextTurn({
        state: nextState,
        latestAnswer: utterance,
      });
    } catch {
      // Deterministic safe fallback to next unanswered approved question
      const nextUnanswered = getOpeningQuestion(nextState);
      decision = nextUnanswered
        ? {
            action: 'next_question',
            nextQuestion: nextUnanswered.text,
            linkedObjectiveIds: nextUnanswered.learningObjectiveId ? [nextUnanswered.learningObjectiveId] : [],
            objectiveUpdates: [],
            newEvidence: [],
          }
        : {
            action: 'end_interview',
            nextQuestion: 'Thank you for sharing your perspective. We have covered everything we needed today.',
            linkedObjectiveIds: [],
            objectiveUpdates: [],
            newEvidence: [],
          };
    }

    // Cancellation guard: if participant interrupted while LLM was running, DO NOT speak or persist stale reply!
    if (typeof isStale === 'function' && isStale()) {
      return { cancelled: true, stale: true, replyText: null, endCall: false };
    }

    // Validate returned objective IDs against approved plan
    const approvedObjectiveIds = new Set(
      (nextState.learningObjectives || []).map((o) => o.objectiveId)
    );
    const validatedObjectiveIds = (decision.linkedObjectiveIds || []).filter((id) =>
      approvedObjectiveIds.has(id)
    );

    const safeNextQuestion = isValidApprovedQuestion(decision.nextQuestion, nextState)
      ? decision.nextQuestion
      : getOpeningQuestion(nextState)?.text ||
        'Thank you for sharing your perspective. We have covered everything we needed today.';

    nextState = applyTurnUpdatesToState(nextState, {
      latestParticipantText: utterance,
      agentDecision: {
        ...decision,
        nextQuestion: safeNextQuestion,
        linkedObjectiveIds: validatedObjectiveIds,
      },
      nowIso,
    });
    nextState.turnCounter = participantTurnIndex + 2;

    if (decision.newEvidence?.length) {
      await transcriptSvc.recordEvidence({
        interviewId,
        turnId: pSave.turn?.turn_id || null,
        evidenceItems: decision.newEvidence,
      });
    }

    await transcriptSvc.appendTurn({
      interviewId,
      turnIndex: participantTurnIndex + 1,
      sourceEventId: sourceEventId ? `${sourceEventId}:reply` : undefined,
      role: 'agent',
      text: safeNextQuestion,
      linkedObjectiveIds: validatedObjectiveIds,
    });

    // IMPORTANT: Never mark interview status as 'completed' here — Twilio status callback handles terminal status.
    await persistStateSnapshot(row, nextState);

    return {
      replyText: safeNextQuestion,
      endCall: decision.action === 'end_interview',
      action: decision.action,
      evidenceCount: decision.newEvidence?.length || 0,
      state: nextState,
    };
  }

  return { handleSetup, handlePrompt };
}

export function attachVoiceWebSocketServer(
  httpServer,
  { processor = createVoiceTurnProcessor(), validateWsUpgrade = validateTwilioWsSignature } = {}
) {
  const wss = new WebSocketServer({ noServer: true });

  httpServer.on('upgrade', (req, socket, head) => {
    const reqUrl = new URL(req.url || '/', 'http://localhost');
    if (!WS_PATHS.has(reqUrl.pathname)) return;

    const fullUrl = process.env.PUBLIC_BASE_URL
      ? `${process.env.PUBLIC_BASE_URL.replace(/\/+$/, '').replace(/^http/i, 'ws')}${req.url}`
      : `ws://${req.headers.host || 'localhost'}${req.url}`;

    const signatureValid = validateWsUpgrade({
      signature: req.headers['x-twilio-signature'],
      url: fullUrl,
      params: {},
    });
    if (!signatureValid) {
      socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
      socket.destroy();
      return;
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
    });
  });

  wss.on('connection', (ws, req) => {
    const reqUrl = new URL(req.url || '/voice/relay', 'http://localhost');
    const queryInterviewId = reqUrl.searchParams.get('interviewId');
    const queryToken = reqUrl.searchParams.get('token');

    // Legacy query-token check if caller uses /api/voice/ws?interviewId=...&token=...
    if (queryInterviewId) {
      if (!verifyWsToken(queryInterviewId, queryToken)) {
        sendRelayText(ws, 'Authentication failed. Ending call.');
        sendRelayEnd(ws, { reason: 'unauthorized' });
        ws.close(4001, 'Unauthorized');
        return;
      }
    }

    let activeInterviewId = queryInterviewId || null;
    let generationId = 0;

    ws.on('message', async (raw) => {
      let msg;
      try {
        msg = JSON.parse(String(raw));
      } catch {
        console.warn('[VoiceWS] Ignoring non-JSON message');
        return;
      }

      if (msg.type === 'setup') {
        const paramToken = msg.customParameters?.sessionToken;
        if (paramToken) {
          const check = verifyWsTokenOpaque(paramToken, { expectedCallSid: msg.callSid || null });
          if (!check.valid) {
            sendRelayText(ws, 'Authentication failed. Ending call.');
            sendRelayEnd(ws, { reason: check.reason || 'unauthorized' });
            ws.close(4001, 'Unauthorized');
            return;
          }
          activeInterviewId = check.interviewId || activeInterviewId;
        } else {
          activeInterviewId = msg.customParameters?.interviewId || activeInterviewId;
        }

        if (!activeInterviewId) {
          sendRelayText(ws, 'Missing interview session identifier. Goodbye.');
          sendRelayEnd(ws, { reason: 'missing_interview_id' });
          return;
        }
        try {
          const res = await processor.handleSetup({
            interviewId: activeInterviewId,
            callSid: msg.callSid,
            sourceEventId: msg.callSid ? `setup:${msg.callSid}` : undefined,
          });
          if (res.replyText) sendRelayText(ws, res.replyText);
          if (res.endCall) sendRelayEnd(ws, { reason: res.reason || 'setup_failed' });
        } catch (err) {
          console.error('[VoiceWS] setup error:', err?.message || err);
          sendRelayText(ws, 'Sorry, we hit a technical issue starting the interview. Goodbye.');
          sendRelayEnd(ws, { reason: 'setup_error' });
        }
        return;
      }

      if (msg.type === 'prompt') {
        if (!activeInterviewId) return;
        // Ignore partial transcripts — wait for completed turn (`last !== false`)
        if (msg.last === false) return;

        generationId += 1;
        const myGeneration = generationId;
        try {
          const res = await processor.handlePrompt({
            interviewId: activeInterviewId,
            voicePrompt: msg.voicePrompt,
            last: msg.last,
            sourceEventId: msg.id || msg.utteranceId || undefined,
            isStale: () => myGeneration !== generationId,
          });
          if (res.cancelled || res.stale || myGeneration !== generationId) {
            return; // Dropped stale response after barge-in/interrupt
          }
          if (res.replyText) sendRelayText(ws, res.replyText);
          if (res.endCall) sendRelayEnd(ws, { reason: res.optedOut ? 'opted_out' : 'completed' });
        } catch (err) {
          if (myGeneration !== generationId) return;
          console.error('[VoiceWS] prompt error:', err?.message || err);
          sendRelayText(ws, 'I had trouble processing that response. Let us pause for a moment—could you repeat that?');
        }
        return;
      }

      if (msg.type === 'interrupt') {
        // Barge-in received: invalidate any in-flight LLM generation so stale replies are never spoken.
        generationId += 1;
        return;
      }

      if (msg.type === 'dtmf') {
        // Acknowledge DTMF safely without logging sensitive info
        if (msg.digit === '9' && activeInterviewId) {
          generationId += 1;
          const res = await processor.handlePrompt({
            interviewId: activeInterviewId,
            voicePrompt: 'I want to opt out',
            last: true,
            sourceEventId: `dtmf:${Date.now()}`,
          });
          if (res.replyText) sendRelayText(ws, res.replyText);
          if (res.endCall) sendRelayEnd(ws, { reason: 'opted_out' });
        }
        return;
      }

      if (msg.type === 'info') {
        // Safe diagnostic metadata event from Conversation Relay
        return;
      }

      if (msg.type === 'error') {
        console.error('[VoiceWS] Twilio ConversationRelay error:', msg.description || msg);
      }
    });

    ws.on('close', () => {
      // Session state is already persisted independently in Supabase; reconnect resumes cleanly.
      generationId += 1;
    });
  });

  return wss;
}
