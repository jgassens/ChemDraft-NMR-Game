/*
 * NMR Match start guard, served as /start-guard.js (docs/DEPLOY.md). It runs before the page's entry module.
 * If the entry module, one of its imports or a stylesheet of this site fails to load before the page has
 * started, it reloads the page once per tab, then asks the player to reload; every reload first asks for the
 * start files again. The entry module (game or Problem Setter) dispatches the started
 * event (startGuardSignal.ts); the flag is cleared only by a start in a load without a failure.
 * Its tag's data-page="builder" marks the Problem Setter: its wording, loading line and flag; else the game's.
 */
(function () {
  var script = document.currentScript;
  var builder = !!script && script.getAttribute("data-page") === "builder";
  var FLAG = builder ? "spectrumMatch.builderStartReload.v1" : "spectrumMatch.startReload.v1";
  var WHAT = builder ? "the Problem Setter" : "the game";
  var STARTED_EVENT = "spectrumMatch.started";
  var started = false;
  var failed = false;
  var reloading = false; // "auto" while an automatic reload asks, true once the Reload button has
  var pending = false; // an automatic reload is scheduled or asking, and not called off

  function sameOrigin(url) {
    try {
      return new URL(url, location.href).origin === location.origin;
    } catch (error) {
      return false;
    }
  }

  function startFile(el) {
    if (!el || !el.tagName) return false;
    var tag = el.tagName.toUpperCase();
    var url = "";
    if (tag === "SCRIPT" && el.getAttribute("type") === "module") url = el.src;
    else if (tag === "LINK" && /(^|\s)stylesheet(\s|$)/i.test(el.getAttribute("rel") || "")) url = el.href;
    return !!url && sameOrigin(url);
  }

  // WebKit answers a reload from its memory of the failed answer, so every start file is asked for again first,
  // bodies read to the end. Reload once all have settled, at the latest after 8 s, at once without fetch.
  function reloadFresh(manual) {
    if (reloading === true || (!manual && (reloading || !pending))) return;
    reloading = manual || "auto";
    var done = false;
    function go() {
      if (done || (!manual && !pending)) return;
      done = true;
      location.reload();
    }
    try {
      var els = document.querySelectorAll("script[type=module][src],link[rel~=modulepreload],link[rel~=stylesheet]");
      var asks = [];
      for (var i = 0; i < els.length; i++) {
        var url = els[i].getAttribute(els[i].tagName.toUpperCase() === "SCRIPT" ? "src" : "href");
        if (!url || !sameOrigin(url)) continue;
        asks.push(fetch(new URL(url, location.href).href, { cache: "no-cache" })
          .then(function (response) { return response.arrayBuffer(); })
          .then(null, function () {}));
      }
      setTimeout(go, 8000);
      Promise.all(asks).then(go, go);
    } catch (error) {
      go();
    }
  }

  // True only when this tab has not reloaded for a failure yet and the flag could be written and read back.
  function claimReload() {
    try {
      if (sessionStorage.getItem(FLAG) !== null) return false;
      sessionStorage.setItem(FLAG, "1");
      return sessionStorage.getItem(FLAG) === "1";
    } catch (error) {
      return false;
    }
  }

  function whenBody(run) {
    if (document.body) run();
    else document.addEventListener("DOMContentLoaded", run);
  }

  // What would invite a start that cannot come: the game's Start Now, the Problem Setter's loading line.
  function hideStartControl() {
    var control = document.querySelector(builder ? ".builder-loading" : "#btn-skip-splash");
    if (control) control.style.display = "none";
  }

  function showNotice(retrying) {
    var box = document.createElement("div");
    box.id = "start-guard-notice";
    box.style.cssText = "position:fixed;left:12px;right:12px;bottom:12px;z-index:2147483647;box-sizing:border-box;" +
      "max-width:420px;max-height:calc(100% - 24px);overflow:auto;margin:0 auto;padding:16px;border-radius:12px;" +
      "border:1px solid rgba(255,255,255,0.2);background:#0f172a;color:#f8fafc;text-align:center;" +
      "font-family:system-ui,-apple-system,'Segoe UI',sans-serif;font-size:15px;line-height:1.4;";
    var text = document.createElement("p");
    text.setAttribute("role", "alert");
    text.style.cssText = "margin:0;";
    box.appendChild(text);
    if (!retrying) {
      var button = document.createElement("button");
      button.type = "button";
      button.textContent = "Reload";
      button.style.cssText = "min-height:44px;min-width:120px;margin-top:12px;padding:10px 20px;border:0;" +
        "border-radius:10px;background:#2563eb;color:#fff;font:inherit;font-weight:600;cursor:pointer;";
      button.addEventListener("focus", function () { button.style.outline = "3px solid #93c5fd"; button.style.outlineOffset = "2px"; });
      button.addEventListener("blur", function () { button.style.outline = ""; });
      button.addEventListener("click", function () {
        if (button.disabled) return;
        button.disabled = true;
        button.textContent = "Reloading…";
        reloadFresh(true);
      });
      box.appendChild(button);
    }
    var old = document.getElementById("start-guard-notice");
    if (old) old.parentNode.replaceChild(box, old); else document.body.appendChild(box);
    text.textContent = retrying
      ? "Part of " + WHAT + " didn't load. Trying again…"
      : "Part of " + WHAT + " didn't load. Check your connection, then reload the page.";
  }

  document.addEventListener("error", function (event) {
    var el = event.target;
    if (started || !startFile(el)) return;
    if (el.tagName.toUpperCase() === "SCRIPT") whenBody(hideStartControl);
    if (failed) return;
    failed = true;
    var retrying = pending = navigator.onLine !== false && claimReload();
    whenBody(function () { showNotice(retrying); });
    if (retrying) setTimeout(reloadFresh, 3000);
  }, true);

  window.addEventListener(STARTED_EVENT, function () {
    started = true;
    // What the tutor does from now on is not saved yet: a reload would lose it, so the Reload button takes over.
    if (builder && pending) ["pointerdown", "keydown", "paste", "drop", "input", "click"].forEach(function (type) {
      document.addEventListener(type, function () { if (pending) { pending = false; showNotice(false); } }, true);
    });
    if (failed) return;
    try {
      sessionStorage.removeItem(FLAG);
    } catch (error) {
      // Storage blocked: nothing was stored either.
    }
  });
})();
