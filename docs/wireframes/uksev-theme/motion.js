document.documentElement.classList.add("js");
// UKSEV theme wireframes: working interaction states for review in a browser. Screenshots do not depend on it.
// 1. Underline tabs (.utabs): the 3px indicator slides to the active item (transform + width, --dur-panel).
// 2. Bottom sheet: slides up with a synchronised scrim fade; the grab handle supports swipe down to dismiss.
// 3. Desktop dialog: opacity + scale(0.97) to 1.
// 4. Notice: curtain reveal (grid-template-rows 0fr to 1fr plus clip-path), no height animation.
// 5. Demo loading button: width-locked spinner for 1.2 s.
(function () {
  var reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  function placeIndicator(tabs, animate) {
    var ind = tabs.querySelector(".ind");
    var on = tabs.querySelector(".on");
    if (!ind || !on) return;
    if (!animate) ind.style.transition = "none";
    var padL = parseFloat(getComputedStyle(on).paddingLeft) || 0;
    var padR = parseFloat(getComputedStyle(on).paddingRight) || 0;
    tabs.style.setProperty("--ix", on.offsetLeft + padL + "px");
    tabs.style.setProperty("--is", ((on.offsetWidth - padL - padR) / 100).toFixed(4));
    if (!animate) { void ind.offsetWidth; ind.style.transition = ""; }
  }
  document.querySelectorAll(".utabs").forEach(function (tabs) {
    placeIndicator(tabs, false);
    tabs.addEventListener("click", function (e) {
      var item = e.target.closest("a,button");
      if (!item || !tabs.contains(item)) return;
      e.preventDefault();
      tabs.querySelectorAll(".on").forEach(function (x) { x.classList.remove("on"); x.removeAttribute("aria-current"); });
      item.classList.add("on");
      placeIndicator(tabs, true);
    });
    window.addEventListener("resize", function () { placeIndicator(tabs, false); });
  });

  // Sheets and dialogs (motion demo only)
  function openLayer(id) {
    var layer = document.getElementById(id);
    if (!layer) return;
    layer.hidden = false;
    requestAnimationFrame(function () { requestAnimationFrame(function () { layer.classList.add("open"); }); });
    var panel = layer.querySelector(".sheet, .dlg");
    if (panel) { panel.style.transform = ""; panel.style.transition = ""; }
  }
  function closeLayer(layer) {
    layer.classList.remove("open");
    var ms = reduce ? 0 : 260;
    setTimeout(function () { layer.hidden = true; }, ms);
  }
  document.querySelectorAll("[data-open]").forEach(function (b) {
    b.addEventListener("click", function () { openLayer(b.getAttribute("data-open")); });
  });
  document.querySelectorAll(".layer").forEach(function (layer) {
    layer.querySelectorAll("[data-close]").forEach(function (b) { b.addEventListener("click", function () { closeLayer(layer); }); });
    var scrim = layer.querySelector(".scrim");
    if (scrim) scrim.addEventListener("click", function () { closeLayer(layer); });
    var sheet = layer.querySelector(".sheet");
    var grab = layer.querySelector(".grab");
    if (!sheet || !grab) return;
    var startY = 0, dy = 0, dragging = false;
    grab.addEventListener("pointerdown", function (e) {
      dragging = true; startY = e.clientY; dy = 0;
      grab.setPointerCapture(e.pointerId);
      sheet.style.transition = "none";
    });
    grab.addEventListener("pointermove", function (e) {
      if (!dragging) return;
      dy = Math.max(0, e.clientY - startY);
      sheet.style.transform = "translateY(" + dy + "px)";
      var s = layer.querySelector(".scrim");
      if (s) s.style.opacity = String(Math.max(0, 1 - dy / sheet.offsetHeight));
    });
    function end() {
      if (!dragging) return;
      dragging = false;
      sheet.style.transition = "";
      var s = layer.querySelector(".scrim");
      if (s) s.style.opacity = "";
      if (dy > 96) { sheet.style.transform = "translateY(100%)"; closeLayer(layer); }
      else sheet.style.transform = "";
    }
    grab.addEventListener("pointerup", end);
    grab.addEventListener("pointercancel", end);
  });
  document.addEventListener("keydown", function (e) {
    if (e.key !== "Escape") return;
    document.querySelectorAll(".layer.open").forEach(closeLayer);
  });

  // Notice curtain
  document.querySelectorAll("[data-notice]").forEach(function (b) {
    b.addEventListener("click", function () {
      var n = document.getElementById(b.getAttribute("data-notice"));
      if (n) n.classList.toggle("shown");
    });
  });

  // Width-locked loading demo
  document.querySelectorAll("[data-demo-loading]").forEach(function (b) {
    b.addEventListener("click", function () {
      b.classList.add("loading");
      setTimeout(function () { b.classList.remove("loading"); }, 1200);
    });
  });
})();
