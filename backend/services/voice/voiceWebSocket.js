import { WebSocketServer } from 'ws';
import { voiceRepository as defaultVoiceRepo } from '../../repositories/voiceRepository.js';
import { createTranscriptService } from './transcriptService.js';
import { decideNextInterviewTurn as defaultDecideNextTurn } from '../interviewDesigner/adaptiveQuestionEngine.js';
import { verifyWsToken } from './twilioService.js';
import {
  detectConsentResponse,
  detectOptOut,
  computeRemainingTimeSeconds,
  getOpeningQuestion,
  applyTurnUpdatesToState,
} from './conversationStateService.js';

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

/**
 * Pure turn handler exported separately so mocked integration tests can exercise
 * consent, opt-out, reconnect, duplicate events, and adaptive follow-ups without sockets.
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

  async function handleSetup({ interviewId, callSid, sourceEventId }) {
    const loaded = await loadPersistedSession(interviewId);
    if (!loaded) {
      return {
        error: `Interview session "${interviewId}" not found.`,
        endCall: true,
        replyText: 'Sorry, I could not locate this interview session. Goodbye.',
      };
    }

    const { row, state } = loaded;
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
      // On reconnect, resume cleanly from persisted state without resetting consent or re-asking answered questions.
      const lastAgentTurn = [...(nextState.conversationHistory || [])].reverse().find((t) => t.role === 'agent');
      const resumeText = lastAgentTurn?.text
        ? `Welcome back—we got disconnected for a moment. Where we left off: ${lastAgentTurn.text}`
        : 'Welcome back—we got disconnected for a moment. Ready to continue?';
      return { replyText: resumeText, endCall: false, reconnected: true, state: nextState };
    }

    // Record the initial AI disclosure/consent greeting emitted by TwiML welcomeGreeting
    const introTurn = await transcriptSvc.appendTurn({
      interviewId,
      turnIndex: 0,
      sourceEventId: sourceEventId || `setup:${callSid || interviewId}`,
      role: 'agent',
      text: 'Hello, I am an AI research interviewer calling from ConsultIt. Before we begin, do I have your consent to participate and have this conversation transcribed for research purposes?',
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

  async function handlePrompt({ interviewId, voicePrompt, sourceEventId }) {
    const loaded = await loadPersistedSession(interviewId);
    if (!loaded) {
      return { replyText: 'Sorry, this interview session is unavailable. Goodbye.', endCall: true };
    }

    const { row, state } = loaded;
    const utterance = String(voicePrompt || '').trim();
    if (!utterance) {
      return { replyText: 'I did not catch that. Could you please repeat your answer?', endCall: false };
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

    // Guardrail 1: Deterministic opt-out check at ANY point in the call
    if (detectOptOut(utterance)) {
      const bye = 'Understood. I will end our interview now and record your opt-out. Thank you for your time.';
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
        completionReason: 'participant_opted_out',
      });
      return { replyText: bye, endCall: true, optedOut: true, state: nextState };
    }

    // Guardrail 2: Consent gate BEFORE asking any research question
    if (state.stage === 'awaiting_consent') {
      const consentResult = detectConsentResponse(utterance);
      if (consentResult === 'declined') {
        const bye = 'No problem at all. I respect your decision and will end the call now. Thank you.';
        nextState = {
          ...nextState,
          stage: 'ended',
          consent: { ...(nextState.consent || {}), recordingConsent: false, optedOut: true, optOutAt: nowIso },
          turnCounter: participantTurnIndex + 2,
        };
        await voiceRepo.saveConsent({
          participantId: row.participant_id,
          interviewId,
          disclosedAi: true,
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
          completionReason: 'consent_declined',
        });
        return { replyText: bye, endCall: true, consentDeclined: true, state: nextState };
      }

      if (consentResult === 'unclear') {
        const clarify = 'Just to confirm before we start—do I have your permission to continue and transcribe this interview for research?';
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

      // Consent GRANTED -> move to active stage and ask the first approved question
      const opening = getOpeningQuestion(nextState);
      const openingText = opening?.text || 'To start, could you walk me through your most recent research project?';
      nextState = {
        ...nextState,
        stage: 'active',
        consent: {
          ...(nextState.consent || {}),
          disclosedAi: true,
          recordingConsent: true,
          consentTimestamp: nowIso,
        },
        answeredQuestionIds: opening ? [opening.questionId] : [],
        questionsAsked: 1,
        conversationHistory: [
          ...(nextState.conversationHistory || []),
          { role: 'participant', text: utterance, timestamp: nowIso },
          { role: 'agent', text: openingText, timestamp: nowIso },
        ],
        turnCounter: participantTurnIndex + 2,
      };

      await voiceRepo.saveConsent({
        participantId: row.participant_id,
        interviewId,
        disclosedAi: true,
        recordingConsent: true,
        optedOut: false,
        consentTimestamp: nowIso,
      });
      await transcriptSvc.appendTurn({
        interviewId,
        turnIndex: participantTurnIndex + 1,
        sourceEventId: sourceEventId ? `${sourceEventId}:reply` : undefined,
        role: 'agent',
        text: openingText,
        linkedObjectiveIds: opening?.learningObjectiveId ? [opening.learningObjectiveId] : [],
      });
      await persistStateSnapshot(row, nextState);
      return { replyText: openingText, endCall: false, consentGranted: true, state: nextState };
    }

    // Active interview turn: reuse existing Adaptive Question Engine!
    const decision = await decideNextTurn({
      state: nextState,
      latestAnswer: utterance,
    });

    const replyText =
      decision.nextQuestion ||
      'Thank you for sharing your perspective. We have covered everything we needed today.';

    nextState = applyTurnUpdatesToState(nextState, {
      latestParticipantText: utterance,
      agentDecision: { ...decision, nextQuestion: replyText },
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
      text: replyText,
      linkedObjectiveIds: decision.linkedObjectiveIds || [],
    });

    // IMPORTANT: Never mark interview status as 'completed' here — Twilio status callback handles terminal status.
    await persistStateSnapshot(row, nextState);

    return {
      replyText,
      endCall: decision.action === 'end_interview',
      action: decision.action,
      evidenceCount: decision.newEvidence?.length || 0,
      state: nextState,
    };
  }

  return { handleSetup, handlePrompt };
}

export function attachVoiceWebSocketServer(httpServer, { processor = createVoiceTurnProcessor() } = {}) {
  const wss = new WebSocketServer({ server: httpServer, path: '/api/voice/ws' });

  wss.on('connection', (ws, req) => {
    const reqUrl = new URL(req.url || '/api/voice/ws', 'http://localhost');
    const queryInterviewId = reqUrl.searchParams.get('interviewId');
    const token = reqUrl.searchParams.get('token');

    if (queryInterviewId && !verifyWsToken(queryInterviewId, token)) {
      sendRelayText(ws, 'Authentication failed. Ending call.');
      sendRelayEnd(ws, { reason: 'unauthorized' });
      ws.close(4001, 'Unauthorized');
      return;
    }

    let activeInterviewId = queryInterviewId || null;
    let processing = false;

    ws.on('message', async (raw) => {
      let msg;
      try {
        msg = JSON.parse(String(raw));
      } catch {
        console.warn('[VoiceWS] Ignoring non-JSON message');
        return;
      }

      if (msg.type === 'setup') {
        activeInterviewId = msg.customParameters?.interviewId || activeInterviewId;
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
          if (res.endCall) sendRelayEnd(ws, { reason: 'setup_failed' });
        } catch (err) {
          console.error('[VoiceWS] setup error:', err);
          sendRelayText(ws, 'Sorry, we hit a technical issue starting the interview. Goodbye.');
          sendRelayEnd(ws, { reason: 'setup_error' });
        }
        return;
      }

      if (msg.type === 'prompt') {
        if (!activeInterviewId || processing) return;
        processing = true;
        try {
          const res = await processor.handlePrompt({
            interviewId: activeInterviewId,
            voicePrompt: msg.voicePrompt,
            sourceEventId: msg.id || msg.utteranceId || undefined,
          });
          if (res.replyText) sendRelayText(ws, res.replyText);
          if (res.endCall) sendRelayEnd(ws, { reason: res.optedOut ? 'opted_out' : 'completed' });
        } catch (err) {
          console.error('[VoiceWS] prompt error:', err);
          sendRelayText(ws, 'I had trouble processing that response. Let us pause for a moment—could you repeat that?');
        } finally {
          processing = false;
        }
        return;
      }

      if (msg.type === 'interrupt') {
        // Barge-in acknowledged; Twilio stops TTS playback automatically.
        return;
      }

      if (msg.type === 'error') {
        console.error('[VoiceWS] Twilio ConversationRelay error:', msg.description || msg);
      }
    });

    ws.on('close', () => {
      // Session state is already persisted independently in Supabase; reconnect resumes cleanly.
    });
  });

  return wss;
}
