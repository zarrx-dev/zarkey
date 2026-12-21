(() => {
  const ALLOWED = [
    "utm_source",
    "utm_medium",
    "utm_campaign",
    "utm_term",
    "utm_content",
    "utm_id",
    "gclid",
    "gbraid",
    "wbraid",
    "dclid",
    "fbclid",
    "msclkid",
    "ttclid",
    "twclid",
    "li_fat_id",
    "epik",
    "srsltid",
    "ref",
  ];

  function clean(value) {
    if (typeof value !== "string" || value === "") return value;
    let url = value;
    const hashAt = url.indexOf("#");
    if (hashAt !== -1) url = url.slice(0, hashAt);
    const qAt = url.indexOf("?");
    if (qAt === -1) return url;
    const base = url.slice(0, qAt);
    const kept = [];
    for (const pair of url.slice(qAt + 1).split("&")) {
      if (!pair) continue;
      let name = pair.split("=")[0];
      try {
        name = decodeURIComponent(name);
      } catch {
        /* keep raw name */
      }
      if (ALLOWED.includes(name)) kept.push(pair);
    }
    return kept.length ? `${base}?${kept.join("&")}` : base;
  }

  window.zkScrub = (_type, payload) => {
    try {
      if (!payload || typeof payload !== "object") return payload;
      if (typeof payload.url === "string") payload.url = clean(payload.url);
      if (typeof payload.referrer === "string")
        payload.referrer = clean(payload.referrer);
      return payload;
    } catch {
      return payload;
    }
  };

  document.addEventListener("click", (event) => {
    try {
      const target = event.target;
      const link = target?.closest ? target.closest("a") : null;
      if (!link) return;
      const href = link.getAttribute("href") || "";
      let store = "";
      if (href.includes("play.google.com")) store = "play";
      else if (href.includes("chromewebstore.google.com")) store = "chrome";
      if (!store) return;
      const place = link.getAttribute("data-place") || "other";
      if (window.umami && typeof window.umami.track === "function") {
        window.umami.track("store_click", { store, place });
      }
    } catch {
      /* analytics must never break a page */
    }
  });
})();
