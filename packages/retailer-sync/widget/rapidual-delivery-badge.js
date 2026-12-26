/**
 * Same-Day Local Delivery by Rapidual — drop-in badge for a retailer site.
 * Zero dependencies. Text only: no retailer logos.
 *
 *   <script src="https://rapidual.com/widget/rapidual-delivery-badge.js"
 *           data-store-slug="open-house-gifts"
 *           data-store-name="Open House Gifts"></script>
 */
(function (root) {
  "use strict";

  var PILOT = {
    "92602": "Irvine", "92603": "Irvine", "92604": "Irvine", "92606": "Irvine",
    "92612": "Irvine", "92614": "Irvine", "92617": "Irvine", "92618": "Irvine", "92620": "Irvine",
    "92660": "Newport Beach", "92661": "Newport Beach", "92662": "Newport Beach", "92663": "Newport Beach",
    "92625": "Corona del Mar", "92657": "Newport Coast",
    "92626": "Costa Mesa", "92627": "Costa Mesa",
    "92646": "Huntington Beach", "92647": "Huntington Beach", "92648": "Huntington Beach", "92649": "Huntington Beach"
  };
  var LABEL = "Same-Day Local Delivery by Rapidual";
  var STORE = "https://rapidual.com/store";

  function normalizeZip(value) {
    if (typeof value !== "string" && typeof value !== "number") return null;
    var text = String(value).trim();
    var zip4 = /^(\d{5})-(\d{4})$/.exec(text);
    if (zip4) return zip4[1];
    return /^\d{5}$/.test(text) ? text : null;
  }

  function pacific(now) {
    var parts = {};
    var fmt = new Intl.DateTimeFormat("en-US", {
      timeZone: "America/Los_Angeles",
      year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23"
    });
    fmt.formatToParts(now).forEach(function (part) { parts[part.type] = part.value; });
    return { month: parts.month, day: parts.day, hour: Number(parts.hour) % 24 };
  }

  function closedDay(now) {
    var p = pacific(now);
    return (p.month === "12" && p.day === "25") || (p.month === "01" && p.day === "01");
  }

  function windowCopy(now) {
    now = now || new Date();
    var p = pacific(now);
    if (closedDay(now)) {
      var name = p.month === "12" ? "Christmas Day" : "New Year's Day";
      return "Closed " + name + ". Same-day local delivery runs 8 AM–8 PM, and resumes the next open day.";
    }
    if (p.hour >= 8 && p.hour < 20) {
      return "Same-day local delivery today, 8 AM–8 PM. Order now for delivery in that window.";
    }
    if (p.hour < 8) return "Same-day local delivery today, 8 AM–8 PM. Drivers start at 8 AM.";
    return "Same-day local delivery is done for today. Next window is 8 AM–8 PM, except December 25 and January 1.";
  }

  function storeUrl(slug) {
    var clean = String(slug || "").trim().toLowerCase();
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(clean) || clean.length > 80) return null;
    return STORE + "/" + clean;
  }

  function textName(name) {
    return String(name || "").replace(/<[^>]*>/g, "").trim();
  }

  function checkZip(zip, now) {
    var normalized = normalizeZip(zip);
    var city = normalized ? PILOT[normalized] || null : null;
    return {
      zip: normalized,
      inArea: Boolean(city),
      city: city,
      windowCopy: windowCopy(now || new Date()),
      closedToday: closedDay(now || new Date())
    };
  }

  function statusLine(check) {
    if (!check.zip) return "Enter a 5-digit ZIP to see if same-day local delivery is available.";
    if (!check.inArea) return "Rapidual does not deliver to " + check.zip + " yet. Same-day local delivery covers 21 Orange County pilot ZIPs.";
    return check.city + " (" + check.zip + ") is in the Rapidual delivery area. " + check.windowCopy;
  }

  function mount(script) {
    if (!root.document) return;
    var slug = script.getAttribute("data-store-slug");
    var name = textName(script.getAttribute("data-store-name"));
    var href = storeUrl(slug);
    var box = root.document.createElement("div");
    box.setAttribute("data-rapidual-badge", "1");
    box.style.cssText = "font:14px/1.4 system-ui,sans-serif;border:1px solid #d0d5dd;border-radius:8px;padding:12px 14px;max-width:28rem;color:#101828;background:#fff";
    var title = root.document.createElement("strong");
    title.textContent = LABEL;
    box.appendChild(title);
    if (name) {
      var store = root.document.createElement("div");
      store.textContent = name;
      store.style.marginTop = "4px";
      box.appendChild(store);
    }
    var copy = root.document.createElement("p");
    copy.style.margin = "8px 0";
    copy.textContent = windowCopy(new Date());
    box.appendChild(copy);
    var form = root.document.createElement("form");
    var input = root.document.createElement("input");
    input.type = "text";
    input.inputMode = "numeric";
    input.placeholder = "ZIP code";
    input.setAttribute("aria-label", "ZIP code");
    input.maxLength = 10;
    input.style.cssText = "padding:6px 8px;margin-right:6px;width:7rem";
    var button = root.document.createElement("button");
    button.type = "submit";
    button.textContent = "Check ZIP";
    var result = root.document.createElement("p");
    result.style.margin = "8px 0 0";
    form.appendChild(input);
    form.appendChild(button);
    form.addEventListener("submit", function (event) {
      event.preventDefault();
      result.textContent = statusLine(checkZip(input.value, new Date()));
    });
    box.appendChild(form);
    box.appendChild(result);
    if (href) {
      var link = root.document.createElement("a");
      link.href = href;
      link.textContent = "Shop with same-day local delivery";
      link.rel = "noopener noreferrer";
      box.appendChild(link);
    }
    var parent = script.parentNode;
    if (parent) parent.insertBefore(box, script.nextSibling);
  }

  var api = {
    PILOT_ZIPS: Object.keys(PILOT).sort(),
    LABEL: LABEL,
    normalizeZip: normalizeZip,
    checkZip: checkZip,
    windowCopy: windowCopy,
    storeUrl: storeUrl,
    statusLine: statusLine,
    closedDay: closedDay,
    mount: mount
  };

  root.RapidualDeliveryBadge = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;

  if (root.document) {
    var current = root.document.currentScript;
    if (current) mount(current);
    else {
      var scripts = root.document.querySelectorAll("script[data-store-slug]");
      if (scripts.length) mount(scripts[scripts.length - 1]);
    }
  }
})(typeof window !== "undefined" ? window : typeof globalThis !== "undefined" ? globalThis : this);
