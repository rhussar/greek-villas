const landmarkIcons = {
  wind: `<path d="M5 20h15M7 17h10c3-5 4-9 3-14-6 3-11 9-13 14Zm5 0c2-4 3-7 3-10"/>`,
  village: `<path d="m2 11 6-5 6 5M4 10v10h8V10m-5 10v-5h3v5m4-9 4-4 4 4m-7 0v9h5v-9"/>`,
  airport: `<path d="m12 2 2 8 7 4v2l-7-2v5l2 2-4-1-4 1 2-2v-5l-7 2v-2l7-4 2-8Z"/>`,
  taverna: `<path d="M5 3v5a3 3 0 0 0 6 0V3M8 3v18m10 0V3c-2 1-3 4-3 7v2h3"/>`,
  bakery: `<path d="M3 17v-3a7 7 0 0 1 7-7h4a7 7 0 0 1 7 7v3ZM8 11l2-4m3 4 2-4"/>`,
  beach: `<path d="M3 10a9 9 0 0 1 18 0ZM12 10v5M2 19c2 0 2-2 5-2s3 2 5 2 2-2 5-2 3 2 5 2"/>`,
};

export function landmarkIcon(kind) {
  const type = Object.hasOwn(landmarkIcons, kind) ? kind : "village";
  return `<span class="coastal-symbol is-${type}" aria-hidden="true"><svg viewBox="0 0 24 24">${landmarkIcons[type]}</svg></span>`;
}

export function mapLegendHtml() {
  return `
    <ul class="map-legend" aria-label="Map key">
      <li>${landmarkIcon("wind")}Kite &amp; surf</li>
      <li>${landmarkIcon("village")}Village</li>
      <li>${landmarkIcon("airport")}Airport</li>
      <li>${landmarkIcon("taverna")}Taverna</li>
      <li>${landmarkIcon("bakery")}Bakery</li>
      <li>${landmarkIcon("beach")}Beach</li>
    </ul>
  `;
}
