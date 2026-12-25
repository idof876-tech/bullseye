export const DIFFICULTY_LEVELS = [
  { id: "easy", label: "קל", threshold: 0.07 },
  { id: "normal", label: "רגיל", threshold: 0.04 },
  { id: "hard", label: "קשה", threshold: 0.02 },
];

export const DEFAULT_HIT_THRESHOLD = 0.04;

// חישוב ניקוד (0-100) וצבע "חם-קר"
export function evaluateGuess(secret, guess, hitThreshold = DEFAULT_HIT_THRESHOLD) {
  const dx = secret.x - guess.x;
  const dy = secret.y - guess.y;
  const distance = Math.sqrt(dx * dx + dy * dy);
  const maxDist = Math.SQRT2;

  const score = Math.max(0, Math.round((1 - distance / maxDist) * 100));
  const isBullseye = distance <= hitThreshold;

  // צבע HSL: מכחול קר (220) עד אדום חם (0)
  const hue = Math.round((1 - score / 100) * 220);
  const color = `hsl(${hue}, 90%, 55%)`;

  let label = "קר";
  if (isBullseye) label = "בול!";
  else if (score >= 85) label = "פגיעה! חם מאוד";
  else if (score >= 65) label = "חם";
  else if (score >= 40) label = "פושר";

  return { score, color, label, isBullseye };
}
