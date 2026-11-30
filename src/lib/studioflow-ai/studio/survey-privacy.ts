type SurveyAggregate = {
  responses: number;
  satisfaction: number | null;
  communication: number | null;
  timeliness: number | null;
  expectations: number | null;
  recommendation: number | null;
  nps: number | null;
};

export function studioWideSurveySummary(total: SurveyAggregate | undefined) {
  if (!total) return { responses: 0, satisfaction: null, communication: null, timeliness: null, expectations: null, recommendation: null, nps: null };
  const suppressRatings = total.responses === 1;
  return {
    responses: total.responses,
    satisfaction: suppressRatings ? null : total.satisfaction,
    communication: suppressRatings ? null : total.communication,
    timeliness: suppressRatings ? null : total.timeliness,
    expectations: suppressRatings ? null : total.expectations,
    recommendation: suppressRatings ? null : total.recommendation,
    nps: suppressRatings ? null : total.nps,
    aggregation: "Studio-wide canonical aggregate. No response text, project identifiers, or row-level data is returned.",
  };
}
