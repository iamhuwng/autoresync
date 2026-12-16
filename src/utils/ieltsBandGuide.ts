/**
 * Compact IELTS Writing Band Guide Descriptors (original concise 1-line anchors).
 * Used by CriteriaScoringPanel's bounded adjacent-band `? Band Guide` popover.
 */

export interface BandGuideEntry {
    band: number;
    summary: string;
}

const TASK_1_BAND_GUIDES: Record<number, string> = {
    4: 'Limited data coverage, unclear progression, repetitive basic vocabulary, frequent grammar errors.',
    5: 'Mechanical overview or missing key features; limited cohesion, basic lexis, noticeable errors.',
    6: 'Addresses prompt with an overview; coherent overall, adequate lexis, mix of simple and complex structures.',
    7: 'Clear overview and accurate key features; logical progression, flexible vocabulary, frequent error-free sentences.',
    8: 'Sufficiently covers all key features; skilful cohesion, wide precise lexis, mostly error-free structures.',
    9: 'Full, insightful data selection; seamless cohesion, natural sophisticated lexis, rare minor slips only.',
};

const TASK_2_BAND_GUIDES: Record<number, string> = {
    4: 'Minimal response or unclear position; weak paragraphing, repetitive basic lexis, frequent grammar errors.',
    5: 'Partial response with uneven development; repetitive linkers, limited vocabulary, noticeable sentence errors.',
    6: 'Clear overall position with relevant ideas; coherent paragraphing, adequate lexis, mixed sentence structures.',
    7: 'Well-developed position throughout; clear logical progression, flexible vocabulary, frequent error-free sentences.',
    8: 'Fully developed, well-supported argument; skilful cohesion, precise wide lexis, mostly error-free grammar.',
    9: 'Nuanced, fully extended argument; effortless cohesion, natural sophisticated lexis, full grammatical control.',
};

const MIN_GUIDE_BAND = 4;
const MAX_GUIDE_BAND = 9;

/**
 * Returns ONLY the 2 bands surrounding `liveTaskBand`, or Bands 5–7 when unset.
 */
export function getAdjacentBandGuideEntries(
    liveTaskBand: number | null | undefined,
    taskNumber: 1 | 2,
): BandGuideEntry[] {
    const table = taskNumber === 1 ? TASK_1_BAND_GUIDES : TASK_2_BAND_GUIDES;

    if (typeof liveTaskBand !== 'number' || !Number.isFinite(liveTaskBand)) {
        return [5, 6, 7].map((band) => ({ band, summary: table[band] }));
    }

    const lower = Math.min(MAX_GUIDE_BAND - 1, Math.max(MIN_GUIDE_BAND, Math.floor(liveTaskBand)));
    const upper = lower + 1;

    return [lower, upper].map((band) => ({ band, summary: table[band] }));
}
