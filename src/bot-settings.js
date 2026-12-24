import { escapeHtml } from "./html.js";
import "./bot-settings.css";

const closeIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg>';

function requirementsHtml(requirements) {
  if (!requirements.length) return '<p class="bot-settings-muted">No search requirements yet.</p>';
  return [["required", "Must have"], ["preferred", "Preferences"]].map(([priority, label]) => {
    const items = requirements.filter(item => item.priority === priority);
    if (!items.length) return "";
    return `<section class="bot-requirements-group">
      <h3>${label}</h3>
      <dl>${items.map(item => `<div class="bot-requirement">
        <dt>${escapeHtml(item.title)}</dt>
        <dd>${escapeHtml(item.details)}</dd>
      </div>`).join("")}</dl>
    </section>`;
  }).join("");
}

function editorRow(item = { title: "", details: "", priority: "preferred" }) {
  return `<div class="bot-requirement-editor">
    <div class="bot-editor-heading">
      <label>Requirement<input name="title" required maxlength="80" autocapitalize="sentences" value="${escapeHtml(item.title)}"></label>
      <label>Priority<select name="priority">
        <option value="required"${item.priority === "required" ? " selected" : ""}>Must have</option>
        <option value="preferred"${item.priority === "preferred" ? " selected" : ""}>Preference</option>
      </select></label>
      <button type="button" class="bot-remove ui-button ui-icon" data-remove-requirement aria-label="Remove requirement" title="Remove requirement">${closeIcon}</button>
    </div>
    <label>Details<textarea name="details" required maxlength="1000" rows="2" autocapitalize="sentences">${escapeHtml(item.details)}</textarea></label>
  </div>`;
}

function connectionDetails(info) {
  const origin = new URL(info.post, location.href).origin;
  const settingsUrl = `${origin}/api/bot-settings`;
  const integrationUrl = `${origin}/api/integration`;
  const workflow = info.workflow || [
    "Read the integration contract for the current submission schema.",
    "Read the latest bot settings, feedback and properties before each search. Research queued listing URLs first.",
    "Submit verified listing information and photographs with POST /api/properties. Include listingRequestId for a requested listing.",
    "Check the response and open the returned property URL to confirm success.",
  ];
  const setupPrompt = [
    "Connect to Greece House Scout.",
    `Read the authenticated integration contract at ${integrationUrl}.`,
    `Before every search, read the current shared requirements at ${settingsUrl}, feedback at ${origin}/api/feedback, and existing properties at ${origin}/api/properties.`,
    info.note,
    `Authenticate using ${info.auth}.`,
    info.searchInstructions,
    ...workflow,
  ].filter(Boolean).join("\n\n");

  return { setupPrompt, html: `
    <div class="bot-settings-intro">
      <h3>Connect a bot</h3>
      <p>Give your scout the setup instructions so it can read the shared brief before each search.</p>
    </div>
    <button type="button" class="bot-settings-primary ui-button ui-primary" data-copy-setup>Copy setup instructions</button>
    <p class="bot-settings-status" data-copy-status role="status"></p>
    <section class="bot-api-section">
      <h3>App access</h3>
      <p>${escapeHtml(info.note || "Authenticate to the private app before reading or submitting listings.")}</p>
      <code class="bot-api-auth">${escapeHtml(info.auth || "")}</code>
      ${info.ingestConfigured === false ? '<p class="bot-settings-error">Configure the ingest token in App Secrets to enable submissions.</p>' : ""}
    </section>
    <section class="bot-api-section">
      <h3>API references</h3>
      <a class="bot-api-link" href="${escapeHtml(settingsUrl)}" target="_blank" rel="noopener noreferrer"><span>Current search requirements</span><code>GET /api/bot-settings ↗</code></a>
      <a class="bot-api-link" href="${escapeHtml(integrationUrl)}" target="_blank" rel="noopener noreferrer"><span>Integration contract</span><code>GET /api/integration ↗</code></a>
      <a class="bot-api-link" href="${escapeHtml(origin + "/api/feedback")}" target="_blank" rel="noopener noreferrer"><span>Family feedback and listing queue</span><code>GET /api/feedback ↗</code></a>
      <a class="bot-api-link" href="${escapeHtml(origin + "/api/properties")}" target="_blank" rel="noopener noreferrer"><span>Existing property listings</span><code>GET /api/properties ↗</code></a>
    </section>
    <section class="bot-api-section">
      <h3>Research workflow</h3>
      <ol>${workflow.map(step => `<li>${escapeHtml(step)}</li>`).join("")}</ol>
    </section>
    <details class="bot-api-section" data-setup-details>
      <summary>Full setup instructions</summary>
      <pre>${escapeHtml(setupPrompt)}</pre>
    </details>
    <details class="bot-api-section">
      <summary>Property submission schema</summary>
      <pre>${escapeHtml(JSON.stringify(info.schema, null, 2))}</pre>
    </details>` };
}

