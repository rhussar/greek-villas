import { cropPhoto, openPhoto } from "./profile-photo.js";
import { escapeHtml } from "./html.js";
import { openListingRequests } from "./listing-requests.js";
import "./profiles.css";

const KEY = "greece-house-scout:profile";
const icon = path => `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="${path}"/></svg>`;
const edit = icon("M4 20l4.4-1L20 7.4a2.5 2.5 0 0 0-3.5-3.5L5 15.5 4 20Zm10-13.5 3.5 3.5");
const add = icon("M12 5v14M5 12h14");
const mail = icon("M4 5h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Zm-2 2 10 7 10-7");
const signOut = icon("M10 17l5-5-5-5m5 5H3m6-8h9a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H9");
const close = icon("M6 6l12 12M6 18 18 6");
const check = icon("M4 12l5 5L20 6");
const camera = icon("M8 6l1.5-2h5L16 6h3a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h3Zm8 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z");

export function selectedProfile(profiles) {
  let id;
  try { id = localStorage.getItem(KEY); } catch {}
  const owned = profiles.filter(p => p.canManage);
  return owned.find(p => p.id === id) || owned[0];
}

export function avatar({ name, photo, colorIndex }) {
  const words = name.trim().split(/\s+/);
  const letters = [words[0], ...(words.length > 1 ? [words.at(-1)] : [])]
    .map(word => Array.from(word)[0]).join("").toLocaleUpperCase();
  const tone = Number.isInteger(colorIndex) && colorIndex > 0 ? colorIndex - 1 : 0;
  const colorClass = tone < 10 ? `tone-${tone}` : "custom-tone";
  const style = tone < 10 ? "" : ` style="--avatar-hue: ${tone * 137.508 % 360}"`;
  return `<span class="avatar ${colorClass}"${style} aria-hidden="true">${letters ? escapeHtml(letters) : camera}
    ${photo ? `<img src="${escapeHtml(photo)}" alt="">` : ""}</span>`;
}

// Keep the initials underneath in case the image was removed on another device.
document.addEventListener("error", event => {
  if (event.target.matches?.(".avatar img")) event.target.remove();
}, true);

export function profileButton(profile) {
  if (!profile) return '<button type="button" class="profile-button ui-button" aria-haspopup="dialog" aria-label="Family profiles">＋</button>';
  return `<button type="button" class="profile-button ui-button" aria-label="Family profiles, ${escapeHtml(profile.name)}"
    title="${escapeHtml(profile.name)} · Switch or edit profile" aria-haspopup="dialog">${avatar(profile)}</button>`;
}

