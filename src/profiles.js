import { escapeHtml } from "./html.js";
import { openListingRequests } from "./listing-requests.js";
import "./profiles.css";

const KEY = "greece-house-scout:profile";
const icon = path => `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="${path}"/></svg>`;
const edit = icon("M4 20l4.4-1L20 7.4a2.5 2.5 0 0 0-3.5-3.5L5 15.5 4 20Zm10-13.5 3.5 3.5");
const add = icon("M12 5v14M5 12h14");
const addPerson = icon("M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM20 8v6m-3-3h6");
const mail = icon("M4 5h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Zm-2 2 10 7 10-7");
const signOut = icon("M10 17l5-5-5-5m5 5H3m6-8h9a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H9");
const close = icon("M6 6l12 12M6 18 18 6");
const check = icon("M4 12l5 5L20 6");
const camera = icon("M8 6l1.5-2h5L16 6h3a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h3Zm8 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z");
const arrow = icon("M3 12h17m-7-7 7 7-7 7");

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

async function photoThumbnail(file) {
  const image = new Image();
  const url = URL.createObjectURL(file);
  try {
    image.src = url;
    await image.decode();
    const side = Math.min(image.naturalWidth, image.naturalHeight);
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 256;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#f9f9f7";
    ctx.fillRect(0, 0, 256, 256);
    ctx.drawImage(image, (image.naturalWidth - side) / 2, (image.naturalHeight - side) / 2, side, side, 0, 0, 256, 256);
    return canvas.toDataURL("image/jpeg", .86);
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function openProfiles(profiles, current, onSelect, access, opener) {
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
    const rows = profiles.map((profile, index) => {
      const selected = profile.id === current?.id;
      const name = escapeHtml(profile.name);
      const identity = `${avatar(profile)}<span class="profile-name">${name}</span>`;
      return `<div class="profile-row">
        ${profile.canManage && canSwitch
          ? `<button type="button" class="profile-identity ui-button ui-quiet" data-choose="${index}" aria-pressed="${selected}">
              ${identity}${selected ? check : ""}
            </button>`
          : `<div class="profile-identity${profile.canManage ? "" : " profile-readonly"}">${identity}</div>`}
        ${profile.canManage
          ? `<button type="button" class="ui-button ui-icon ui-quiet" data-edit="${index}" aria-label="Edit ${name}">${edit}</button>`
          : ""}
      </div>`;
    }).join("");
    dialog.innerHTML = `<section class="profile-menu">${heading("Family profiles", "ui-quiet")}
      ${rows}
      <div class="profile-action-group">
        <button class="profile-menu-action ui-button ui-quiet" type="button" data-add-listing aria-haspopup="dialog">${add} Add listing</button>
      </div>
      <div class="profile-action-group">
        <button class="profile-menu-action ui-button ui-quiet" type="button" data-add-profile>${addPerson} Add profile</button>
        ${access.admin ? `<button class="profile-menu-action ui-button ui-quiet" type="button" data-invite>${mail} Invite family</button>` : ""}
      </div>
      ${access.familySession ? `<div class="profile-action-group">
        <button class="profile-menu-action ui-button ui-quiet" type="button" data-family-signout>${signOut} Sign out</button>
      </div>` : ""}
    </section>`;
    dialog.querySelectorAll("[data-choose]").forEach(b => b.onclick = () => choose(profiles[b.dataset.choose]));
    dialog.querySelectorAll("[data-edit]").forEach(b => b.onclick = () => editor(profiles[b.dataset.edit]));
    dialog.querySelector("[data-add-listing]").onclick = () => {
      dialog.close();
      openListingRequests(opener);
    };
    dialog.querySelector("[data-add-profile]").onclick = () => editor();
    dialog.querySelector("[data-invite]")?.addEventListener("click", inviteEditor);
    dialog.querySelector("[data-family-signout]")?.addEventListener("click", async event => {
      const button = event.currentTarget;
      button.disabled = true;
      try {
        const result = await fetch("/api/family-signout", {
          method: "POST", headers: { "content-type": "application/json" }, body: "{}",
        });
        if (!result.ok) throw new Error();
        location.reload();
      } catch {
        button.textContent = "Try signing out again";
        button.disabled = false;
      }
    });
  }

  function inviteEditor() {
    dialog.innerHTML = `<form>${heading("Invite family")}
      <p>Send a one-time link to a family member by text or messaging. No Grok account is needed.</p>
      <label class="family-access-label">Profile
        <select name="profile"><option value="">New family member</option>
          ${profiles.filter(p => p.canInvite).map(p => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.name)}</option>`).join("")}
        </select>
      </label>
      <p role="alert"></p>
      <button type="submit" class="ui-button ui-primary">Create invite</button>
      <button type="button" class="profile-access-action ui-button ui-quiet" data-back>Back</button>
      <div data-invite-result></div>
    </form>`;
    const form = dialog.querySelector("form");
    const submit = form.querySelector('[type="submit"]');
    form.querySelector("[data-back]").onclick = list;
    form.onsubmit = async event => {
      event.preventDefault();
      submit.disabled = true;
      form.querySelector('[role="alert"]').textContent = "";
      try {
        const response = await fetch("/api/family-invites", {
          method: "POST", headers: { "content-type": "application/json" },
          body: JSON.stringify({ profileId: form.elements.profile.value || null }),
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error);
        const inviteUrl = `${location.origin}/#join=${encodeURIComponent(result.code)}`;
        const output = form.querySelector("[data-invite-result]");
        output.innerHTML = `<p>Expires in 72 hours. Send this link to one person.</p>
          <input type="text" aria-label="Family invitation link" readonly value="${escapeHtml(inviteUrl)}">
          <button type="button" class="ui-button ui-quiet profile-access-action" data-copy>Copy invite link</button>`;
        output.querySelector("[data-copy]").onclick = async () => {
          await navigator.clipboard.writeText(inviteUrl);
          output.querySelector("[data-copy]").textContent = "Copied";
        };
      } catch (error) {
        form.querySelector('[role="alert"]').textContent = error.message || "Couldn’t create an invitation.";
      } finally {
        submit.disabled = false;
      }
    };
  }

  function editor(existing) {
    let photo;
    dialog.innerHTML = `<form>
      ${heading(existing ? "Edit profile" : "New profile")}
      <div class="profile-fields">
        <input type="file" accept="image/*" hidden>
        <button type="button" class="ui-button ui-glass" data-upload></button>
        <input type="text" id="profile-name" required maxlength="50" autocomplete="off" autocapitalize="words" enterkeyhint="done" aria-label="Name" placeholder="Name">
      </div>
      <button type="button" class="ui-button ui-quiet" data-remove hidden>Remove photo</button>
      <p role="alert"></p>
      <button type="submit" class="ui-button ui-primary">${existing ? "Save " + check : "Add profile " + arrow}</button>
    </form>`;
    const form = dialog.querySelector("form");
    const name = form.querySelector("#profile-name");
    const file = form.querySelector('[type="file"]');
    const upload = form.querySelector("[data-upload]");
    const remove = form.querySelector("[data-remove]");
    const submit = form.querySelector('[type="submit"]');
    const error = form.querySelector('[role="alert"]');
    name.value = existing?.name || "";
    function preview() {
      const src = photo === undefined ? existing?.photo : photo;
      const displayName = name.value.trim();
      upload.innerHTML = avatar({ name: displayName, photo: src, colorIndex: existing?.colorIndex }) +
        (displayName || src ? `<span class="camera-badge">${camera}</span>` : "");
      remove.hidden = !src;
      upload.title = src ? "Change photo" : "Add photo";
      upload.setAttribute("aria-label", upload.title);
      name.setCustomValidity(displayName ? "" : "Enter a name.");
      submit.disabled = upload.disabled;
    }
    preview();
    name.oninput = preview;
    name.focus();
    upload.onclick = () => file.click();
    remove.onclick = () => { photo = null; preview(); };
    file.onchange = async () => {
      if (!file.files.length) return;
      upload.disabled = remove.disabled = submit.disabled = true;
      upload.setAttribute("aria-busy", "true");
      error.textContent = "";
      try {
        photo = await photoThumbnail(file.files[0]);
      } catch {
        error.textContent = "Couldn’t open that photo. Try a JPEG or PNG.";
      } finally {
        file.value = "";
        upload.disabled = remove.disabled = false;
        upload.removeAttribute("aria-busy");
        preview();
      }
    };
    form.onsubmit = async event => {
      event.preventDefault();
      if (submit.disabled) return;
      const label = submit.innerHTML;
      submit.disabled = upload.disabled = remove.disabled = name.readOnly = true;
      submit.setAttribute("aria-busy", "true");
      submit.textContent = existing ? "Saving…" : "Adding profile…";
      try {
        const res = await fetch("/api/profiles", {
          method: "POST", headers: { "content-type": "application/json" },
          body: JSON.stringify({ id: existing?.id, name: name.value.trim(), photo }),
        });
        if (!res.ok) throw new Error((await res.json()).error);
        const { profile } = await res.json();
        if (existing) Object.assign(existing, profile);
        else profiles.push(profile);
        choose(existing && current && existing.id !== current.id ? current : profile);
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

export function openFamilyAccess(access, code = "") {
  if (document.querySelector("dialog.family-access")) return;
  const dialog = document.createElement("dialog");
  dialog.className = code ? "profiles family-access family-invitation" : "profiles family-access";
  dialog.setAttribute("aria-labelledby", "family-access-title");
  dialog.innerHTML = `<form>
    <header><h2 id="family-access-title">${code ? "You’re invited" : "Family access"}</h2>
      ${code ? "" : `<button type="button" class="ui-button ui-glass ui-icon" data-close aria-label="Close family access">${close}</button>`}</header>
    <p>${code ? "Share likes and dislikes with the family. No account needed." : "Use your invitation to share votes with the family."}</p>
    <label class="family-access-label">Your name <input name="name" maxlength="50" autocomplete="name" autocapitalize="words" placeholder="Name"></label>
    ${code ? `<input type="hidden" name="code" value="${escapeHtml(code)}">` :
      '<label class="family-access-label">Invite code <input name="code" required maxlength="32" autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false" enterkeyhint="go"></label>'}
    <p role="alert"></p>
    <button type="submit" class="ui-button ui-primary">Join family</button>
    <button type="submit" class="ui-button ui-quiet" data-guest>Continue as guest</button>
    ${code || access.signedIn ? "" : `<a class="family-owner-signin" href="${escapeHtml(access.ownerSignIn || "/__cursor/sign-in")}?return_to=${encodeURIComponent(location.pathname)}">App owner? Sign in</a>`}
  </form>`;
  const form = dialog.querySelector("form");
  const actions = [...form.querySelectorAll('[type="submit"]')];
  const error = form.querySelector('[role="alert"]');
  dialog.onclose = () => dialog.remove();
  dialog.onclick = event => {
    if (event.target === dialog || event.target.closest("[data-close]")) dialog.close();
  };
  form.onsubmit = async event => {
    event.preventDefault();
    const guest = event.submitter?.hasAttribute("data-guest") === true;
    actions.forEach(button => { button.disabled = true; });
    error.textContent = "";
    try {
      const response = await fetch("/api/family-access", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ code: form.elements.code.value.trim(), name: guest ? "" : form.elements.name.value.trim(), guest }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      location.reload();
    } catch (failure) {
      error.textContent = failure.message || "Couldn’t join the family.";
      actions.forEach(button => { button.disabled = false; });
    }
  };
  document.getElementById("app").append(dialog);
  dialog.showModal();
}
