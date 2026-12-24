/*
 * NMR Match start guard, served as /start-guard.js (docs/DEPLOY.md). It runs before the page's entry module.
 * If the entry module, one of its imports or a stylesheet of this site fails to load before the game has
 * started, it reloads the page once per tab, then asks the player to reload. main.ts dispatches the started
 * event (startGuardSignal.ts); the flag is cleared only by a start in a load without a failure.
 */
(function () {
  var FLAG = "spectrumMatch.startReload.v1";
  var STARTED_EVENT = "spectrumMatch.started";
  var started = false;
  var failed = false;

  function startFile(el) {
    if (!el || !el.tagName) return false;
    var tag = el.tagName.toUpperCase();
    var url = "";
    if (tag === "SCRIPT" && el.getAttribute("type") === "module") url = el.src;
    else if (tag === "LINK" && /(^|\s)stylesheet(\s|$)/i.test(el.getAttribute("rel") || "")) url = el.href;
    if (!url) return false;
    try {
      return new URL(url, location.href).origin === location.origin;
    } catch (error) {
      return false;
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

  function hideSkipButton() {
    var skip = document.getElementById("btn-skip-splash");
    if (skip) skip.style.display = "none";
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
      button.addEventListener("click", function () { location.reload(); });
      box.appendChild(button);
    }
    document.body.appendChild(box);
    text.textContent = retrying
      ? "Part of the game didn't load. Trying again…"
      : "Part of the game didn't load. Check your connection, then reload the page.";
  }

  document.addEventListener("error", function (event) {
    var el = event.target;
    if (started || !startFile(el)) return;
    if (el.tagName.toUpperCase() === "SCRIPT") whenBody(hideSkipButton);
    if (failed) return;
    failed = true;
    var retrying = navigator.onLine !== false && claimReload();
    whenBody(function () { showNotice(retrying); });
    if (retrying) setTimeout(function () { location.reload(); }, 3000);
  }, true);

  window.addEventListener(STARTED_EVENT, function () {
    started = true;
    if (failed) return;
    try {
      sessionStorage.removeItem(FLAG);
    } catch (error) {
      // Storage blocked: nothing was stored either.
    }
  });
})();
