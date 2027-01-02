import { voiceRepository as defaultVoiceRepository } from '../../repositories/voiceRepository.js';

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function createTranscriptService({
  repo = defaultVoiceRepository,
  maxRetries = 2,
  retryBaseMs = 150,
} = {}) {
  const unresolvedWrites = [];

  async function appendTurn({
    interviewId,
    turnIndex,
    sourceEventId,
    role,
    text,
    linkedObjectiveIds = [],
  }) {
    let lastError = null;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        const result = await repo.insertTurnIdempotent({
          interviewId,
          turnIndex,
          sourceEventId,
          role,
          text,
          linkedObjectiveIds,
        });
        return {
          persistence_status: 'SAVED',
          inserted: result.inserted,
          turn: result.turn,
          attempts: attempt + 1,
        };
      } catch (err) {
        lastError = err;
        if (attempt < maxRetries) {
          await sleep(retryBaseMs * Math.pow(2, attempt));
        }
      }
    }

    const entry = {
      type: 'turn',
      interviewId,
      turnIndex,
      sourceEventId,
      role,
      text,
      linkedObjectiveIds,
      error: lastError?.message || 'Unknown DB write error',
      attempts: maxRetries + 1,
      failedAt: new Date().toISOString(),
    };
    unresolvedWrites.push(entry);

    // Durable fallback: write failed turn to public.transcript_outbox if repo supports it.
    if (typeof repo.saveOutboxEntry === 'function') {
      try {
        await repo.saveOutboxEntry({
          interviewId,
          turnIndex,
          sourceEventId: sourceEventId || null,
          role,
          text,
          linkedObjectiveIds,
          lastError: entry.error,
          attempts: entry.attempts,
        });
      } catch (outboxErr) {
        console.error('[TranscriptService] Outbox fallback write failed:', outboxErr?.message || outboxErr);
      }
    }

    console.error('[TranscriptService] Turn write failed after bounded retries:', {
      interviewId,
      turnIndex,
      sourceEventId,
      role,
      error: entry.error,
    });
    return {
      persistence_status: 'FAILED',
      inserted: false,
      error: entry.error,
      attempts: entry.attempts,
    };
  }

  async function recordEvidence({ interviewId, turnId = null, evidenceItems = [] }) {
    if (!evidenceItems.length) return { persistence_status: 'SAVED', saved: [] };
    let lastError = null;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        const saved = await repo.saveEvidence(
          evidenceItems.map((item) => ({
            interviewId,
            turnId,
            claim: item.claim,
            supportingQuote: item.supportingQuote,
            evidenceType: item.evidenceType,
            confidence: item.confidence || 'medium',
          }))
        );
        return { persistence_status: 'SAVED', saved, attempts: attempt + 1 };
      } catch (err) {
        lastError = err;
        if (attempt < maxRetries) {
          await sleep(retryBaseMs * Math.pow(2, attempt));
        }
      }
    }

    const entry = {
      type: 'evidence',
      interviewId,
      count: evidenceItems.length,
      error: lastError?.message || 'Unknown DB write error',
      attempts: maxRetries + 1,
      failedAt: new Date().toISOString(),
    };
    unresolvedWrites.push(entry);
    console.error('[TranscriptService] Evidence write failed after bounded retries:', entry);
    return { persistence_status: 'FAILED', saved: [], error: entry.error };
  }

  function hasUnresolvedWrites(interviewId = null) {
    if (!interviewId) return unresolvedWrites.length > 0;
    return unresolvedWrites.some((w) => w.interviewId === interviewId);
  }

  function getFailedWrites(interviewId = null) {
    if (!interviewId) return [...unresolvedWrites];
    return unresolvedWrites.filter((w) => w.interviewId === interviewId);
  }

  return { appendTurn, recordEvidence, hasUnresolvedWrites, getFailedWrites };
}

export const transcriptService = createTranscriptService();
