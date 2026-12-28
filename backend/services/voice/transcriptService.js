import { voiceRepository as defaultVoiceRepository } from '../../repositories/voiceRepository.js';

export function createTranscriptService({ repo = defaultVoiceRepository } = {}) {
  const failedWrites = [];

  async function appendTurn({ interviewId, turnIndex, sourceEventId, role, text, linkedObjectiveIds = [] }) {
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
      };
    } catch (err) {
      const entry = {
        type: 'turn',
        interviewId,
        turnIndex,
        sourceEventId,
        role,
        error: err.message,
        failedAt: new Date().toISOString(),
      };
      failedWrites.push(entry);
      console.error('[TranscriptService] Failed to persist turn:', entry);
      return {
        persistence_status: 'FAILED',
        inserted: false,
        error: err.message,
      };
    }
  }

  async function recordEvidence({ interviewId, turnId = null, evidenceItems = [] }) {
    if (!evidenceItems.length) return { persistence_status: 'SAVED', saved: [] };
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
      return { persistence_status: 'SAVED', saved };
    } catch (err) {
      const entry = {
        type: 'evidence',
        interviewId,
        count: evidenceItems.length,
        error: err.message,
        failedAt: new Date().toISOString(),
      };
      failedWrites.push(entry);
      console.error('[TranscriptService] Failed to persist evidence:', entry);
      return { persistence_status: 'FAILED', saved: [], error: err.message };
    }
  }

  function getFailedWrites() {
    return [...failedWrites];
  }

  return { appendTurn, recordEvidence, getFailedWrites };
}

export const transcriptService = createTranscriptService();
