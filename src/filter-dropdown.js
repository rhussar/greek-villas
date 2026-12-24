import "./filter-dropdown.css";

const icon = (path, className = "") => `<svg class="${className}" viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg>`;
const icons = {
  all: icon("m3 10 9-7 9 7M5 9v11h5v-6h4v6h5V9"),
  new: icon("M20 12a8 8 0 1 1-16 0 8 8 0 0 1 16 0Zm-7 0a1 1 0 1 1-2 0 1 1 0 0 1 2 0Z"),
  saved: icon("M7 10v11H3V10h4Zm0 0 5-7c2.2 0 3.5 2 2.5 5l-.6 2H19a2 2 0 0 1 2 2.5l-1.5 6.1A3 3 0 0 1 16.6 21H7"),
  passed: icon("M7 10v11H3V10h4Zm0 0 5-7c2.2 0 3.5 2 2.5 5l-.6 2H19a2 2 0 0 1 2 2.5l-1.5 6.1A3 3 0 0 1 16.6 21H7", "filter-dislike"),
};
const check = icon("m5 12 4 4L19 6", "filter-check");

export function filterMenuHtml(options, activeId) {
  const active = options.find(option => option.id === activeId);
  return `<div class="filter-control">
    <button type="button" class="filter-trigger ui-button ui-glass ui-overlay" data-filter-homes aria-haspopup="menu" aria-expanded="false" aria-controls="home-filter-menu" aria-label="Filter homes, ${active.label} (${active.count})">
      <span>${active.label}</span><span class="filter-count">${active.count}</span>
      ${icon("m6 9 6 6 6-6", "filter-chevron")}
    </button>
    <div id="home-filter-menu" class="filter-menu" role="menu" aria-label="Filter homes" hidden>
      ${options.map(({ id, label, count }) => `<button type="button" class="filter-option ui-button ui-quiet" data-filter-option="${id}" role="menuitemradio" aria-checked="${id === activeId}" tabindex="-1">
        ${icons[id]}<span>${label}</span><span class="filter-count">${count}</span>${check}
      </button>`).join("")}
    </div>
  </div>`;
}

function setOpen(control, open, focus = false) {
  const trigger = control.querySelector("[data-filter-homes]");
  control.querySelector(".filter-menu").hidden = !open;
  trigger.setAttribute("aria-expanded", String(open));
  if (focus) {
    const target = open ? control.querySelector('[aria-checked="true"]') : trigger;
    target?.focus({ preventScroll: true });
  }
}

export function bindHomeFilter(onSelect) {
  document.addEventListener("click", event => {
    const control = document.querySelector(".filter-control");
    if (!control) return;
    const trigger = event.target.closest("[data-filter-homes]");
    const option = event.target.closest("[data-filter-option]");
    if (trigger) {
      const opening = trigger.getAttribute("aria-expanded") !== "true";
      setOpen(control, opening, true);
    } else if (option) {
      setOpen(control, false);
      onSelect(option.dataset.filterOption);
      document.querySelector("[data-filter-homes]")?.focus({ preventScroll: true });
    } else if (!control.contains(event.target)) {
      setOpen(control, false);
    }
  });

  document.addEventListener("focusin", event => {
    const control = document.querySelector(".filter-control");
    if (control && !control.contains(event.target)) setOpen(control, false);
  });

  document.addEventListener("keydown", event => {
    const control = event.target.closest(".filter-control");
    if (!control) return;
    const trigger = control.querySelector("[data-filter-homes]");
    const open = trigger.getAttribute("aria-expanded") === "true";
    const options = [...control.querySelectorAll("[data-filter-option]")];
    if (open && event.key === "Escape") {
      event.preventDefault();
      setOpen(control, false, true);
    } else if (open && event.key === "Tab") {
      setOpen(control, false, true);
    } else if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
      event.preventDefault();
      if (!open) setOpen(control, true);
      const index = options.indexOf(document.activeElement);
      const next = event.key === "Home" ? 0 : event.key === "End" ? options.length - 1 :
        event.key === "ArrowDown" ? (index + 1) % options.length :
        (index < 0 ? options.length - 1 : (index - 1 + options.length) % options.length);
      options[next].focus({ preventScroll: true });
    }
  });
}
