import { supabase as defaultSupabase, isSupabaseConfigured as defaultConfigured } from '../config/db.js';
import { runDbQuery } from './persistenceUtils.js';

/**
 * Pure guardrail evaluator for hypothesis status promotion.
 * Rules:
 *  - Synthetic evidence NEVER promotes a hypothesis to 'supported' or 'contradicted'.
 *  - A single participant agreeing NEVER yields population-level 'supported' (min 2 independent participants required).
 */
export function evaluateHypothesisStatusFromEvidence({
  supportingEdges = [],
  contradictingEdges = [],
  nodesById = new Map(),
  minIndependentParticipants = 2,
}) {
  const realSupports = supportingEdges.filter((e) => {
    const n = nodesById.get(e.evidenceId);
    return n && n.sourceType !== 'synthetic' && n.verificationStatus !== 'unverified';
  });
  const realContradicts = contradictingEdges.filter((e) => {
    const n = nodesById.get(e.evidenceId);
    return n && n.sourceType !== 'synthetic' && n.verificationStatus !== 'unverified';
  });

  const supportParticipants = new Set(
    realSupports
      .map((e) => nodesById.get(e.evidenceId)?.participantId || e.evidenceId)
  );
  const contradictParticipants = new Set(
    realContradicts
      .map((e) => nodesById.get(e.evidenceId)?.participantId || e.evidenceId)
  );

  const supportCount = supportParticipants.size;
  const contradictCount = contradictParticipants.size;

  if (supportCount === 0 && contradictCount === 0) {
    return {
      status: 'untested',
      evidenceScope: 'participant',
      supportingParticipantCount: 0,
      contradictingParticipantCount: 0,
      rationale: 'No verified non-synthetic evidence linked yet.',
    };
  }

  if (supportCount >= minIndependentParticipants && contradictCount === 0) {
    return {
      status: 'supported',
      evidenceScope: 'population',
      supportingParticipantCount: supportCount,
      contradictingParticipantCount: contradictCount,
      rationale: `Supported by ${supportCount} independent non-synthetic sources/participants with no contradictions.`,
    };
  }

  if (contradictCount >= minIndependentParticipants && supportCount === 0) {
    return {
      status: 'contradicted',
      evidenceScope: 'population',
      supportingParticipantCount: supportCount,
      contradictingParticipantCount: contradictCount,
      rationale: `Contradicted by ${contradictCount} independent non-synthetic sources/participants.`,
    };
  }

  return {
    status: 'inconclusive',
    evidenceScope: supportCount >= minIndependentParticipants || contradictCount >= minIndependentParticipants ? 'population' : 'participant',
    supportingParticipantCount: supportCount,
    contradictingParticipantCount: contradictCount,
    rationale:
      supportCount > 0 && contradictCount > 0
        ? `Mixed evidence (${supportCount} supporting vs ${contradictCount} contradicting).`
        : `Only ${Math.max(supportCount, contradictCount)} independent source/participant so far; insufficient for population-level conclusion (requires >= ${minIndependentParticipants}).`,
  };
}

export function createEvidenceGraphRepository({
  db = defaultSupabase,
  configured = defaultConfigured,
} = {}) {
  async function upsertNode(node) {
    const { data } = await runDbQuery(
      'Save evidence node',
      () =>
        db
          .from('evidence_nodes')
          .upsert(
            [
              {
                evidence_id: node.evidenceId,
                project_id: node.projectId || null,
                source_type: node.sourceType,
                source_id: node.sourceId,
                passage_id: node.passageId || null,
                exact_passage: node.exactPassage || null,
                verification_status: node.verificationStatus || 'unverified',
                participant_id: node.participantId || null,
                observed_at: node.observedAt || new Date().toISOString(),
                source_date: node.sourceDate || null,
              },
            ],
            { onConflict: 'evidence_id' }
          )
          .select()
          .single(),
      { configured }
    );
    return data;
  }

  async function addEdge(edge) {
    const { data } = await runDbQuery(
      'Add evidence edge',
      () =>
        db
          .from('evidence_edges')
          .insert([
            {
              project_id: edge.projectId || null,
              evidence_id: edge.evidenceId,
              claim_id: edge.claimId || null,
              hypothesis_id: edge.hypothesisId || null,
              relationship: edge.relationship,
              scope: edge.scope || 'participant',
              note: edge.note || null,
            },
          ])
          .select()
          .single(),
      { configured }
    );
    return data;
  }

  async function recordHypothesisVersion(entry) {
    const { data } = await runDbQuery(
      'Record hypothesis version',
      () =>
        db
          .from('hypothesis_versions')
          .insert([
            {
              hypothesis_id: entry.hypothesisId,
              project_id: entry.projectId || null,
              version_number: entry.versionNumber,
              status: entry.status,
              evidence_scope: entry.evidenceScope || 'participant',
              supporting_participant_count: entry.supportingParticipantCount || 0,
              contradicting_participant_count: entry.contradictingParticipantCount || 0,
              rationale: entry.rationale || '',
            },
          ])
          .select()
          .single(),
      { configured }
    );
    return data;
  }

  return { upsertNode, addEdge, recordHypothesisVersion };
}

export const evidenceGraphRepository = createEvidenceGraphRepository();
