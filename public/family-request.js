(function () {
  function formatPhone(value) {
    const text = value.trim();
    if (!/^\+?[\d().\s-]*$/.test(text) || (text.startsWith("+") && !text.startsWith("+1"))) return value;
    let digits = text.replace(/\D/g, "");
    const countryCode = text.startsWith("+1") || (digits.startsWith("1") && digits.length > 1);
    if (countryCode) digits = digits.slice(1);
    if (digits.length > 10) return value;
    const prefix = countryCode ? "+1 " : "";
    if (!digits) return prefix.trimEnd();
    if (digits.length <= 3) return prefix + digits;
    const national = `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}`;
    return prefix + national + (digits.length > 6 ? `-${digits.slice(6)}` : "");
  }

  document.addEventListener("input", event => {
    const input = event.target;
    if (!input.matches?.("[data-family-request] input[type=tel]") ||
        input.selectionStart !== input.value.length || event.inputType?.startsWith("delete")) return;
    const formatted = formatPhone(input.value);
    if (formatted !== input.value) input.value = formatted;
  });

  document.addEventListener("submit", async event => {
    const form = event.target;
    if (!form.matches("[data-family-request]")) return;
    event.preventDefault();
    const button = form.querySelector("button[type=submit]");
    if (button.disabled) return;
    const error = form.querySelector('[role="alert"]');
    const status = form.querySelector('[role="status"]');
    button.disabled = true;
    error.textContent = "";
    status.textContent = "Sending…";
    try {
      const response = await fetch("/api/family-access-request", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: form.elements.name.value.trim(), phone: form.elements.phone.value.trim(), path: location.pathname,
        }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      form.dispatchEvent(new Event("family-access-requested"));
      form.reset();
      for (const label of form.querySelectorAll("label")) label.hidden = true;
      button.hidden = true;
      status.textContent = result.preview ? "Test request accepted." : "Request sent. Look for an invitation link by text.";
    } catch (failure) {
      status.textContent = "";
      error.textContent = failure.message || "Couldn’t send your request. Please try again.";
      button.disabled = false;
    }
  });
})();
