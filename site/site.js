/* Page behaviour that is not a figure: top bar, copy buttons, progress, quiz. */
(function () {
  "use strict";
  const all = (q) => [...document.querySelectorAll(q)];

  const bar = document.querySelector(".topbar");
  const scrolled = () => bar.classList.toggle("scrolled", scrollY > 8);
  addEventListener("scroll", scrolled, { passive: true });
  scrolled();

  // Figures are wider than the text. They need the page width without its scrollbar.
  const measure = () => document.documentElement.style.setProperty("--bar", innerWidth - document.documentElement.clientWidth + "px");
  addEventListener("resize", measure);
  measure();

  all(".copy").forEach((button) => {
    button.hidden = !navigator.clipboard;
    button.addEventListener("click", async () => {
      const code = button.closest(".excerpt").querySelector("[data-code]").textContent;
      try { await navigator.clipboard.writeText(code); button.textContent = "Copied"; }
      catch { button.textContent = "Failed"; }
      setTimeout(() => (button.textContent = "Copy"), 1500);
    });
  });

  // Finished chapters are remembered in this browser only.
  const KEY = "kvlab-done";
  let done;
  try { done = new Set(JSON.parse(localStorage.getItem(KEY) || "[]")); } catch { done = new Set(); }
  const show = () => {
    all("[data-done]").forEach((n) => (n.textContent = done.has(n.dataset.done) ? "done" : ""));
    all("[data-finish]").forEach((b) => {
      b.hidden = false;
      b.setAttribute("aria-pressed", done.has(b.dataset.finish));
      b.textContent = done.has(b.dataset.finish) ? "Done" : "Mark as done";
    });
  };
  all("[data-finish]").forEach((b) => b.addEventListener("click", () => {
    const id = b.dataset.finish;
    done.has(id) ? done.delete(id) : done.add(id);
    try { localStorage.setItem(KEY, JSON.stringify([...done])); } catch { /* private window */ }
    show();
  }));
  show();
})();
