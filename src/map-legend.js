const landmarkIcons = {
  wind: `<path d="M5 20h15M7 17h10c3-5 4-9 3-14-6 3-11 9-13 14Zm5 0c2-4 3-7 3-10"/>`,
  village: `<path d="m2 11 6-5 6 5M4 10v10h8V10m-5 10v-5h3v5m4-9 4-4 4 4m-7 0v9h5v-9"/>`,
  airport: `<path d="m12 2 2 8 7 4v2l-7-2v5l2 2-4-1-4 1 2-2v-5l-7 2v-2l7-4 2-8Z"/>`,
};

export function landmarkIcon(kind) {
  const type = Object.hasOwn(landmarkIcons, kind) ? kind : "village";
  return `<span class="coastal-symbol is-${type}" aria-hidden="true"><svg viewBox="0 0 24 24">${landmarkIcons[type]}</svg></span>`;
}

export function mapLegendHtml() {
  return `
    <ul class="map-legend" aria-label="Map legend">
      <li>${landmarkIcon("wind")}Wind spot</li>
      <li>${landmarkIcon("village")}Village</li>
      <li>${landmarkIcon("airport")}Airport</li>
    </ul>
  `;
}