function renderOwnerSignIn(dialog, access) {
  dialog.classList.add("bot-settings-owner-access");
  dialog.insertAdjacentHTML("beforeend", `
    <div class="bot-settings-body">
      ${access.ownerCanSignIn
        ? '<button type="button" class="bot-settings-primary ui-button ui-primary" data-owner-signin>Sign in as owner</button>'
        : `<a class="bot-settings-primary ui-button ui-primary" href="${escapeHtml(access.ownerSignIn || "/__cursor/sign-in")}?return_to=${encodeURIComponent(location.pathname)}">Sign in as owner</a>`}
      <p class="bot-settings-status" role="status"></p>
    </div>`);
  dialog.querySelector("[data-owner-signin]")?.addEventListener("click", async event => {
    const button = event.currentTarget;
    button.disabled = true;
    try {
      const response = await fetch("/api/owner-session", {
        method: "POST", headers: { "content-type": "application/json" }, body: "{}",
      });
      if (!response.ok) throw new Error();
      location.reload();
    } catch {
      dialog.querySelector('[role="status"]').textContent = "Couldn’t sign in. Please try again.";
      button.disabled = false;
    }
  });
}

export function openBotSettings(opener, access) {
  const dialog = document.createElement("dialog");
  dialog.className = "bot-settings";
  dialog.setAttribute("aria-labelledby", "bot-settings-title");
  dialog.innerHTML = `
    <header class="bot-settings-header">
      <h2 id="bot-settings-title"${access.family ? "" : ' tabindex="-1" autofocus'}>Bot settings</h2>
      <button type="button" class="bot-settings-close ui-button ui-glass ui-icon" data-close-settings aria-label="Close bot settings"${access.family ? " autofocus" : ""}>${closeIcon}</button>
    </header>`;
  dialog.querySelector("[data-close-settings]").onclick = () => dialog.close();
  dialog.onclose = () => {
    dialog.remove();
    if (opener.isConnected) opener.focus({ preventScroll: true });
  };
  dialog.onclick = event => { if (event.target === dialog) dialog.close(); };

  function showDialog() {
    opener.closest("#app").append(dialog);
    dialog.showModal();
  }

  if (!access.family) {
    renderOwnerSignIn(dialog, access);
    showDialog();
    return;
  }

  dialog.insertAdjacentHTML("beforeend", `
    <nav class="bot-settings-tabs" aria-label="Bot settings sections">
      <button type="button" data-settings-tab="requirements" aria-pressed="true">Search requirements</button>
      <button type="button" data-settings-tab="connection" aria-pressed="false">Connect a bot</button>
    </nav>
    <div class="bot-settings-body">
      <section data-settings-panel="requirements">
        <div class="bot-settings-intro bot-settings-summary-heading">
          <div><h3>Family search brief</h3><p>Connected scouts read this before each search.</p></div>
          <button type="button" class="bot-settings-secondary ui-button" data-edit-requirements disabled>Edit requirements</button>
        </div>
        <div data-requirement-list><p class="bot-settings-muted" role="status">Loading requirements…</p></div>
        <form data-requirement-form hidden>
          <fieldset>
            <div data-requirement-rows></div>
            <button type="button" class="bot-settings-secondary ui-button" data-add-requirement>+ Add requirement</button>
            <div class="bot-settings-actions">
              <p class="bot-settings-status" data-save-status role="status"></p>
              <button type="button" class="ui-button ui-quiet" data-cancel-requirements>Cancel</button>
              <button type="submit" class="bot-settings-primary ui-button ui-primary">Save requirements</button>
            </div>
          </fieldset>
        </form>
        <p class="bot-settings-status" data-requirement-status role="status"></p>
      </section>
      <section data-settings-panel="connection" hidden><p class="bot-settings-muted">Loading connection instructions…</p></section>
    </div>`);

  const editButton = dialog.querySelector("[data-edit-requirements]");
  const list = dialog.querySelector("[data-requirement-list]");
  const form = dialog.querySelector("[data-requirement-form]");
  const rows = form.querySelector("[data-requirement-rows]");
  const fieldset = form.querySelector("fieldset");
  const saveStatus = form.querySelector("[data-save-status]");
  const status = dialog.querySelector("[data-requirement-status]");
  const connection = dialog.querySelector('[data-settings-panel="connection"]');
  const body = dialog.querySelector(".bot-settings-body");
  let settings;

  function resetScroll() {
    body.scrollTop = 0;
    dialog.scrollTop = 0;
  }

  function showRequirements() {
    list.innerHTML = requirementsHtml(settings.requirements);
    form.hidden = true;
    list.hidden = false;
    editButton.hidden = false;
    editButton.disabled = false;
  }

  function editRequirements() {
    rows.innerHTML = settings.requirements.map(editorRow).join("");
    list.hidden = true;
    form.hidden = false;
    editButton.hidden = true;
    status.textContent = "";
    saveStatus.textContent = "";
    (rows.querySelector("input") || form.querySelector("[data-add-requirement]")).focus();
  }

  dialog.querySelectorAll("[data-settings-tab]").forEach(button => {
    button.onclick = () => {
      dialog.querySelectorAll("[data-settings-tab]").forEach(tab => tab.setAttribute("aria-pressed", String(tab === button)));
      dialog.querySelectorAll("[data-settings-panel]").forEach(panel => {
        panel.hidden = panel.dataset.settingsPanel !== button.dataset.settingsTab;
      });
      resetScroll();
    };
  });

  editButton.onclick = editRequirements;
  form.querySelector("[data-cancel-requirements]").onclick = showRequirements;
  form.querySelector("[data-add-requirement]").onclick = () => {
    if (rows.children.length >= 40) {
      saveStatus.textContent = "You can add up to 40 requirements.";
      return;
    }
    rows.insertAdjacentHTML("beforeend", editorRow());
    rows.lastElementChild.querySelector("input").focus();
  };
  rows.onclick = event => event.target.closest("[data-remove-requirement]")?.closest(".bot-requirement-editor").remove();

  form.onsubmit = async event => {
    event.preventDefault();
    if (fieldset.disabled) return;
    const requirements = [...rows.children].map(row => ({
      title: row.querySelector('[name="title"]').value.trim(),
      details: row.querySelector('[name="details"]').value.trim(),
      priority: row.querySelector('[name="priority"]').value,
    }));
    fieldset.disabled = true;
    saveStatus.textContent = "Saving…";
    try {
      const response = await fetch("/api/bot-settings", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ version: settings.version, requirements }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Couldn’t save requirements.");
      settings = result.botSettings;
      showRequirements();
      status.textContent = "Saved. Scouts will see the updated brief on their next check.";
      resetScroll();
    } catch (error) {
      saveStatus.textContent = error.message || "Couldn’t save requirements. Please try again.";
    } finally {
      fieldset.disabled = false;
    }
  };

  showDialog();
  fetch("/api/integration").then(async response => {
    if (!response.ok) throw new Error();
    return response.json();
  }).then(info => {
    if (!dialog.isConnected) return;
    settings = info.botSettings;
    showRequirements();
    const { html, setupPrompt } = connectionDetails(info);
    connection.innerHTML = html;
    connection.querySelector("[data-copy-setup]").onclick = async () => {
      const copyStatus = connection.querySelector("[data-copy-status]");
      try {
        await navigator.clipboard.writeText(setupPrompt);
        copyStatus.textContent = "Copied. Paste the instructions into your bot.";
      } catch {
        connection.querySelector("[data-setup-details]").open = true;
        copyStatus.textContent = "Select and copy the full setup instructions below.";
      }
    };
  }).catch(() => {
    if (!dialog.isConnected) return;
    list.innerHTML = '<p class="bot-settings-error">Couldn’t load the bot settings. Close and reopen to retry.</p>';
    connection.innerHTML = '<p class="bot-settings-error">Couldn’t load the connection instructions. Close and reopen to retry.</p>';
  });
}
