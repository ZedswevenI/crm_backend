// Derive web metrics without mutating shared result records.
export function webResultMetrics(result, distribution) {
  let totalStudents = 0;
  let atOrBelow = 0;
  for (const { _id: score, count } of distribution) {
    totalStudents += count;
    if (score <= result.obtainedMarks) atOrBelow += count;
  }
  return {
    ...result,
    totalStudents,
    percentile: totalStudents ? Math.round(atOrBelow * 10000 / totalStudents) / 100 : null,
    sectionResults: webSectionTimes(result)
  };
}

// The shared publisher rebuilds sections without retaining per-question elapsed time.
export function webSectionTimes(result) {
  const elapsed = new Map();
  for (const answer of result.answers || []) {
    const id = String(answer.sectionId || '').trim();
    const ms = Number(answer.timeTaken);
    if (id && Number.isFinite(ms) && ms > 0) elapsed.set(id, (elapsed.get(id) || 0) + ms);
  }
  return (result.sectionResults || []).map(section => ({
    ...section,
    timeTaken: elapsed.get(String(section.sectionId).trim()) ?? section.timeTaken ?? 0
  }));
}
