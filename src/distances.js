const METERS_PER_MILE = 1609.344;

function miles(meters) {
  const value = meters / METERS_PER_MILE;
  if (value > 0 && value < 0.01) return "<0.01";
  return String(Number(value.toFixed(value < 1 ? 2 : 1)));
}

export function distanceLabel(meters) {
  if (!Number.isFinite(meters) || meters < 0) return null;
  return `${(meters / METERS_PER_MILE).toFixed(1)} mi`;
}

// Convert listing copy at display time. Leave areas, speeds and the source data intact.
export function distanceText(text) {
  return text.replace(/\b(\d+(?:[.,]\d+)?)(?:(\s*(?:[-–—]|to)\s*)(\d+(?:[.,]\d+)?))?\s*(?:km|kilomet(?:er|re)s?)\b(?![²³/]|\s+per\s+hour)/gi,
    (_, start, separator, end) => {
      const convert = number => miles(Number(number.replace(",", ".")) * 1000);
      return `${convert(start)}${end ? separator + convert(end) : ""} mi`;
    });
}
