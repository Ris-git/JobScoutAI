(() => {
  function visible(element) {
    const style = getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    return style.display !== "none" && style.visibility !== "hidden" && rect.width > 0 && rect.height > 0;
  }

  function readJob() {
    let structured = null;
    for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
      try {
        const value = JSON.parse(script.textContent || "null");
        const nodes = Array.isArray(value) ? value : [value];
        structured = nodes.map((node) => node?.["@graph"] || node).flat().find((node) => String(node?.["@type"] || "").toLowerCase().includes("jobposting")) || structured;
      } catch {}
    }
    const title = structured?.title || document.querySelector("h1")?.innerText?.trim() || document.querySelector('meta[property="og:title"]')?.content || document.title.replace(/\s*[|–-].*$/, "").trim();
    const company = structured?.hiringOrganization?.name || document.querySelector("[data-company-name], [class*=\"company-name\"]")?.textContent?.trim() || "";
    const jobLocation = structured?.jobLocation?.address?.addressLocality || structured?.jobLocation?.address?.addressCountry || "";
    const descriptionNode = document.querySelector('[data-testid*="job-description"], [class*="job-description"], [id*="job-description"], main article, article');
    const description = (structured?.description || descriptionNode?.innerText || document.querySelector("main")?.innerText || "").replace(/<\/?(?:p|div|br|li|ul|strong|em)[^>]*>/gi, " ").replace(/<[^>]+>/g, " ").replaceAll(/\s+/g, " ").trim().slice(0, 12_000);
    return { title: String(title || "").slice(0, 300), company: String(company || "").slice(0, 200), location: String(jobLocation || "").slice(0, 200), description, url: globalThis.location.href };
  }

  function fieldLabel(field) {
    const labels = field.labels ? [...field.labels].map((label) => label.innerText).join(" ") : "";
    const ariaLabels = (field.getAttribute("aria-labelledby") || "").split(/\s+/).map((id) => document.getElementById(id)?.innerText || "").join(" ");
    const parent = field.closest("label")?.innerText || "";
    return [labels, ariaLabels, parent, field.getAttribute("aria-label"), field.getAttribute("placeholder"), field.name, field.id, field.autocomplete].filter(Boolean).join(" ").toLowerCase();
  }

  function setValue(field, value) {
    const proto = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
    if (setter) {setter.call(field, value);} else {field.value = value;}
    field.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: value }));
    field.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function fillProfile(profile) {
    const facts = profile.autofill || {};
    const fullName = facts.fullName || profile.name || "";
    const pieces = fullName.trim().split(/\s+/);
    const firstName = pieces.shift() || "";
    const lastName = pieces.join(" ");
    const values = [
      { match: /\b(first|given)\s*name\b/, value: firstName, label: "first name" },
      { match: /\b(last|family|sur)\s*name\b/, value: lastName, label: "last name" },
      { match: /\b(full|your|candidate|applicant)\s*name\b|^name$|autocomplete\s+name/, value: fullName, label: "full name" },
      { match: /e-?mail/, value: facts.email || "", label: "email" },
      { match: /\b(phone|mobile|telephone|tel)\b/, value: facts.phone || "", label: "phone" },
      { match: /\b(city|town)\b|address-level2/, value: facts.city || "", label: "city / location" },
      { match: /linkedin/, value: facts.linkedin || "", label: "LinkedIn" },
      { match: /github/, value: facts.github || "", label: "GitHub" },
      { match: /portfolio|personal\s+(website|site)|website\s+url/, value: facts.portfolio || "", label: "portfolio" },
    ];
    const filled = [];
    let skippedSensitive = 0;
    for (const field of document.querySelectorAll("input:not([type]),input[type=text],input[type=email],input[type=tel],input[type=url],textarea")) {
      if (!visible(field) || field.disabled || field.readOnly || field.value.trim()) {continue;}
      const label = fieldLabel(field);
      if (/password|birth|gender|ethnic|race|disabil|veteran|salary|compensation|sponsor|visa|authori[sz]|eligible|notice|start date|cover letter|why (this|our|the) company|terms|consent|agree|resume|cv upload|file|company|employer|organization|school|university|institution|manager|supervisor/i.test(label)) {skippedSensitive += 1; continue;}
      const found = values.find((item) => item.value && item.match.test(label));
      if (!found) {continue;}
      setValue(field, found.value);
      filled.push(found.label);
    }
    return { filled, skippedSensitive };
  }

  globalThis.jobScoutPage = { readJob, fillProfile };
})();
