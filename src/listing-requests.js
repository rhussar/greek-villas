export function openListingRequests(opener) {
  const dialog = document.createElement("dialog");
  dialog.className = "listing-dialog";
  dialog.setAttribute("aria-labelledby", "listing-dialog-title");
  dialog.innerHTML = `
    <form>
      <h2 id="listing-dialog-title">Add a listing</h2>
      <p>Paste a property link for a Grok bot to research on its next check.</p>
      <label for="listing-url">Listing link</label>
      <input id="listing-url" type="url" required maxlength="2000" autocomplete="url" autocapitalize="none" autocorrect="off" spellcheck="false" enterkeyhint="go" placeholder="https://…" autofocus />
      <p role="status" class="listing-status" aria-live="polite"></p>
      <div class="listing-dialog-actions">
        <button type="button" class="ui-button ui-quiet">Close</button>
        <button type="submit" class="ui-button ui-primary">Queue listing</button>
      </div>
    </form>
    <section class="listing-pending" hidden>
      <h3>Awaiting research</h3>
      <ul></ul>
    </section>`;
  const form = dialog.querySelector("form");
  const input = dialog.querySelector("input");
  const status = dialog.querySelector("[role=status]");
  const submit = dialog.querySelector('[type="submit"]');
  const pending = dialog.querySelector(".listing-pending");
  let revision = 0;

  function showPending(requests) {
    pending.hidden = !requests.length;
    pending.querySelector("h3").textContent = `Awaiting research (${requests.length})`;
    pending.querySelector("ul").replaceChildren(...requests.map(request => {
      const item = document.createElement("li");
      const link = document.createElement("a");
      link.href = request.url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.textContent = request.url;
      item.append(link);
      return item;
    }));
  }

  form.querySelector('[type="button"]').onclick = () => dialog.close();
  dialog.onclose = () => {
    dialog.remove();
    if (opener.isConnected) opener.focus({ preventScroll: true });
  };
  dialog.onclick = event => { if (event.target === dialog) dialog.close(); };
  form.onsubmit = async event => {
    event.preventDefault();
    if (submit.disabled) return;
    revision++;
    submit.disabled = input.readOnly = true;
    submit.setAttribute("aria-busy", "true");
    submit.textContent = "Queuing…";
    status.classList.remove("is-error");
    status.textContent = "Adding link…";
    try {
      const response = await fetch("/api/listing-requests", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ url: input.value.trim() }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Couldn’t queue the link.");
      showPending(result.pendingListings);
      status.textContent = result.status === "already_added"
        ? "This home is already in the shortlist."
        : result.status === "already_queued"
          ? "This link is already awaiting research."
          : "Queued for the next Grok bot check.";
      input.value = "";
    } catch (error) {
      status.textContent = error.message || "Couldn’t queue the link. Try again.";
      status.classList.add("is-error");
    } finally {
      submit.disabled = input.readOnly = false;
      submit.removeAttribute("aria-busy");
      submit.textContent = "Queue listing";
      if (dialog.isConnected) input.focus();
    }
  };

  opener.closest("#app").append(dialog);
  dialog.showModal();
  fetch("/api/listing-requests").then(response => {
    if (!response.ok) throw new Error();
    return response.json();
  }).then(result => {
    if (dialog.isConnected && revision === 0) showPending(result.pendingListings);
  }).catch(() => {
    if (dialog.isConnected && revision === 0) {
      status.textContent = "Couldn’t load pending links. You can still add a listing.";
      status.classList.add("is-error");
    }
  });
}
