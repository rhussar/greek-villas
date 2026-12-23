export function formatNumber(value) {
  return new Intl.NumberFormat("en-US").format(value);
}

export function specLine(property) {
  const baths = property.bathrooms;
  return `${property.bedrooms} Beds · ${baths} Baths · ${formatNumber(property.interiorSqm)} m² · ${formatNumber(property.plotSqm)} m² Plot`;
}

export function priceLabel(priceEur) {
  return new Intl.NumberFormat("en-IE", {
    style: "currency",
    currency: "EUR",
    maximumFractionDigits: 0,
  }).format(priceEur);
}