export function openProfiles(profiles, current, onSelect, access, opener) {
  profiles = [...profiles].sort((a, b) => Number(b.id === current?.id) - Number(a.id === current?.id));
  const dialog = document.createElement("dialog");
  dialog.className = "profiles";
  dialog.setAttribute("aria-labelledby", "profiles-title");
  const heading = (title, closeStyle = "ui-glass") => `<header><h2 id="profiles-title">${title}</h2>
    <button type="button" class="ui-button ${closeStyle} ui-icon" data-close aria-label="Close profiles">${close}</button></header>`;
  dialog.onclose = () => dialog.remove();
  dialog.onclick = event => {
    if (event.target === dialog || event.target.closest("[data-close]")) dialog.close();
  };

  function choose(profile) {
    try { localStorage.setItem(KEY, profile.id); } catch {}
    dialog.close();
    onSelect(profile);
  }

  function list() {
    const canSwitch = profiles.filter(profile => profile.canManage).length > 1;
    const limit = 4;
    const rows = profiles.map((profile, index) => {
      const selected = profile.id === current?.id;
      const name = escapeHtml(profile.name);
      const identity = `${avatar(profile)}<span class="profile-name">${name}</span>`;
      return `<div class="profile-row"${index >= limit ? " hidden" : ""}>
        ${canSwitch && profile.canManage
          ? `<button type="button" class="profile-identity ui-button ui-quiet" data-choose="${index}" aria-pressed="${selected}">
              ${identity}${selected ? check : ""}
            </button>`
          : `<div class="profile-identity">${identity}</div>`}
        ${profile.canManage ? `<button type="button" class="ui-button ui-icon ui-quiet" data-edit="${index}" aria-label="Edit ${name}">${edit}</button>` : ""}
      </div>`;
    }).join("");
    dialog.innerHTML = `<section class="profile-menu">${heading("Family profiles", "ui-quiet")}
      ${rows}
      ${profiles.length > limit ? '<button type="button" class="profile-menu-action ui-button ui-quiet" data-more aria-expanded="false">See more</button>' : ""}
      <div class="profile-action-group">
        <button class="profile-menu-action ui-button ui-quiet" type="button" data-add-listing aria-haspopup="dialog">${add} Add listing</button>
      </div>
      ${access.admin ? `<div class="profile-action-group">
        <button class="profile-menu-action ui-button ui-quiet" type="button" data-invite>${mail} Invite family</button>
      </div>` : ""}
      ${access.familySession ? `<div class="profile-action-group">
        <button class="profile-menu-action ui-button ui-quiet" type="button" data-family-signout>${signOut} Sign out</button>
      </div>` : ""}
    </section>`;
    const title = dialog.querySelector("#profiles-title");
    title.tabIndex = -1;
    title.autofocus = true;
    if (dialog.open) title.focus({ preventScroll: true });
    dialog.querySelector("[data-more]")?.addEventListener("click", event => {
      const button = event.currentTarget;
      const expanded = button.getAttribute("aria-expanded") === "true";
      for (const row of Array.from(dialog.querySelectorAll(".profile-row")).slice(limit)) row.hidden = expanded;
      button.setAttribute("aria-expanded", String(!expanded));
      button.textContent = expanded ? "See more" : "See less";
    });
    dialog.querySelectorAll("[data-choose]").forEach(b => b.onclick = () => choose(profiles[b.dataset.choose]));
    dialog.querySelectorAll("[data-edit]").forEach(b => b.onclick = () => editor(profiles[b.dataset.edit]));
    dialog.querySelector("[data-add-listing]").onclick = () => {
      dialog.close();
      openListingRequests(opener);
    };
    dialog.querySelector("[data-invite]")?.addEventListener("click", inviteEditor);
    dialog.querySelector("[data-family-signout]")?.addEventListener("click", async event => {
      const button = event.currentTarget;
      button.disabled = true;
      try {
        const result = await fetch("/api/family-signout", {
          method: "POST", headers: { "content-type": "application/json" }, body: "{}",
        });
        if (!result.ok) throw new Error();
        location.replace("/?sign-in");
      } catch {
        button.textContent = "Try signing out again";
        button.disabled = false;
      }
    });
  }

  function inviteEditor() {
    dialog.innerHTML = `<form class="invite-editor">${heading("Invite family")}
      <p data-terms>Share one link in your family chat. Anyone with the link can join for 72 hours.</p>
      <p role="alert"></p>
      <button type="submit" class="ui-button ui-primary" aria-live="polite">Copy invite link</button>
      <input type="text" readonly hidden aria-label="Invite link" autocomplete="off">
    </form>`;
    const title = dialog.querySelector("#profiles-title");
    title.tabIndex = -1;
    title.focus({ preventScroll: true });
    const form = dialog.querySelector("form");
    const submit = form.querySelector('[type="submit"]');
    const error = form.querySelector('[role="alert"]');
    const link = form.querySelector("input[readonly]");
    link.onclick = () => link.select();
    let pending;
    async function createInviteUrl() {
      const response = await fetch("/api/family-invites", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ group: true }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Couldn’t create an invitation.");
      const url = new URL(location.origin);
      url.pathname = "/";
      url.hash = new URLSearchParams({ join: result.code });
      link.value = pending = url.href;
      link.hidden = false;
      return pending;
    }
    form.onsubmit = async event => {
      event.preventDefault();
      if (submit.disabled) return;
      const clipboard = navigator.clipboard;
      submit.disabled = true;
      submit.textContent = "Copying…";
      error.textContent = "";

      const inviteUrl = pending;
      const url = inviteUrl ? Promise.resolve(inviteUrl) : createInviteUrl();
      async function copyInvite() {
        if (inviteUrl) return clipboard.writeText(inviteUrl);
        if (clipboard?.write && typeof ClipboardItem === "function") {
          // Start the clipboard write during the click, even while the invite is being created.
          const text = url.then(value => new Blob([value], { type: "text/plain" }));
          return clipboard.write([new ClipboardItem({ "text/plain": text })]);
        }
        return clipboard.writeText(await url);
      }
      const [created, copied] = await Promise.allSettled([url, copyInvite()]);
      if (created.status === "rejected") {
        error.textContent = created.reason?.message || "Couldn’t create an invitation.";
      } else if (copied.status === "rejected") {
        error.textContent = "Select the link below and copy it manually.";
      }
      if (copied.status === "fulfilled") {
        submit.textContent = "Copied · Copy again";
      } else submit.textContent = "Copy invite link";
      submit.disabled = false;
    };
  }

  function editor(existing) {
    let photo;
    dialog.innerHTML = `<form>
      ${heading("Edit profile")}
      <div class="profile-fields">
        <input type="file" accept="image/*,.heic,.heif,.avif,.webp,.jfif" hidden>
        <button type="button" class="ui-button ui-glass" data-upload></button>
        <input type="text" id="profile-name" required maxlength="50" autocomplete="off" autocapitalize="words" enterkeyhint="done" aria-label="Name" placeholder="Name">
      </div>
      <div class="photo-tools" hidden>
        <button type="button" class="ui-button ui-quiet" data-crop>Crop photo</button>
        <button type="button" class="ui-button ui-quiet" data-remove>Remove photo</button>
      </div>
      <div class="photo-crop" hidden>
        <p>Drag to position your photo.</p>
        <div data-preview></div>
        <div class="crop-actions">
          <button type="button" class="ui-button ui-quiet" data-cancel>Cancel</button>
          <button type="button" class="ui-button ui-primary" data-apply>Use photo</button>
        </div>
      </div>
      <p role="alert"></p>
      <button type="submit" class="ui-button ui-primary">Save ${check}</button>
    </form>`;
    const form = dialog.querySelector("form");
    const name = form.querySelector("#profile-name");
    const file = form.querySelector('[type="file"]');
    const upload = form.querySelector("[data-upload]");
    const remove = form.querySelector("[data-remove]");
    const tools = form.querySelector(".photo-tools");
    const crop = form.querySelector(".photo-crop");
    const viewport = crop.querySelector("[data-preview]");
    const fields = form.querySelector(".profile-fields");
    const title = form.querySelector("h2");
    let source;
    let image;
    let getPhoto;
    const submit = form.querySelector('[type="submit"]');
    const error = form.querySelector('[role="alert"]');
    name.value = existing.name;
    function preview() {
      const src = photo === undefined ? existing.photo : photo;
      const displayName = name.value.trim();
      upload.innerHTML = avatar({ name: displayName, photo: src, colorIndex: existing.colorIndex }) +
        (displayName || src ? `<span class="camera-badge">${camera}</span>` : "");
      tools.hidden = !src || !crop.hidden;
      upload.title = src ? "Change photo" : "Add photo";
      upload.setAttribute("aria-label", upload.title);
      name.setCustomValidity(displayName ? "" : "Enter a name.");
      submit.disabled = upload.disabled || !crop.hidden;
    }
    preview();
    name.oninput = preview;
    name.focus();
    upload.onclick = () => file.click();
    remove.onclick = () => {
      photo = null;
      source = null;
      preview();
    };

    function finishCrop(apply) {
      if (apply) {
        photo = getPhoto();
        source = image;
      }
      image = getPhoto = null;
      viewport.replaceChildren();
      title.textContent = "Edit profile";
      crop.hidden = true;
      fields.hidden = submit.hidden = false;
      preview();
      upload.focus({ preventScroll: true });
    }

    async function startCrop(load) {
      upload.disabled = remove.disabled = submit.disabled = true;
      tools.hidden = true;
      upload.setAttribute("aria-busy", "true");
      error.textContent = "Opening photo…";
      try {
        image = await load();
        if (!dialog.open) return;
        getPhoto = cropPhoto(viewport, image);
        error.textContent = "";
        title.textContent = "Crop photo";
        fields.hidden = submit.hidden = true;
        crop.hidden = false;
        viewport.querySelector("canvas").focus({ preventScroll: true });
      } catch {
        error.textContent = "Couldn’t read this image. Choose another photo or export it as a JPEG.";
      } finally {
        upload.disabled = remove.disabled = false;
        upload.removeAttribute("aria-busy");
        preview();
      }
    }
    crop.querySelector("[data-apply]").onclick = () => finishCrop(true);
    crop.querySelector("[data-cancel]").onclick = () => finishCrop(false);
    dialog.oncancel = event => {
      if (crop.hidden) return;
      event.preventDefault();
      finishCrop(false);
    };
    form.querySelector("[data-crop]").onclick = () => startCrop(async () => {
      if (source) return source;
      const response = await fetch(existing.photo);
      if (!response.ok) throw new Error("Photo unavailable");
      return openPhoto(await response.blob());
    });
    file.onchange = () => {
      const selected = file.files[0];
      file.value = "";
      if (selected) startCrop(() => openPhoto(selected));
    };
    form.onsubmit = async event => {
      event.preventDefault();
      if (submit.disabled) return;
      const label = submit.innerHTML;
      submit.disabled = upload.disabled = remove.disabled = name.readOnly = true;
      submit.setAttribute("aria-busy", "true");
      submit.textContent = "Saving…";
      try {
        const res = await fetch("/api/profiles", {
          method: "POST", headers: { "content-type": "application/json" },
          body: JSON.stringify({ id: existing.id, name: name.value.trim(), photo }),
        });
        if (!res.ok) throw new Error((await res.json()).error);
        const { profile } = await res.json();
        Object.assign(existing, profile);
        choose(current && existing.id !== current.id ? current : profile);
      } catch (failure) {
        error.textContent = failure.message || "Couldn’t save this profile. Please try again.";
        submit.disabled = upload.disabled = remove.disabled = name.readOnly = false;
        submit.removeAttribute("aria-busy");
        submit.innerHTML = label;
      }
    };
  }

  list();
  document.getElementById("app").append(dialog);
  dialog.showModal();
}

