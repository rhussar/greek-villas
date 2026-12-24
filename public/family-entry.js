const form = document.querySelector("[data-family-join]");
const button = form.querySelector("button");
const guestButton = form.querySelector("[data-join-guest]");
const error = form.querySelector('[role="alert"]');
const locked = document.getElementById("locked");
const inviteLink = form.elements.inviteLink;
const invitationField = form.querySelector("[data-invitation-field]");
const requestNew = form.querySelector("[data-request-new-invitation]");
const home = document.body.hasAttribute("data-family-home");
const returning = home && Boolean(inviteLink) && new URLSearchParams(location.search).has("sign-in");
const pendingHouseKey = "greek-villas:pending-house";

function invitationCode(hash = location.hash) {
  const code = new URLSearchParams(hash.slice(1)).get("join");
  return /^[A-Za-z0-9_-]{32}$/.test(code ?? "") ? code : null;
}

function pastedInvitation(value) {
  try {
    const url = new URL(value.trim());
    return url.origin === location.origin && invitationCode(url.hash) ? url : null;
  } catch {
    return null;
  }
}

function housePath(path) {
  const slug = /^\/property\/([a-z0-9]+(?:-[a-z0-9]+)*)\/*$/.exec(path)?.[1];
  return slug ? `/property/${slug}` : null;
}

const currentHouse = housePath(location.pathname);
function rememberHouse(lifetime) {
  if (!currentHouse) return;
  try {
    const saved = JSON.parse(localStorage.getItem(pendingHouseKey));
    localStorage.setItem(pendingHouseKey, JSON.stringify({
      path: currentHouse,
      expires: Math.max(Date.now() + lifetime, saved?.path === currentHouse ? saved.expires : 0),
    }));
  } catch {}
}
rememberHouse(30 * 60 * 1000);
document.querySelector("[data-family-request]").addEventListener("family-access-requested", () => {
  rememberHouse(7 * 24 * 60 * 60 * 1000);
});

function takePendingHouse() {
  try {
    const saved = JSON.parse(localStorage.getItem(pendingHouseKey));
    localStorage.removeItem(pendingHouseKey);
    return saved?.expires > Date.now() ? housePath(saved.path) : null;
  } catch {
    return null;
  }
}

function showEntry() {
  const hasCode = Boolean(invitationCode());
  const needsLink = returning && !hasCode;
  const joining = returning || hasCode;
  locked.hidden = joining;
  form.hidden = !joining;
  const source = hasCode ? location : needsLink && pastedInvitation(inviteLink.value);
  const restore = source && new URLSearchParams(source.hash.slice(1)).get("restore") === "1";
  form.elements.name.closest("label").hidden = Boolean(restore);
  button.textContent = restore ? "Open my profile" : returning ? "Sign in" : "Join with your name";
  guestButton.hidden = !hasCode || restore;
  owner.parentElement.hidden = hasCode;
  invitationField.hidden = inviteLink.disabled = !needsLink;
  requestNew.hidden = !needsLink;
  form.querySelector("p").textContent = restore ? "Open your existing family profile and votes."
    : needsLink ? "Use your invite link or ask Ronan for a new link to your profile."
    : "You’re invited to the family shortlist.";
  document.body.classList.toggle("family-welcome", home && !joining);
  document.body.classList.toggle("family-join-entry", joining);
  document.body.classList.toggle("family-invite-backdrop", home && hasCode);
  error.textContent = "";
}

const owner = document.getElementById("owner-sign-in");
owner.addEventListener("click", async event => {
  takePendingHouse();
  if (!owner.hasAttribute("data-preview-owner")) return;
  event.preventDefault();
  const ownerError = document.getElementById("owner-sign-in-error");
  ownerError.textContent = "";
  try {
    const response = await fetch("/api/owner-session", {
      method: "POST", headers: { "content-type": "application/json" }, body: "{}",
    });
    if (!response.ok) throw new Error();
    location.reload();
  } catch {
    ownerError.textContent = "Couldn’t sign in. Try again.";
  }
});
inviteLink.addEventListener("input", showEntry);
window.addEventListener("hashchange", showEntry);
showEntry();
form.addEventListener("submit", async event => {
  event.preventDefault();
  if (button.disabled) return;
  const directCode = invitationCode();
  const pasted = !directCode && returning && pastedInvitation(inviteLink.value);
  const code = directCode || (pasted && invitationCode(pasted.hash));
  if (!code) {
    error.textContent = "Paste a valid Greek Villas invite link.";
    return;
  }
  const guest = Boolean(directCode && guestButton && event.submitter === guestButton);
  button.disabled = true;
  if (guestButton) guestButton.disabled = true;
  error.textContent = "";
  try {
    const response = await fetch("/api/family-access", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code, name: guest ? "" : form.elements.name.value.trim(), guest }),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error);
    const pendingHouse = takePendingHouse();
    const destination = currentHouse || housePath(pasted?.pathname) || pendingHouse;
    if (returning) {
      location.replace(destination || "/");
      return;
    }
    if (destination && destination !== location.pathname) {
      location.replace(destination);
      return;
    }
    history.replaceState(history.state, "", location.pathname + location.search);
    location.reload();
  } catch (failure) {
    requestNew.hidden = false;
    requestNew.querySelector("a").href = currentHouse || housePath(pasted?.pathname) || "/";
    error.textContent = failure.message || "Couldn’t open this family link. Try again.";
    button.disabled = false;
    if (guestButton) guestButton.disabled = false;
  }
});
