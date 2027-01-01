import { supabase as defaultSupabase, isSupabaseConfigured as defaultConfigured } from '../config/db.js';
import { runDbQuery } from './persistenceUtils.js';

/**
 * Pure guardrail evaluator for hypothesis evidence levels.
 *
 * CRITICAL PRINCIPLE:
 *   Two interviewed participants agreeing does NOT establish a population-level finding.
 *
 * Evidence Levels:
 *   - individual:  One participant's experience or opinion
 *   - recurring:   Similar findings across >= minRecurringParticipants independent participants
 *   - segment:     Consistent pattern across a defined segment (requires explicit segmentCoverage)
 *   - population:  Generalisable claim ONLY when an appropriate sampling methodology is explicitly attested
 *
 * Synthetic evidence NEVER promotes a hypothesis above 'untested'.
 */
export function evaluateHypothesisStatusFromEvidence({
  supportingEdges = [],
  contradictingEdges = [],
  nodesById = new Map(),
  minRecurringParticipants = 2,
  samplingContext = null,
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
    realSupports.map((e) => nodesById.get(e.evidenceId)?.participantId || e.evidenceId)
  );
  const contradictParticipants = new Set(
    realContradicts.map((e) => nodesById.get(e.evidenceId)?.participantId || e.evidenceId)
  );

  const supportCount = supportParticipants.size;
  const contradictCount = contradictParticipants.size;
  const sampleSize = samplingContext?.sampleSize ?? supportCount + contradictCount;
  const segmentCoverage = samplingContext?.segmentCoverage || null;
  const recruitmentMethod = samplingContext?.recruitmentMethod || 'unspecified';
  const samplingLimitations =
    samplingContext?.samplingLimitations ||
    'Qualitative pilot sample; not statistically representative of the broader population.';
  const hasRepresentativeSampling = Boolean(samplingContext?.representativeSamplingVerified);

  if (supportCount === 0 && contradictCount === 0) {
    return {
      status: 'untested',
      evidenceLevel: 'individual',
      evidenceScope: 'individual',
      supportingParticipantCount: 0,
      contradictingParticipantCount: 0,
      sampleSize,
      segmentCoverage,
      recruitmentMethod,
      samplingLimitations,
      rationale: 'No verified non-synthetic evidence linked yet.',
    };
  }

  let evidenceLevel = 'individual';
  if (hasRepresentativeSampling && sampleSize >= 30 && Math.max(supportCount, contradictCount) >= minRecurringParticipants) {
    evidenceLevel = 'population';
  } else if (segmentCoverage && Math.max(supportCount, contradictCount) >= minRecurringParticipants) {
    evidenceLevel = 'segment';
  } else if (Math.max(supportCount, contradictCount) >= minRecurringParticipants) {
    evidenceLevel = 'recurring';
  }

  if (supportCount >= minRecurringParticipants && contradictCount === 0) {
    return {
      status: 'supported',
      evidenceLevel,
      evidenceScope: evidenceLevel,
      supportingParticipantCount: supportCount,
      contradictingParticipantCount: contradictCount,
      sampleSize,
      segmentCoverage,
      recruitmentMethod,
      samplingLimitations,
      rationale:
        evidenceLevel === 'population'
          ? `Supported across ${supportCount} independent verified sources under representative sampling.`
          : `Recurring finding across ${supportCount} independent non-synthetic participants (${evidenceLevel}-level only; not a population-wide conclusion).`,
    };
  }

  if (contradictCount >= minRecurringParticipants && supportCount === 0) {
    return {
      status: 'contradicted',
      evidenceLevel,
      evidenceScope: evidenceLevel,
      supportingParticipantCount: supportCount,
      contradictingParticipantCount: contradictCount,
      sampleSize,
      segmentCoverage,
      recruitmentMethod,
      samplingLimitations,
      rationale:
        evidenceLevel === 'population'
          ? `Contradicted across ${contradictCount} independent verified sources under representative sampling.`
          : `Recurring contradiction across ${contradictCount} independent non-synthetic participants (${evidenceLevel}-level only).`,
    };
  }

  return {
    status: 'inconclusive',
    evidenceLevel,
    evidenceScope: evidenceLevel,
    supportingParticipantCount: supportCount,
    contradictingParticipantCount: contradictCount,
    sampleSize,
    segmentCoverage,
    recruitmentMethod,
    samplingLimitations,
    rationale:
      supportCount > 0 && contradictCount > 0
        ? `Mixed evidence (${supportCount} supporting vs ${contradictCount} contradicting).`
        : `Individual-level signal (${Math.max(supportCount, contradictCount)} participant); requires >= ${minRecurringParticipants} independent participants for recurring status.`,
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
              scope: edge.scope || 'individual',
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
              evidence_scope: entry.evidenceScope || entry.evidenceLevel || 'individual',
              supporting_participant_count: entry.supportingParticipantCount || 0,
              contradicting_participant_count: entry.contradictingParticipantCount || 0,
              sample_size: entry.sampleSize ?? null,
              segment_coverage: entry.segmentCoverage || null,
              recruitment_method: entry.recruitmentMethod || null,
              sampling_limitations: entry.samplingLimitations || null,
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