export function invitationFromLocation() {
  const code = new URLSearchParams(location.hash.slice(1)).get("join");
  if (!code) return null;
  history.replaceState(history.state, "", location.pathname + location.search);
  return code;
}

export function openFamilyAccess(code = "") {
  if (document.querySelector("dialog.family-access")) return;
  const dialog = document.createElement("dialog");
  dialog.className = code ? "profiles family-access family-invitation" : "profiles family-access";
  dialog.setAttribute("aria-labelledby", "family-access-title");
  dialog.innerHTML = `<form ${code ? "" : "data-family-request"}>
    <header><h2 id="family-access-title">${code ? "You’re invited" : "Family access"}</h2>
      ${code ? "" : `<button type="button" class="ui-button ui-glass ui-icon" data-close aria-label="Close family access">${close}</button>`}</header>
    <p>${code ? "Share likes and dislikes with the family. No account needed." : "This list is private. Request the link from Ronan :)"}</p>
    <label class="family-access-label">${code ? "What’s your name?" : "Your name"} <input name="name" required maxlength="50" autocomplete="name" autocapitalize="words" placeholder="Name"></label>
    ${code ? `<input type="hidden" name="code" value="${escapeHtml(code)}">` :
      `<label class="family-access-label">Phone number
        <input type="tel" name="phone" required maxlength="40" autocomplete="tel" placeholder="(201) 555-0123">
      </label>
      <p role="status"></p>`}
    <p role="alert"></p>
    <button type="submit" class="ui-button ui-primary">${code ? "Join with your name" : "Request access"}</button>
    ${code ? '<button type="submit" class="ui-button ui-quiet" data-join-guest formnovalidate>Continue as guest</button>' : ""}
  </form>`;
  const form = dialog.querySelector("form");
  const buttons = form.querySelectorAll('[type="submit"]');
  const error = form.querySelector('[role="alert"]');
  dialog.onclose = () => dialog.remove();
  dialog.onclick = event => {
    if (event.target === dialog || event.target.closest("[data-close]")) dialog.close();
  };
  if (code) form.onsubmit = async event => {
    event.preventDefault();
    const guest = event.submitter?.hasAttribute("data-join-guest") === true;
    buttons.forEach(button => { button.disabled = true; });
    error.textContent = "";
    try {
      const response = await fetch("/api/family-access", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ code, name: guest ? "" : form.elements.name.value.trim(), guest }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      location.reload();
    } catch (failure) {
      error.textContent = failure.message || "Couldn’t join the family.";
      buttons.forEach(button => { button.disabled = false; });
    }
  };
  document.getElementById("app").append(dialog);
  dialog.showModal();
}
