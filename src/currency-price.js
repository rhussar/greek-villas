import { escapeHtml } from "./html.js";
import "./currency-price.css";

const dollars = new Intl.NumberFormat("en-US", {
  style: "currency", currency: "USD", maximumFractionDigits: 0,
});
const rateDate = new Intl.DateTimeFormat("en-US", {
  month: "short", day: "numeric", year: "numeric", timeZone: "UTC",
});

let cachedRate;
let expiresAt = 0;
let pending;

function latestRate() {
  if (cachedRate && Date.now() < expiresAt) return Promise.resolve(cachedRate);
  pending ??= fetch("/api/exchange-rate")
    .then(response => {
      if (!response.ok) throw new Error("Rate unavailable");
      return response.json();
    })
    .then(data => {
      if (!Number.isFinite(data.rate) || data.rate <= 0 || !Number.isFinite(Date.parse(data.date))) {
        throw new Error("Invalid rate");
      }
      cachedRate = data;
      expiresAt = Date.now() + (data.stale ? 60_000 : 10 * 60 * 1000);
      return data;
    })
    .finally(() => { pending = undefined; });
  return pending;
}

export function currencyPriceHtml({ priceEur, priceLabel, slug }) {
  const euro = Number(priceEur);
  if (!Number.isFinite(euro) || euro <= 0) return escapeHtml(priceLabel);
  const id = `usd-price-${escapeHtml(slug)}`;
  return `<span class="currency-price" data-price-eur="${euro}">
    <button type="button" class="currency-price-trigger" aria-expanded="false" aria-controls="${id}" aria-label="${escapeHtml(priceLabel)}. Show US dollar estimate">${escapeHtml(priceLabel)}</button>
    <span id="${id}" class="currency-tooltip" role="status" aria-live="polite" hidden></span>
  </span>`;
}

export function bindCurrencyPrices() {
  let active;
  let pinned = false;
  let revision = 0;

  function close() {
    revision++;
    if (active) {
      active.querySelector(".currency-tooltip").hidden = true;
      active.querySelector("button").setAttribute("aria-expanded", "false");
    }
    active = undefined;
    pinned = false;
  }

  function open(wrapper, pin = false) {
    if (active === wrapper) {
      if (pin) pinned = true;
      return;
    }
    close();
    active = wrapper;
    pinned = pin;
    const version = ++revision;
    const tooltip = wrapper.querySelector(".currency-tooltip");
    wrapper.querySelector("button").setAttribute("aria-expanded", "true");
    tooltip.hidden = false;
    tooltip.textContent = "Checking exchange rate…";
    latestRate().then(data => {
      if (version !== revision || !wrapper.isConnected) return;
      const amount = dollars.format(Number(wrapper.dataset.priceEur) * data.rate);
      const date = rateDate.format(new Date(data.date));
      tooltip.innerHTML = `<span class="currency-tooltip-amount">≈ ${escapeHtml(amount)} USD</span>
        <span class="currency-tooltip-note">${data.stale ? "Last available ECB rate" : "ECB reference rate"} · ${escapeHtml(date)}</span>`;
    }).catch(() => {
      if (version === revision && wrapper.isConnected) tooltip.textContent = "USD estimate unavailable. Try again.";
    });
  }

  document.addEventListener("pointerover", event => {
    const wrapper = event.target.closest(".currency-price");
    if (wrapper && event.pointerType !== "touch" && !wrapper.contains(event.relatedTarget)) open(wrapper);
  });
  document.addEventListener("pointerout", event => {
    const wrapper = event.target.closest(".currency-price");
    if (wrapper && wrapper === active && !pinned && !wrapper.contains(event.relatedTarget) &&
        !wrapper.querySelector("button").matches(":focus-visible")) close();
  });
  document.addEventListener("focusin", event => {
    const trigger = event.target.closest(".currency-price-trigger");
    if (trigger?.matches(":focus-visible")) open(trigger.closest(".currency-price"));
    else if (active && !active.contains(event.target)) close();
  });
  document.addEventListener("click", event => {
    const trigger = event.target.closest(".currency-price-trigger");
    if (trigger) {
      const wrapper = trigger.closest(".currency-price");
      if (active === wrapper && pinned) close();
      else open(wrapper, true);
    } else if (active && !active.contains(event.target)) close();
  });
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && active?.isConnected) {
      event.preventDefault();
      close();
    }
  });
}
