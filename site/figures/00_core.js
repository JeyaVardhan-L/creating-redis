  /* Shared parts of all figures. build.py joins the files in this folder into one. */

  const figures = {};
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
  const esc = (text) => String(text).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

  /** el("div", { class: "x", onclick: f }, "text", child) */
  function el(tag, attrs, ...kids) {
    const node = document.createElement(tag);
    for (const [name, value] of Object.entries(attrs || {})) {
      if (name.startsWith("aria-")) { node.setAttribute(name, value); continue; }
      if (value === false || value == null) continue;
      if (name.startsWith("on")) node.addEventListener(name.slice(2), value);
      else if (name === "html") node.innerHTML = value;
      else node.setAttribute(name, value === true ? "" : value);
    }
    node.append(...kids.flat().filter((kid) => kid != null));
    return node;
  }

  const btn = (text, onclick, css = "", attrs = {}) => el("button", { type: "button", class: `btn ${css}`, onclick, ...attrs }, text);
  const chip = (text, onclick) => el("button", { type: "button", class: "chip", onclick }, text);
  const controls = (...kids) => el("div", { class: "controls" }, ...kids);
  const label = (text) => el("span", { class: "label" }, text);
  const cell = (text, css = "") => el("span", { class: `cell ${css}` }, text);
  const lane = (name, ...kids) => el("div", { class: "lane" }, label(name), ...kids);

  /** The sentence under a figure that says what just happened. */
  function readout(html = "") {
    const node = el("div", { class: "readout", "aria-live": "polite", html });
    node.say = (plain) => {
      const text = plain.replace(/<[^>]*>|"([^"<]*)"/g, (all, quoted) => (quoted === undefined ? all : `\u201c${quoted}\u201d`)).replace(/(\w)'(\w)/g, "$1\u2019$2");
      if (node.innerHTML !== text) node.innerHTML = text;
    };
    return node;
  }

  /** Buttons of which exactly one is pressed. */
  function choice(options, onpick, first = 0) {
    const buttons = options.map((text, i) => btn(text, () => pick(i)));
    const pick = (i, quiet) => {
      buttons.forEach((b, k) => b.setAttribute("aria-pressed", k === i));
      if (!quiet) onpick(i);
    };
    pick(first, true);
    return el("span", { class: "group", role: "group" }, buttons);
  }

  function toggle(text, onchange, on = false) {
    const node = btn(text, () => {
      on = !on;
      node.setAttribute("aria-pressed", on);
      onchange(on);
    }, "", { "aria-pressed": on });
    return node;
  }

  function slider(name, min, max, value, oninput, show = String) {
    const out = el("output", {}, show(value));
    const input = el("input", { type: "range", min, max, value, "aria-label": name, oninput: () => { sync(); oninput(+input.value); } });
    const sync = () => { out.textContent = show(+input.value); input.setAttribute("aria-valuetext", show(+input.value)); };
    const node = el("div", { class: "slide" }, label(name), input, out);
    node.set = (v) => { input.value = v; sync(); };
    node.limit = (low, high) => { input.min = low; input.max = high; sync(); };
    return node;
  }

  /** Back and Next, and Play where that helps. */
  function stepper(count, render, { play = false } = {}) {
    let at = 0, playing = 0;
    const back = btn("Back", () => { stop(); go(at - 1); });
    const next = btn("Next", () => { stop(); go(at === count - 1 ? 0 : at + 1); }, "main");
    const place = el("span", { class: "count" });
    const run = play && btn("Play", async () => {
      if (playing) return stop();
      const mine = playing = Date.now();
      run.textContent = "Pause";
      if (at === count - 1) go(0);
      while (playing === mine && at < count - 1) {
        go(at + 1);
        await sleep(3400);
      }
      if (playing === mine) stop();
    });
    const stop = () => { playing = 0; if (run) run.textContent = "Play"; };
    function go(i, quiet) {
      const forward = i === at + 1;
      at = i;
      back.disabled = at === 0;
      next.textContent = at === count - 1 ? "Start again" : "Next";
      place.textContent = `${at + 1} / ${count}`;
      if (!quiet) render(at, forward);
    }
    const node = controls(back, next, place, run || null);
    node.reset = (n = count) => { stop(); count = n; go(0); };
    go(0, true);
    return node;
  }

  /* ---------- boxes joined by wires ---------- */

  const NARROW = 620;

  /**
   * A grid of boxes. `wide` and `narrow` are { columns, areas, gap }; an area is the id of a box.
   * Lines are worked out from where the boxes really are, so they always end at an edge.
   */
  function stage(boxes, wide, narrow) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("class", "wires");
    svg.setAttribute("aria-hidden", "true");
    const node = el("div", { class: "stage" }, svg);
    const parts = {}, wires = [];
    let flights = 0;

    for (const [id, box] of Object.entries(boxes)) {
      const inner = [el("h4", {}, box.title), el("div", { class: "body" })];
      parts[id] = box.onclick
        ? el("button", { type: "button", class: "box click", onclick: box.onclick }, ...inner)
        : el("div", { class: "box" }, ...inner);
      parts[id].style.gridArea = id;
      node.append(parts[id]);
      set(id, box.body || "");
    }

    function set(id, body) {
      const target = parts[id].querySelector(".body");
      if (typeof body === "string") target.innerHTML = body; else target.replaceChildren(body);
    }

    const isSmall = () => node.clientWidth < (narrow.below || NARROW);
    const rect = (id) => {
      const a = parts[id].getBoundingClientRect(), b = node.getBoundingClientRect();
      return { l: a.left - b.left, r: a.right - b.left, t: a.top - b.top, b: a.bottom - b.top };
    };

    /** Corner points of the line from one box to another. `way` true: leave at the bottom. */
    function route(from, to, way) {
      const down = way === "narrow" ? isSmall() : way;
      const a = rect(from), b = rect(to);
      const row = [Math.max(a.t, b.t), Math.min(a.b, b.b)], col = [Math.max(a.l, b.l), Math.min(a.r, b.r)];
      const mid = (x, y) => Math.round((x + y) / 2) + 0.5;
      if (row[1] - row[0] > 14 && way !== "narrow") {
        const y = mid(...row);
        return a.r <= b.l ? [[a.r, y], [b.l, y]] : [[a.l, y], [b.r, y]];
      }
      if (col[1] - col[0] > 14) {
        const x = mid(...col);
        return a.b <= b.t ? [[x, a.b], [x, b.t]] : [[x, a.t], [x, b.b]];
      }
      if (down) {
        const [y1, y2] = a.b <= b.t ? [a.b, b.t] : [a.t, b.b], x1 = mid(a.l, a.r), x2 = mid(b.l, b.r), y = mid(y1, y2);
        return [[x1, y1], [x1, y], [x2, y], [x2, y2]];
      }
      const [x1, x2] = a.r <= b.l ? [a.r, b.l] : [a.l, b.r], y1 = mid(a.t, a.b), y2 = mid(b.t, b.b), x = mid(x1, x2);
      return [[x1, y1], [x, y1], [x, y2], [x2, y2]];
    }

    function draw() {
      const small = isSmall(), plan = small ? narrow : wide;
      node.style.gridTemplateColumns = plan.columns;
      node.style.gridTemplateAreas = plan.areas.map((row) => `"${row}"`).join(" ");
      node.style.gap = plan.gap || (small ? "26px 22px" : "30px 60px");
      let paths = "";
      for (const wire of wires) {
        if (wire.hidden || !node.clientWidth) continue;
        const points = route(wire.from, wire.to, wire.down), css = `${wire.css || ""} ${wire.dash ? "dash" : ""}`;
        paths += `<path class="${css}" d="M${points.map((p) => p.join(" ")).join("L")}"/>`;
        if (wire.head !== false) {
          const [x, y] = points.at(-1), [px, py] = points.at(-2), dx = Math.sign(x - px) * 6, dy = Math.sign(y - py) * 6;
          paths += `<path class="head ${wire.css || ""}" d="M${x - dx - dy * 0.7} ${y - dy - dx * 0.7}L${x} ${y}L${x - dx + dy * 0.7} ${y - dy + dx * 0.7}"/>`;
        }
      }
      svg.innerHTML = paths;
    }

    /** A small label that travels along the line between two boxes. */
    async function fly(from, to, text, { ms = 750, css = "", down, always = false } = {}) {
      const mine = flights;
      if (reduced.matches || !node.clientWidth) return always ? sleep(ms).then(() => mine === flights) : mine === flights;
      const points = route(from, to, down), pill = el("span", { class: `pill fly ${css}` }, text);
      node.append(pill);
      const lengths = points.slice(1).map((p, i) => Math.hypot(p[0] - points[i][0], p[1] - points[i][1]));
      const total = lengths.reduce((a, b) => a + b, 0) || 1, w = pill.offsetWidth, h = pill.offsetHeight, start = performance.now();
      return new Promise((done) => {
        (function frame(now) {
          const time = Math.min(Math.max((now - start) / ms, 0), 1);
          if (mine !== flights || !node.isConnected) { pill.remove(); return done(false); }
          let left = total * (time < 0.5 ? 2 * time * time : 1 - 2 * (1 - time) ** 2), i = 0;
          while (i < lengths.length - 1 && left > lengths[i]) left -= lengths[i++];
          const part = lengths[i] ? Math.min(left / lengths[i], 1) : 1;
          const x = points[i][0] + (points[i + 1][0] - points[i][0]) * part, y = points[i][1] + (points[i + 1][1] - points[i][1]) * part;
          const safe = Math.max(0, Math.min(node.clientWidth - w, x - w / 2));
          pill.style.transform = `translate(${safe}px, ${y - h / 2}px)`;
          if (time < 1) return requestAnimationFrame(frame);
          pill.remove();
          done(true);
        })(start);
      });
    }

    new ResizeObserver(() => requestAnimationFrame(draw)).observe(node);
    return {
      node, parts, wires, set, draw, fly,
      stop() { flights++; node.querySelectorAll(".fly").forEach((pill) => pill.remove()); },
      mark(ids, css = "on") { for (const id in parts) parts[id].classList.toggle(css, ids.includes(id)); },
    };
  }

  /**
   * A stage with a script. Each step may have:
   *   go    [[from, to, label], ...] what travels, one after the other
   *   set   { id: html }             what the boxes say afterwards (kept until changed)
   *   on, bad   [ids]                which boxes stand out
   *   say   html                     the sentence below
   */
  function play(body, { boxes, wires, wide, narrow, scripts, names, before, auto }) {
    const board = stage(boxes, wide, narrow), text = readout();
    board.wires.push(...wires.map(([from, to, more]) => ({ from, to, head: false, ...more })));
    let steps = scripts[0];

    async function render(at, forward) {
      board.stop();
      const step = steps[at];
      text.say(step.say);
      if (forward && step.go) {
        paint(at - 1);
        board.mark([]);
        board.mark([], "bad");
        for (const [from, to, what, more] of step.go) {
          board.mark([from, to]);
          if (!await board.fly(from, to, what, more)) return;
        }
      }
      paint(at);
    }

    function paint(at) {
      const now = {};
      for (const id in boxes) now[id] = boxes[id].body || "";
      steps.slice(0, at + 1).forEach((step) => Object.assign(now, step.set));
      for (const id in now) board.set(id, now[id]);
      board.mark(steps[at].on || []);
      board.mark(steps[at].bad || [], "bad");
      board.draw();
    }

    const walk = stepper(steps.length, render, { play: auto });
    if (names) body.append(controls(choice(names, (i) => { steps = scripts[i]; walk.reset(steps.length); })));
    if (before) body.append(before);
    body.append(board.node, text, walk);
    render(0);
  }

  function start() {
    document.querySelectorAll("[data-fig]").forEach((body) => {
      body.replaceChildren();
      try { figures[body.dataset.fig](body); }
      catch (error) {
        console.error(error);
        body.replaceChildren(el("p", {}, "This figure didn't load, sorry. The text around it covers the same thing."));
      }
    });
  }
