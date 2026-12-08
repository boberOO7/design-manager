const scoreColors = [
  "var(--ui-danger-border)",
  "var(--ui-urgent-border)",
  "var(--ui-warning-border)",
  "var(--ui-rating-gold)",
  "var(--ui-rating-green)",
];

// Interpolate fractional averages on the same scale as the five choices.
export function contractorRatingColor(score: number) {
  const index = Math.min(5, Math.max(1, score)) - 1;
  const lower = Math.floor(index);
  const upper = Math.ceil(index);
  if (lower === upper) return scoreColors[lower];
  return `color-mix(in oklch shorter hue, ${scoreColors[lower]}, ${scoreColors[upper]} ${(index - lower) * 100}%)`;
}
