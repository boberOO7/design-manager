export function getTaskSelectionRange(orderedIds: readonly string[], anchorId: string | undefined, targetId: string) {
  const start = anchorId === undefined ? -1 : orderedIds.indexOf(anchorId);
  const end = orderedIds.indexOf(targetId);
  if (start < 0 || end < 0) return { ids: [targetId], anchorId: targetId };
  return { ids: orderedIds.slice(Math.min(start, end), Math.max(start, end) + 1), anchorId };
}
