import type { InvestigationResponse } from '@/lib/apiClient';
import type { NavSection } from '@/store/useAppStore';

export interface OverviewFinding {
  meta: string;
  headline: string;
  detail: string;
  actionLabel: string;
  targetSection: NavSection;
  tone: 'warning' | 'conflict' | 'caveat' | 'ok' | 'neutral';
  evidenceUrl: string | null;
}

/**
 * Selects the single highest-priority finding for the Overview tile strictly
 * from real investigation data:
 * 1) Variant warning affecting evidence reliability
 * 2) Material spec contradiction against manufacturer evidence
 * 3) Internal listing contradiction
 * 4) Documented hidden limitation (e.g. charger sold separately)
 * 5) Supported verification summary (or explicit "Couldn't verify")
 */
export function selectOverviewFinding(
  investigation: InvestigationResponse,
): OverviewFinding {
  const sp = investigation.spec_result;
  if (!sp) {
    return {
      meta: 'Verification',
      headline: "Couldn't verify",
      detail:
        'Official manufacturer evidence is not available for this listing yet.',
      actionLabel: 'Review specs',
      targetSection: 'specs',
      tone: 'neutral',
      evidenceUrl: null,
    };
  }

  if (sp.identity.variant_warning) {
    return {
      meta: 'Variant warning',
      headline: 'Check model variant',
      detail: sp.identity.variant_warning,
      actionLabel: 'See evidence',
      targetSection: 'specs',
      tone: 'warning',
      evidenceUrl: null,
    };
  }

  const contradiction = sp.claims.find((c) => c.status === 'Contradiction');
  if (contradiction) {
    return {
      meta: 'Spec conflict',
      headline: `${contradiction.attribute} mismatch`,
      detail: contradiction.explanation,
      actionLabel: 'See evidence',
      targetSection: 'specs',
      tone: 'conflict',
      evidenceUrl: contradiction.evidence_url,
    };
  }

  if (sp.internal_contradictions.length > 0) {
    const internal = sp.internal_contradictions[0];
    return {
      meta: 'Listing conflict',
      headline: `Conflicting ${internal.attribute.toLowerCase()}`,
      detail: internal.explanation,
      actionLabel: 'See evidence',
      targetSection: 'specs',
      tone: 'conflict',
      evidenceUrl: null,
    };
  }

  if (sp.hidden_limitations.length > 0) {
    const lim = sp.hidden_limitations[0];
    const isBox = /\b(?:charger|adapter|cable|box|included|separately)\b/i.test(
      `${lim.title} ${lim.explanation}`,
    );
    return {
      meta: isBox ? 'Box contents' : 'Documented caveat',
      headline: lim.title,
      detail: lim.explanation,
      actionLabel: 'See evidence',
      targetSection: 'specs',
      tone: 'caveat',
      evidenceUrl: lim.evidence_url,
    };
  }

  const firstEvidenceUrl =
    sp.claims.find((c) => Boolean(c.evidence_url))?.evidence_url ?? null;

  if (sp.verdict === 'verified') {
    return {
      meta: 'Verification',
      headline: 'Specs match official docs',
      detail: sp.summary,
      actionLabel: 'See evidence',
      targetSection: 'specs',
      tone: 'ok',
      evidenceUrl: firstEvidenceUrl,
    };
  }

  if (sp.verdict === 'partial') {
    return {
      meta: 'Verification',
      headline: 'Partially verified',
      detail: sp.summary,
      actionLabel: 'Review specs',
      targetSection: 'specs',
      tone: 'neutral',
      evidenceUrl: firstEvidenceUrl,
    };
  }

  return {
    meta: 'Verification',
    headline: "Couldn't verify",
    detail:
      sp.summary ||
      'Official manufacturer specifications could not be retrieved for this listing.',
    actionLabel: 'Review specs',
    targetSection: 'specs',
    tone: 'neutral',
    evidenceUrl: firstEvidenceUrl,
  };
}
