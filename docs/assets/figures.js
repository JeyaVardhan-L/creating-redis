(function () {
  "use strict";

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

  /* ---------- chapter 1 ---------- */

  figures.cut = (body) => {
    const END = "\u21b5", text = `SET city Oslo${END}GET city${END}`;
    let cut = 7, parts = 0;
    const way = el("div", { class: "cells" }), buffer = el("div", { class: "cells slot" }), ready = el("div", { class: "slot" });
    const say = readout();
    const deliver = btn("Deliver", () => { parts = (parts + 1) % 3; draw(); }, "main");
    const none = () => el("span", { class: "empty" }, "nothing");
    function draw() {
      const arrived = [0, cut, text.length][parts];
      way.replaceChildren(...[...text].flatMap((c, i) => [
        i === cut ? el("span", { class: "cutmark" }) : null, cell(c === " " ? "\u00a0" : c, i < arrived ? "dim" : "")]).filter(Boolean));
      const got = text.slice(0, arrived), whole = got.lastIndexOf(END) + 1, rest = got.slice(whole);
      const commands = got.slice(0, whole).split(END).filter(Boolean);
      buffer.replaceChildren(...(rest ? [...rest].map((c) => cell(c === " " ? "\u00a0" : c, "wash pop")) : [none()]));
      ready.replaceChildren(...(commands.length ? commands.map((c) => el("span", { class: "pill pop" }, c)) : [none()]));
      deliver.textContent = ["Deliver part 1", "Deliver part 2", "Start again"][parts];
      say.say(parts === 0 ? "The client has sent two commands. They'll reach you in two parts, cut at the red line."
        : parts === 2 ? "Now you have the rest. Put it behind the bytes you kept and you get whole commands, with nothing missing."
        : !commands.length ? `You got <b>${esc(rest)}</b>. That's not a whole command yet, so keep it in the buffer and wait for more.`
        : rest ? `There's a whole command, so you can run it. Behind it is <b>${esc(rest)}</b>, which is the start of the next one. Hang on to that.`
        : "You got lucky, the cut fell exactly between two commands. Don't count on that happening.");
    }
    body.append(slider("Cut after", 1, text.length - 1, cut, (v) => { cut = v; parts = 0; draw(); }, (v) => `${v} bytes`),
      lane("On the way", way), lane("Your buffer", buffer), lane("Ready to run", ready), say, controls(deliver));
    draw();
  };

  figures.bytes = (body) => {
    const field = el("input", { class: "field", "aria-label": "A command", spellcheck: "false", autocomplete: "off", autocapitalize: "off", maxlength: "80", oninput: () => draw() });
    const cards = el("div", { class: "toks" }), say = readout();
    const size = (text) => new TextEncoder().encode(text).length;
    const words = (line) => [...line.matchAll(/"([^"]*)"?|(\S+)/g)].map((m) => m[1] ?? m[2]);
    const card = (value, why, on) => el("div", { class: `tok ${on ? "on" : ""}` }, el("span", { class: "v" }, value + "\\r\\n"), el("span", { class: "k" }, why));
    function draw() {
      const list = words(field.value);
      cards.replaceChildren(...(list.length ? [card(`*${list.length}`, list.length === 1 ? "1 word follows" : `${list.length} words follow`),
        ...list.flatMap((w) => [card(`$${size(w)}`, `next: ${size(w)} byte${size(w) === 1 ? "" : "s"}`), card(w, "the word itself", true)])] : []));
      const total = list.reduce((sum, w) => sum + size(w) + String(size(w)).length + 5, String(list.length).length + 3);
      const accent = list.find((w) => size(w) !== [...w].length);
      say.say(!list.length ? "Type something, or pick one of the examples."
        : accent ? `Look at <b>${esc(accent)}</b>. It has ${[...accent].length} characters but takes ${size(accent)} bytes, and the number always counts bytes.`
        : list.some((w) => /\s/.test(w)) ? "The space doesn't cause any trouble. The reader knows how many bytes to take, so it never has to look for the end."
        : `That's ${total} bytes in all. The blue cards are the words you typed, and each <b>\\r\\n</b> marks the end of a piece.`);
    }
    const use = (text) => { field.value = text; draw(); };
    body.append(field, controls(label("Try"), ...["SET city Oslo", "PING", 'SET note "two words"', "SET name Zo\u00eb"].map((t) => chip(t, () => use(t)))), cards, say);
    use("SET city Oslo");
  };

  figures.loop = (body) => {
    let slow = false, run = 0;
    const jobs = () => [["a", "PING"], ["b", slow ? "KEYS *" : "GET x"], ["c", "INCR n"], ["a", "GET x"]];
    const board = stage({ a: { title: "Client A" }, b: { title: "Client B" }, c: { title: "Client C" }, s: { title: "One thread" } },
      { columns: "1fr 1.4fr", areas: ["a s", "b s", "c s"], gap: "18px 150px" },
      { columns: "repeat(3, minmax(0, 1fr))", areas: ["a b c", "s s s"], gap: "44px 10px" });
    for (const id of "abc") board.wires.push({ from: id, to: "s", head: false, down: "narrow" });
    const time = el("div", { class: "slot" }), say = readout();
    const go = btn("Run", start, "main");
    function reset() {
      run++;
      board.stop();
      board.mark([]);
      board.mark([], "bad");
      const waiting = jobs().reduce((all, [id, what]) => ({ ...all, [id]: [...(all[id] || []), what] }), {});
      for (const id of "abc") board.set(id, `<small>sends ${waiting[id].join(", ")}</small>`);
      board.set("s", "<small>waiting for work</small>");
      time.replaceChildren(el("span", { class: "empty" }, "nothing yet"));
      go.textContent = "Run";
      say.say(slow ? "Client B now wants something slow. KEYS * has to look at every single key." : "Three clients have sent commands at almost the same moment. Press Run.");
    }
    async function start() {
      reset();
      const mine = run;
      let clock = 0;
      time.replaceChildren();
      for (const [id, what] of jobs()) {
        const cost = what === "KEYS *" ? 400 : 1;
        board.mark([id, "s"]);
        if (!await board.fly(id, "s", what, { down: "narrow", ms: 550 }) || mine !== run) return;
        board.set("s", `<span class="pill">${what}</span><small>${cost > 1 ? "busy, nobody else gets a turn" : "done in no time"}</small>`);
        if (cost > 1) board.mark(["a", "c"], "bad");
        time.append(el("span", { class: `pill ${cost > 1 ? "bad" : "soft"} pop`, style: cost > 1 ? "padding-inline: 44px" : "" }, `${id.toUpperCase()} ${cost} ms`));
        await sleep(cost > 1 ? 2200 : 450);
        if (mine !== run) return;
        clock += cost;
        board.mark([], "bad");
        board.set(id, `<small>answered after ${clock} ms</small>`);
      }
      board.mark([]);
      board.set("s", "<small>waiting for work</small>");
      go.textContent = "Run again";
      say.say(slow ? "There was only one slow command, but <b>everyone behind it had to wait</b>. With a single thread, you can't afford commands that take long."
        : "The commands took turns, and they're so short that nobody noticed. Since only one runs at a time, you don't need any locks either.");
    }
    body.append(controls(toggle("Client B sends a slow command", (on) => { slow = on; reset(); })), board.node, el("div", { style: "height:18px" }),
      lane("The thread's day", time), say, controls(go));
    reset();
  };

  /* ---------- chapter 2 ---------- */

  figures.expiry = (body) => {
    let t = 4, gets = [], onAccess = true, sweeper = true, clock = 0;
    const seen = el("div", { class: "box" }), memory = el("div", { class: "box" }), say = readout();
    const time = slider("Clock", 0, 20, t, (v) => { stop(); t = v; draw(); }, (v) => `${v} s`);
    const run = btn("Run the clock", () => (clock ? stop() : begin()));
    function stop() { clearInterval(clock); clock = 0; run.textContent = "Run the clock"; }
    function begin() {
      if (t >= 20) { t = 0; gets = []; }
      run.textContent = "Stop";
      clock = setInterval(() => { t++; time.set(t); draw(); if (t >= 20) stop(); }, 500);
    }
    function draw() {
      gets = gets.filter((g) => g <= t);
      const caught = onAccess ? gets.find((g) => g >= 10) : undefined, swept = sweeper ? 13 : Infinity;
      const gone = Math.min(caught ?? Infinity, swept), last = gets.at(-1), dead = t >= 10, there = t < gone;
      const stale = last >= 10 && !onAccess && last < swept;
      const answer = last === undefined ? "" : last < 10 || stale ? "&lt;page&gt;" : "(nothing)";
      seen.className = `box ${stale ? "bad" : ""}`;
      seen.innerHTML = `<h4>What the client sees</h4><div class="big">${answer || "&ndash;"}</div><small>${last === undefined ? "no GET yet" : `GET front at second ${last}`}</small>`;
      memory.className = `box ${there ? (dead ? "bad" : "on") : "mute"}`;
      memory.innerHTML = `<h4>What is in memory</h4><div class="big">${there ? "front = &lt;page&gt;" : "empty"}</div><small>${there ? `deadline: second 10${dead ? ", already over" : ""}` : `removed at second ${gone}`}</small>`;
      say.say(stale ? '<span class="bad">Wrong answer.</span> The key died at second 10, but nobody checked, so the client got an old page.'
        : !there && gone === caught ? "GET noticed that the deadline had passed, removed the key and answered \"nothing\". A client never gets to see a dead key."
        : !there ? "Nobody even had to ask. The background cleaner came by and freed the memory."
        : dead && !sweeper ? "The key is dead, but its page is still taking up memory. With no background cleaner, it stays there until somebody asks for it."
        : dead ? "The deadline has passed and the page is still in memory. That's fine for a moment. Try GET now."
        : `The key has ${10 - t} second${10 - t === 1 ? "" : "s"} left, so GET returns the page.`);
    }
    body.append(controls(toggle("Check on access", (on) => { onAccess = on; gets = []; draw(); }, true), toggle("Background cleaner", (on) => { sweeper = on; gets = []; draw(); }, true)),
      time, el("div", { class: "pair" }, seen, memory), say, controls(btn("GET front", () => { gets.push(t); draw(); }, "main"), run));
    draw();
  };

  figures.lost = (body) => play(body, {
    names: ["GET, then SET", "INCR"],
    boxes: { a: { title: "Web server A", body: "<small>has a visitor</small>" }, r: { title: "Redis", body: '<small>visits</small><div class="big">7</div>' }, b: { title: "Web server B", body: "<small>has a visitor</small>" } },
    wires: [["a", "r"], ["b", "r"]],
    wide: { columns: "1fr 1fr 1fr", areas: ["a r b"], gap: "30px 110px" },
    narrow: { columns: "1fr 1fr", areas: ["a b", "r r"], gap: "48px 16px" },
    scripts: [[
      { say: "Two visitors arrive at the same moment, one at each web server. The count should go from 7 to 9." },
      { go: [["a", "r", "GET visits"], ["r", "a", "7"]], set: { a: "<small>knows: 7<br>plans to write 8</small>" }, on: ["a"], say: "Server A reads the count and adds one in its own memory." },
      { go: [["b", "r", "GET visits"], ["r", "b", "7"]], set: { b: "<small>knows: 7<br>plans to write 8</small>" }, on: ["b"], say: "A hasn't written anything back yet when server B reads the count. It gets 7 as well." },
      { go: [["a", "r", "SET visits 8"]], set: { r: '<small>visits</small><div class="big">8</div>', a: "<small>done</small>" }, on: ["r"], say: "A writes 8, and so far everything is fine." },
      { go: [["b", "r", "SET visits 8"]], set: { b: "<small>done</small>" }, bad: ["r"], say: '<span class="bad">One visitor is missing.</span> B writes 8 as well. Two people came, but the count only went up by one.' },
    ], [
      { say: "Here are the same two visitors. This time the servers don't read anything, they just ask Redis to add one." },
      { go: [["a", "r", "INCR visits"], ["r", "a", "8"]], set: { r: '<small>visits</small><div class="big">8</div>', a: "<small>was told: 8</small>" }, on: ["r"], say: "Redis reads, adds and writes in one go. It only has one thread, so nobody can get in between." },
      { go: [["b", "r", "INCR visits"], ["r", "b", "9"]], set: { r: '<small>visits</small><div class="big">9</div>', b: "<small>was told: 9</small>" }, on: ["r"], say: '<span class="good">Both visitors are counted.</span> It doesn\'t matter who comes first.' },
    ]],
  });

  /* ---------- chapter 3 ---------- */

  figures.positions = (body) => {
    let items = ["A", "B", "C", "D", "E"], low = 1, high = 3, name = 5;
    const row = el("div", { class: "cells" }), say = readout();
    const fresh = () => String.fromCharCode(65 + name++ % 26);
    const push = (end) => btn(end === "L" ? "LPUSH" : "RPUSH", () => { if (items.length < 8) { end === "L" ? items.unshift(fresh()) : items.push(fresh()); draw(); } });
    const pop = (end) => btn(end === "L" ? "LPOP" : "RPOP", () => { end === "L" ? items.shift() : items.pop(); draw(); });
    const buttons = [push("L"), pop("L"), push("R"), pop("R")];
    function draw() {
      const n = items.length, from = Math.max(low < 0 ? low + n : low, 0), to = Math.min(high < 0 ? high + n : high, n - 1);
      buttons.forEach((b, i) => (b.disabled = i % 2 ? n === 0 : n === 8));
      row.replaceChildren(...(n ? items.map((item, i) => el("span", { class: "column" }, el("small", {}, i), cell(item, i >= from && i <= to ? "on" : ""), el("small", {}, i - n)))
        : [el("span", { class: "empty" }, "The list is empty, so its key is gone too.")]));
      const found = items.slice(from, Math.max(to + 1, from));
      say.say(`<span class="tag">LRANGE mail ${low} ${high}</span>` + (found.length ? `returns <b>${found.join(" ")}</b>. `
        + (low < 0 || high < 0 ? "Negative numbers count from the right, so -1 is always the last item." : high >= n ? "Stop is past the end, which is fine. The range just ends sooner." : "Both ends are included.")
        : "returns an empty list, because start comes after stop or is past the end."));
    }
    body.append(controls(label("Left end"), buttons[0], buttons[1], el("span", { class: "gap" }), label("Right end"), buttons[2], buttons[3]), row,
      slider("start", -8, 7, low, (v) => { low = v; draw(); }), slider("stop", -8, 7, high, (v) => { high = v; draw(); }), say);
    draw();
  };

  figures.blocked = (body) => {
    let queue = [], list = [], job = 1, got = {}, busy = false;
    const say = readout();
    const board = stage({ web: { title: "Website" }, list: { title: "List: mail" }, notes: { title: "Notes: who waits for mail" },
      a: { title: "Worker A" }, b: { title: "Worker B" } },
      { columns: "0.8fr 1.3fr 1fr", areas: ["web list a", "web notes b"], gap: "26px 90px" },
      { columns: "1fr 1fr", areas: ["web web", "list list", "notes notes", "a b"] });
    board.wires.push({ from: "web", to: "list" }, { from: "list", to: "notes", head: false, dash: true });
    const pills = (all, none) => (all.length ? all.map((x) => `<span class="pill soft">${x}</span>`).join(" ") : `<span class="empty">${none}</span>`);
    const wait = {};
    for (const id of ["a", "b"]) {
      wait[id] = btn("", async () => {
        if (busy) return;
        if (queue.includes(id)) { queue = queue.filter((x) => x !== id); say.say(`Worker ${id.toUpperCase()} hung up. Its note gets thrown away, so no job can be sent to it by mistake.`); }
        else if (list.length) { got[id] = list.shift(); say.say("There was already something in the list, so this worker didn't have to wait."); }
        else { queue.push(id); got[id] = null; say.say(queue.length === 1 ? `Worker ${id.toUpperCase()} sent BLPOP and hasn't heard back. The server wrote itself a note and went on with other clients.` : `Now both of them are waiting. Worker ${queue[0].toUpperCase()} was here first.`); }
        draw();
      });
    }
    const push = (n) => btn(`Push ${n}`, async () => {
      if (busy) return;
      busy = true;
      draw();
      const jobs = Array.from({ length: n }, () => `job ${job++}`);
      await board.fly("web", "list", n === 1 ? jobs[0] : `${n} jobs`);
      list.push(...jobs);
      draw();
      let served = [];
      while (queue.length && list.length) {
        const id = queue[0], what = list[0];
        board.mark([id, "list", "notes"]);
        await sleep(reduced.matches ? 0 : 500);
        queue.shift();
        list.shift();
        got[id] = what;
        served.push(id.toUpperCase());
        draw();
      }
      busy = false;
      draw();
      say.say(!served.length ? "Nobody was waiting, so it stays in the list."
        : served.length === 1 ? `Worker ${served[0]} was first in the notes and got the first job.${list.length ? ` The rest stays in the list for later.` : queue.length ? " The other one keeps waiting." : ""}`
        : `Worker ${served[0]} waited longest and got the first job, then worker ${served[1]}.${list.length ? " Whatever is left stays in the list." : ""}`);
    }, "main");
    const one = push(1), three = push(3);
    function draw() {
      board.set("web", "<small>pushes jobs</small>");
      board.set("list", pills(list, "empty"));
      board.set("notes", pills(queue.map((id, i) => `${i + 1}. worker ${id.toUpperCase()}`), "nobody"));
      for (const id of ["a", "b"]) {
        const waiting = queue.includes(id);
        board.set(id, waiting ? "<small>waiting</small>" : got[id] ? `<small>got <b>${got[id]}</b></small>` : "<small>not asking</small>");
        wait[id].textContent = `${id.toUpperCase()}: ${waiting ? "leave" : "BLPOP"}`;
        wait[id].disabled = busy;
      }
      one.disabled = three.disabled = busy || list.length > 5;
      board.mark(queue);
      requestAnimationFrame(board.draw);
    }
    body.append(controls(label("Workers"), wait.a, wait.b, el("span", { class: "gap" }), label("Website"), one, three), board.node, say);
    draw();
    say.say("The list is empty. Press \"A: BLPOP\" to let worker A ask for a job.");
  };

  /* ---------- chapter 4 ---------- */

  figures.twoviews = (body) => {
    let scores, job = null, stage = 0;
    const byName = el("table", { class: "kv" }), byScore = el("table", { class: "kv" }), say = readout();
    const order = (s) => Object.entries(s).sort((a, b) => a[1] - b[1] || (a[0] < b[0] ? -1 : 1));
    const next = btn("Next", () => { stage++; if (stage === 4) { job = null; stage = 0; } draw(); }, "main");
    const row = (cells, css = "") => el("tr", { class: css }, cells.map((c) => el("td", {}, c)));
    const picks = ["echo", "luna", "nova", "volt"].map((name) => btn(name, () => { job = { name, old: scores[name], now: scores[name] + 150 }; stage = 1; draw(); }));
    function draw() {
      const at = (name) => job && job.name === name;
      if (stage === 3) scores[job.name] = job.now;
      byName.replaceChildren(...Object.keys(scores).map((n) => row([n, scores[n]], at(n) && stage !== 2 ? "on" : "")));
      byScore.replaceChildren(...order(scores).map(([n, s]) => row([s, n], at(n) ? (stage === 2 ? "bad" : stage === 3 ? "on" : "") : "")));
      next.disabled = !stage;
      next.textContent = stage === 3 ? "Done" : "Next";
      picks.forEach((b) => (b.disabled = stage > 0));
      say.say([`Which show sold 150 more tickets? Pick one.`,
        job && `<b>1. Look up the old score.</b> The dictionary has it right away: ${job.name} is at ${job.old}.`,
        job && `<b>2. Find the old pair and take it out.</b> We know we want (${job.old}, ${job.name}), and since the list is sorted, halving finds it fast. If we didn't know the old score, we'd have to read the whole list.`,
        job && `<b>3. Write the new score into both.</b> ${job.name} is now at ${job.now}, and in the list it has place ${order(scores).findIndex(([n]) => n === job.name) + 1} of 4.`][stage]);
    }
    const reset = () => { scores = { echo: 95, luna: 120, nova: 210, volt: 340 }; job = null; stage = 0; draw(); };
    body.append(controls(label("Sell 150 for"), ...picks), el("div", { class: "pair" },
      el("div", { class: "box" }, el("h4", {}, "Dictionary: name to score"), byName), el("div", { class: "box" }, el("h4", {}, "List: sorted by score"), byScore)), say, controls(next, btn("Start again", reset)));
    reset();
  };

  figures.halving = (body) => {
    const items = [3, 7, 12, 18, 21, 26, 34, 40, 45, 52, 58, 63, 71, 77, 84, 92];
    let target = 63, trail = [], low = 0, high = 16;
    const row = el("div", { class: "cells" }), say = readout();
    const cells = items.map((n) => el("button", { type: "button", class: "cell", onclick: () => { target = n; reset(); } }, n));
    row.append(...cells);
    const next = btn("Look", () => {
      if (low >= high) return reset();
      const middle = (low + high) >> 1, smaller = items[middle] < target;
      trail.push({ middle, smaller });
      if (smaller) low = middle + 1; else high = middle;
      draw();
    }, "main");
    function reset() { trail = []; low = 0; high = 16; draw(); }
    function draw() {
      const last = trail.at(-1), done = low >= high;
      cells.forEach((c, i) => {
        c.className = `cell ${last && i === last.middle ? "wash" : ""} ${i < low || i > high ? "dim" : ""} ${done && i === low ? "on" : ""}`;
        c.setAttribute("aria-label", `look for ${items[i]}`);
      });
      next.textContent = done ? "Start again" : trail.length ? "Look again" : "Look in the middle";
      say.say(!last ? `Looking for <b>${target}</b> among ${items.length} numbers. You can click any other number to look for that instead.`
        : `<span class="tag">Look ${trail.length}</span>${items[last.middle]} is ${last.smaller ? `smaller than ${target}, so you can forget it and everything to its left.` : items[last.middle] === target ? `the number itself. Its place is here or further left, so you can forget everything to the right.` : `larger than ${target}, so you can forget everything to its right.`}`
          + (done ? ` <span class="good">There's only one place left.</span> It took ${trail.length} looks for ${items.length} numbers.` : ""));
    }
    body.append(row, say, controls(next));
    draw();
  };

  figures.skiplist = (body) => {
    const items = [[5, 1], [12, 2], [18, 1], [27, 3], [33, 1], [46, 2], [58, 1]], LANES = 3;
    let target = 46;
    const boxes = { h3: { title: "in" }, h2: { title: "in" }, h1: { title: "in" } }, areas = [];
    for (let l = LANES; l; l--) {
      for (const [n, height] of items) if (height >= l) boxes[`n${n}l${l}`] = { title: n };
      areas.push(`h${l} ` + items.map(([n, height]) => (height >= l ? `n${n}l${l}` : ".")).join(" "));
    }
    const plan = (gap) => ({ columns: "repeat(8, minmax(0, 1fr))", areas, gap });
    const board = stage(boxes, plan("22px 34px"), plan("16px 10px")), say = readout();
    board.node.classList.add("tight");
    const inLane = (l) => [`h${l}`, ...items.filter(([, h]) => h >= l).map(([n]) => `n${n}l${l}`)];
    for (let l = LANES; l; l--) inLane(l).slice(1).forEach((id, i) => board.wires.push({ from: inLane(l)[i], to: id, css: "off", lane: l }));
    const value = (id) => (id[0] === "h" ? -1 : +id.slice(1).split("l")[0]);
    function walkTo(goal) {
      let l = LANES, at = `h${l}`;
      const steps = [{ at, say: `Looking for <b>${goal}</b>. Start at the left, in the top lane.` }];
      for (;;) {
        const next = inLane(l)[inLane(l).indexOf(at) + 1];
        if (next && value(next) <= goal) {
          steps.push({ at: next, from: at, say: `The next stop in this lane is ${value(next)}. That isn't too far, so go there.` });
          at = next;
          if (value(at) === goal) break;
        } else {
          l--;
          const down = at.replace(/\d$/, l);
          steps.push({ at: down, from: at, say: next ? `The next stop would be ${value(next)}, which is too far. Drop down a lane.` : "This lane ends here, so drop down to the next one." });
          at = down;
        }
      }
      const jumps = items.findIndex(([n]) => n === goal) + 1;
      steps.at(-1).say += ` <span class="good">Found ${goal}</span> in ${steps.length - 1} steps. Going along the bottom lane takes ${jumps}.`;
      return steps;
    }
    let steps = walkTo(target);
    function render(at) {
      const been = steps.slice(0, at + 1).map((s) => s.at);
      board.mark(been);
      board.wires.forEach((w) => (w.css = steps.slice(1, at + 1).some((s) => s.from === w.from && s.at === w.to) ? "" : "off"));
      board.draw();
      say.say(steps[at].say);
    }
    const walk = stepper(steps.length, render);
    body.append(controls(label("Look for"), choice(items.map(([n]) => n), (i) => { steps = walkTo(items[i][0]); walk.reset(steps.length); }, 5)), board.node, say, walk);
    render(0);
  };

  /* ---------- chapter 5 ---------- */

  figures.geocells = (body) => {
    const cities = { Palermo: [13.4, 38.1], Tokyo: [139.7, 35.7], Lima: [-77, -12], Oslo: [10.7, 59.9], Sydney: [151.2, -33.9], Lagos: [3.4, 6.5] };
    const LAT = 85.05112878, MOST = 12;
    let [lon, lat] = cities.Palermo, cuts = 3, name = "Palermo";
    const map = el("div", { class: "map", onclick: (e) => {
      const r = map.getBoundingClientRect();
      lon = Math.max(-179.9, Math.min(179.9, ((e.clientX - r.left) / r.width) * 360 - 180));
      lat = Math.max(-85, Math.min(85, LAT - ((e.clientY - r.top) / r.height) * 2 * LAT));
      name = "";
      draw();
    } });
    const bits = el("div", { class: "cells slot" }), say = readout();
    const more = btn("Cut", () => { cuts++; draw(); }, "main"), less = btn("Undo", () => { cuts--; draw(); });
    const X = (v) => ((v + 180) / 360) * 100, Y = (v) => ((LAT - v) / (2 * LAT)) * 100;
    const place = (css, x, y, w, h) => el("span", { class: css, style: `left:${x}%;top:${y}%;width:${w}%;height:${h}%` });
    function draw() {
      const box = { l: -180, r: 180, b: -LAT, t: LAT }, digits = [], lines = [];
      for (let i = 0; i < cuts; i++) {
        if (i % 2 === 0) {
          const mid = (box.l + box.r) / 2;
          lines.push(place("cut", X(mid), Y(box.t), 0, Y(box.b) - Y(box.t)));
          digits.push(lon >= mid ? 1 : 0);
          if (lon >= mid) box.l = mid; else box.r = mid;
        } else {
          const mid = (box.b + box.t) / 2;
          lines.push(place("cut flat", X(box.l), Y(mid), X(box.r) - X(box.l), 0));
          digits.push(lat >= mid ? 1 : 0);
          if (lat >= mid) box.b = mid; else box.t = mid;
        }
      }
      map.replaceChildren(place("area", X(box.l), Y(box.t), X(box.r) - X(box.l), Y(box.b) - Y(box.t)), ...lines,
        ...Object.entries(cities).map(([city, [x, y]]) => el("span", { class: `city ${x > 100 ? "left" : ""}`, style: `left:${X(x)}%;top:${Y(y)}%` }, el("i"), city)),
        el("span", { class: "here", style: `left:${X(lon)}%;top:${Y(lat)}%` }));
      bits.replaceChildren(...(cuts ? digits.map((d, i) => cell(d, i === cuts - 1 ? "on" : "wash")) : [el("span", { class: "empty" }, "no cuts yet")]));
      more.disabled = cuts === MOST;
      less.disabled = cuts === 0;
      const side = cuts % 2 ? ["left", "right"] : ["bottom", "top"], wide = Math.round(40075 / 2 ** Math.ceil(cuts / 2));
      say.say(cuts === 0 ? "Right now the whole world is one cell. Press Cut."
        : `Cut ${cuts}: ${name || "your point"} is in the <b>${side[digits.at(-1)]}</b> half, so write ${digits.at(-1)}. The number so far is <b>${parseInt(digits.join(""), 2)}</b>, and the cell is ${wide.toLocaleString("en")} km wide at the equator.`
          + (cuts === MOST ? " Redis keeps going like this until it has 52 digits." : ""));
    }
    body.append(controls(label("Go to"), ...Object.keys(cities).map((c) => chip(c, () => { [lon, lat] = cities[c]; name = c; draw(); }))), map,
      el("div", { style: "height:18px" }), lane("The number", bits), say, controls(more, less));
    draw();
  };

  figures.neighbours = (body) => {
    const COLS = 5, ROWS = 4, R = 0.46;
    const venues = [[0.4, 0.5], [1.3, 0.3], [1.82, 1.45], [2.2, 1.3], [2.12, 1.86], [2.7, 1.6], [3.4, 0.6], [4.5, 1.2], [0.6, 2.4], [1.7, 2.6], [2.4, 2.25], [3.3, 2.7], [4.2, 3.3], [1.1, 3.5], [2.8, 3.5]];
    let x = 2.12, y = 1.52, all = false;
    const field = el("div", { class: "venues", tabindex: "0", role: "application", "aria-label": "Search circle. Move it with the arrow keys." });
    const say = readout();
    const move = (nx, ny) => { x = Math.max(0.02, Math.min(COLS - 0.02, nx)); y = Math.max(0.02, Math.min(ROWS - 0.02, ny)); draw(); };
    const point = (e) => { const r = field.getBoundingClientRect(); move(((e.clientX - r.left) / r.width) * COLS, ((e.clientY - r.top) / r.height) * ROWS); };
    field.addEventListener("pointerdown", (e) => { field.setPointerCapture(e.pointerId); point(e); });
    field.addEventListener("pointermove", (e) => { if (field.hasPointerCapture(e.pointerId)) point(e); });
    field.addEventListener("keydown", (e) => {
      const step = { ArrowLeft: [-0.1, 0], ArrowRight: [0.1, 0], ArrowUp: [0, -0.1], ArrowDown: [0, 0.1] }[e.key];
      if (step) { e.preventDefault(); move(x + step[0], y + step[1]); }
    });
    function draw() {
      const col = Math.floor(x), row = Math.floor(y), reach = all ? 1 : 0, kids = [];
      for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++)
        kids.push(el("span", { class: `square ${Math.abs(c - col) <= reach && Math.abs(r - row) <= reach ? "in" : ""}` }));
      let found = 0, missed = 0;
      for (const [vx, vy] of venues) {
        const near = Math.hypot(vx - x, vy - y) <= R, looked = Math.abs(Math.floor(vx) - col) <= reach && Math.abs(Math.floor(vy) - row) <= reach;
        if (near) looked ? found++ : missed++;
        kids.push(el("span", { class: `venue ${near ? (looked ? "found" : "missed") : ""}`, style: `left:${(vx / COLS) * 100}%;top:${(vy / ROWS) * 100}%` }));
      }
      kids.push(el("span", { class: "circle", style: `left:${(x / COLS) * 100}%;top:${(y / ROWS) * 100}%;width:${((2 * R) / COLS) * 100}%` }));
      field.replaceChildren(...kids);
      const many = (n) => `${n} venue${n === 1 ? "" : "s"}`;
      say.say(missed ? `<span class="bad">Missed ${many(missed)}.</span> ${missed === 1 ? "It is" : "They are"} inside the circle but in a different square, and we never looked there.`
        : all ? `<span class="good">Found all ${many(found)}.</span> The circle is smaller than a square, so it can't reach any further than the neighbours.`
        : `Found ${many(found)}. One square was enough this time. Move the circle onto a border and see what happens.`);
    }
    body.append(controls(label("Search"), choice(["1 square", "9 squares"], (i) => { all = i === 1; draw(); })), field, say);
    draw();
  };

  /* ---------- chapter 6 ---------- */

  figures.bitgrid = (body) => {
    const bytes = [104, 105, 33];
    let last = 9;
    const say = readout(), text = el("span", { class: "big" });
    const cells = Array.from({ length: 24 }, (_, i) => el("button", { type: "button", class: "cell", onclick: () => { bytes[i >> 3] ^= 128 >> i % 8; last = i; draw(); } }));
    const byte = (b) => el("div", { class: "byte" }, label(`Byte ${b}: bits ${b * 8} to ${b * 8 + 7}`), el("div", { class: "cells" }, cells.slice(b * 8, b * 8 + 8)));
    function draw() {
      cells.forEach((c, i) => {
        const on = bytes[i >> 3] & (128 >> i % 8);
        c.textContent = on ? 1 : 0;
        c.className = `cell ${on ? "on" : ""} ${i === last ? "picked" : ""}`;
        c.setAttribute("aria-label", `bit ${i}, now ${on ? 1 : 0}`);
      });
      text.textContent = bytes.map((b) => (b > 31 && b < 127 ? String.fromCharCode(b) : `\\x${b.toString(16).padStart(2, "0")}`)).join("");
      say.say(`<span class="tag">Bit ${last}</span>${last} divided by 8 is <b>${last >> 3}</b>, remainder <b>${last % 8}</b>. So you'll find it in byte ${last >> 3}, at place ${last % 8} from the left, which is worth ${128 >> last % 8}. All of byte ${last >> 3} now adds up to ${bytes[last >> 3]}.`);
    }
    body.append(el("div", { class: "trio" }, byte(0), byte(1), byte(2)), say, el("div", { class: "controls" }, label("GET shows"), text));
    draw();
  };

  figures.combine = (body) => {
    const names = ["Ana", "Bo", "Cem", "Dia", "Eli", "Fay", "Gus", "Hal"], days = [[1, 0, 1, 1, 0, 0, 1, 0], [1, 1, 0, 1, 0, 1, 0, 0]];
    const ops = [["AND", (a, b) => a & b, "Who came on both days?"], ["OR", (a, b) => a | b, "Who came at least once?"], ["XOR", (a, b) => a ^ b, "Who came on exactly one of the two days?"]];
    let op = 0;
    const say = readout(), rows = days.map((day, d) => names.map((n, i) => el("button", { type: "button", class: "cell", onclick: () => { day[i] ^= 1; draw(); } })));
    const answer = names.map(() => cell(""));
    const grid = (kids) => el("div", { class: "eight" }, kids);
    const word = el("span", { class: "label" });
    function draw() {
      const result = names.map((_, i) => ops[op][1](days[0][i], days[1][i]));
      rows.forEach((row, d) => row.forEach((c, i) => {
        c.textContent = days[d][i];
        c.className = `cell ${days[d][i] ? "wash" : ""}`;
        c.setAttribute("aria-label", `${names[i]}, ${d ? "Tuesday" : "Monday"}: ${days[d][i] ? "came" : "did not come"}`);
      }));
      answer.forEach((c, i) => { c.textContent = result[i]; c.className = `cell ${result[i] ? "on" : ""}`; });
      word.textContent = ops[op][0];
      const who = names.filter((_, i) => result[i]);
      say.say(`<b>${ops[op][2]}</b> ${who.length ? `${who.join(", ")}. BITCOUNT says ${who.length}.` : "Nobody."}`);
    }
    body.append(controls(choice(ops.map((o) => o[0]), (i) => { op = i; draw(); })), lane("", grid(names.map((n) => el("small", {}, n)))), lane("Monday", grid(rows[0])), lane("Tuesday", grid(rows[1])),
      el("div", { class: "lane sum" }, word, grid(answer)), say);
    draw();
  };

  /* ---------- chapter 7 ---------- */

  figures.readers = (body) => {
    const MOST = 7;
    let size, readers;
    const log = el("div", { class: "cells slot" }), lanes = el("div"), say = readout();
    const add = btn("Add a sale", () => { size++; draw(`Entry ${size}-0 goes on the end of the log. The server doesn't tell anybody. Readers ask when they're ready.`); }, "main");
    const join = btn("A new reader joins", () => { readers.push({ name: "Fraud check", seen: 0 }); draw("The new reader starts at 0, so it can still read the whole log from the beginning."); });
    const reads = el("span", { class: "controls", style: "margin:0" });
    function read(reader) {
      const news = size - reader.seen, from = reader.seen;
      reader.seen = size;
      draw(news ? `<span class="tag">XREAD STREAMS sales ${from}-0</span>${reader.name} asked for everything after ${from}-0 and got ${news} ${news === 1 ? "entry" : "entries"}. The log itself hasn't changed.`
        : `${reader.name} has already seen everything. If it wanted to wait for the next one, it could use BLOCK.`);
    }
    function draw(text) {
      log.replaceChildren(...Array.from({ length: size }, (_, i) => cell(`${i + 1}-0`, "long wash")));
      lanes.replaceChildren(...readers.map((r) => lane(r.name, el("div", {}, el("div", { class: "cells slot" }, Array.from({ length: size }, (_, i) => cell(i < r.seen ? "read" : "new", `long ${i < r.seen ? "on" : "ghost"}`))),
        el("small", {}, r.seen ? `remembers ${r.seen}-0` : "has read nothing")))));
      reads.replaceChildren(...readers.map((r) => btn(`${r.name}: read`, () => read(r))));
      add.disabled = size >= MOST;
      join.hidden = readers.length > 2;
      say.say(text);
    }
    const reset = () => { size = 2; readers = [{ name: "Emails", seen: 0 }, { name: "Board", seen: 0 }]; draw("There are two sales in the log, and nobody has read them yet."); };
    body.append(controls(add, reads), lane("The log", log), lanes, say, controls(join, btn("Start again", reset)));
    reset();
  };

  figures.nextid = (body) => {
    const ids = [[3, 1], [5, 0], [5, 2]], last = [5, 2], NOW = 8;
    const field = el("input", { class: "field", "aria-label": "An ID", spellcheck: "false", autocomplete: "off", maxlength: "24", oninput: () => draw() });
    const row = el("div", { class: "cells slot" }), say = readout();
    const low = "The ID specified in XADD is equal or smaller than the target stream top item";
    function answer(text) {
      const bad = (error, why) => ({ error, why });
      if (text === "*") return { id: [NOW, 0], why: `The clock says ${NOW}, and this stream has nothing with that time yet, so the sequence starts at 0.` };
      const m = text.match(/^(\d{1,15})(?:-(\d{1,15}|\*))?$/);
      if (!m) return bad("Invalid stream ID specified as stream command argument", "An ID is two numbers with a dash between them.");
      const time = +m[1];
      if (m[2] === "*") {
        if (time < last[0]) return bad(low, `Millisecond ${time} is before the last entry, and no sequence number can fix that.`);
        return time === last[0] ? { id: [time, last[1] + 1], why: `The last entry is from the same millisecond, so take its sequence and add one.` } : { id: [time, 0], why: `Millisecond ${time} is new, so the sequence starts at 0.` };
      }
      const id = [time, +(m[2] || 0)];
      if (!id[0] && !id[1]) return bad("The ID specified in XADD must be greater than 0-0", "0-0 means \"before everything\", so no entry can have it.");
      if (id[0] < last[0] || (id[0] === last[0] && id[1] <= last[1])) return bad(low, `${id.join("-")} isn't above 5-2. A reader that's already past that point would never see it.`);
      return { id, why: "It's above 5-2, so it goes in just like that. Gaps are fine." };
    }
    function draw() {
      const got = field.value.trim() && answer(field.value.trim());
      row.replaceChildren(...ids.map((id) => cell(id.join("-"), "long wash")), got && got.id ? cell(got.id.join("-"), "long on pop") : cell("?", `long ${got ? "bad" : "ghost"}`));
      say.say(!got ? `The last ID is 5-2, and the clock says ${NOW}. Which ID do you want to add?`
        : got.id ? `<span class="good">Stored as ${got.id.join("-")}.</span> ${got.why}` : `<span class="bad">Refused.</span> ${got.why}<small class="err">(error) ERR ${got.error}</small>`);
    }
    body.append(field, controls(label("Try"), ...["*", "5-*", "6-*", "5-3", "9-0", "5-2", "4-*", "0-0", "soon"].map((t) => chip(t, () => { field.value = t; draw(); }))), lane("The stream", row), say);
    field.value = "5-*";
    draw();
  };

  /* ---------- chapter 8 ---------- */

  const stock = (n) => `<small>stock</small><div class="big">${n}</div>`;
  figures.watch = (body) => play(body, {
    names: ["Without WATCH", "With WATCH"],
    boxes: { a: { title: "Ana's request", body: "<small>wants one ticket</small>" }, r: { title: "Redis", body: stock(1) }, b: { title: "Bo's request", body: "<small>wants one ticket</small>" } },
    wires: [["a", "r"], ["b", "r"]],
    wide: { columns: "1fr 1fr 1fr", areas: ["a r b"], gap: "30px 120px" },
    narrow: { columns: "1fr 1fr", areas: ["a b", "r r"], gap: "48px 16px" },
    scripts: [[
      { say: "There's one ticket left. Ana and Bo press Buy in the same second." },
      { go: [["a", "r", "GET stock"], ["r", "a", "1"]], set: { a: "<small>saw 1 ticket</small>" }, on: ["a"], say: "Ana's request looks first. There's a ticket, so it decides to sell it." },
      { go: [["b", "r", "GET stock"], ["r", "b", "1"]], set: { b: "<small>saw 1 ticket</small>" }, on: ["b"], say: "Bo's request looks too, and sees the very same ticket." },
      { go: [["a", "r", "DECR stock"], ["r", "a", "0"]], set: { a: "<small>sold a ticket</small>", r: stock(0) }, on: ["a", "r"], say: "Ana gets the ticket, and the stock goes down to 0." },
      { go: [["b", "r", "DECR stock"], ["r", "b", "-1"]], set: { b: "<small>sold a ticket</small>", r: stock(-1) }, bad: ["b", "r"], say: '<span class="bad">Sold twice.</span> What Bo\'s request had read wasn\'t true anymore, and nobody told it.' },
    ], [
      { say: "Same second, same ticket. This time both requests watch the key before they look at it." },
      { go: [["a", "r", "WATCH stock"], ["a", "r", "GET stock"], ["r", "a", "1"]], set: { a: "<small>saw 1 ticket<br>watching stock</small>" }, on: ["a"], say: "Ana's request says \"tell me if this changes\" and then reads it." },
      { go: [["b", "r", "WATCH stock"], ["b", "r", "GET stock"], ["r", "b", "1"]], set: { b: "<small>saw 1 ticket<br>watching stock</small>" }, on: ["b"], say: "Bo's request does the same. Any number of clients can watch one key." },
      { go: [["a", "r", "MULTI, DECR, EXEC"], ["r", "a", "0"]], set: { a: "<small>sold a ticket</small>", r: stock(0), b: "<small>saw 1 ticket<br><b>marked: stock changed</b></small>" }, on: ["a", "r"], say: "Ana's transaction runs and changes the key, so the server marks everybody else who was watching it." },
      { go: [["b", "r", "MULTI, DECR, EXEC"], ["r", "b", "(nothing)"]], set: { b: "<small>EXEC did nothing</small>" }, on: ["b"], say: "Bo's EXEC sees the mark and doesn't run anything. The stock is left alone." },
      { go: [["b", "r", "GET stock"], ["r", "b", "0"]], set: { b: "<small>shows \"sold out\"</small>" }, on: ["b"], say: '<span class="good">One ticket, one buyer.</span> Bo\'s request starts over, reads 0 and tells Bo it\'s sold out.' },
    ]],
  });

  /* ---------- chapter 9 ---------- */

  figures.broadcast = (body) => {
    const ids = ["p1", "p2", "p3", "p4"], on = new Set(["p1", "p2"]), got = {};
    let left = 12, busy = false;
    const say = readout();
    const people = Object.fromEntries(ids.map((id, i) => [id, { title: `Page ${i + 1}`, onclick: () => {
      if (busy) return;
      on.has(id) ? on.delete(id) : on.add(id);
      say.say(on.has(id) ? `Page ${i + 1} is listening now. It'll get the next message, but none of the earlier ones.` : `Page ${i + 1} has stopped listening, so the server crosses it off the list.`);
      draw();
    } }]));
    const board = stage({ web: { title: "Website" }, s: { title: "Channel: seats" }, ...people },
      { columns: "0.9fr 1fr 1fr", areas: ["web s p1", "web s p2", "web s p3", "web s p4"], gap: "14px 90px" },
      { columns: "repeat(4, minmax(0, 1fr))", areas: ["web web web web", "s s s s", "p1 p2 p3 p4"], gap: "44px 8px" });
    board.node.classList.add("centre");
    const send = btn("Publish", async () => {
      busy = send.disabled = true;
      const text = `${--left} left`, to = [...on];
      board.mark(["web", "s"]);
      await board.fly("web", "s", text);
      board.mark(["s", ...to]);
      await Promise.all(to.map((id) => board.fly("s", id, text, { down: "narrow" })));
      for (const id of to) got[id] = text;
      busy = send.disabled = false;
      draw();
      say.say(`<span class="tag">PUBLISH seats &quot;${text}&quot;</span>` + (to.length ? `replies <b>${to.length}</b>: that's how many clients were listening. The server has already forgotten the message.` : "replies <b>0</b>. Nobody was listening, so that message is gone for good."));
    }, "main");
    function draw() {
      board.set("web", "<small>publishes</small>");
      board.set("s", `<small>${on.size} listening</small>`);
      ids.forEach((id) => {
        board.set(id, `<small>${on.has(id) ? "tuned in" : "away"}<br>got: ${got[id] || "&ndash;"}</small>`);
        board.parts[id].classList.toggle("mute", !on.has(id));
        board.parts[id].setAttribute("aria-pressed", on.has(id));
      });
      board.wires.splice(0, Infinity, { from: "web", to: "s" }, ...[...on].map((id) => ({ from: "s", to: id, down: "narrow", head: false })));
      board.mark([]);
      requestAnimationFrame(board.draw);
    }
    body.append(board.node, say, controls(send));
    draw();
    say.say("Two pages are listening to the channel at the moment. Click a page to let it join or leave.");
  };

  /* ---------- chapter 10 ---------- */

  figures.crash = (body) => {
    const rules = ["always", "everysec", "no"];
    let rule = 1, written = 0, disk = 0, down = "";
    const say = readout(), names = { p: "Your program", o: "Operating system", d: "Disk" };
    const board = stage({ p: { title: names.p }, o: { title: names.o }, d: { title: names.d } },
      { columns: "1fr 1fr 1fr", areas: ["p o d"], gap: "0 90px" }, { columns: "1fr", areas: ["p", "o", "d"] });
    board.wires.push({ from: "p", to: "o" }, { from: "o", to: "d" });
    const cells = (n) => (n ? `<div class="cells">${Array.from({ length: n }, (_, i) => `<span class="cell wash">${i + 1}</span>`).join("")}</div>` : '<span class="empty">nothing</span>');
    const write = btn("Write", async () => {
      written++;
      const now = rule === 0;
      if (now) disk = written;
      draw();
      say.say(now ? `Write ${written} is on the disk before the client hears OK. That's safe, but slow.` : `Write ${written} has reached the operating system and the client got its OK, but it isn't on the disk yet.`);
      await board.fly("p", "o", `write ${written}`, { ms: 450 });
      if (now) board.fly("o", "d", "fsync", { ms: 450 });
    }, "main");
    const second = btn("One second passes", () => {
      if (rule === 2) say.say("Nothing happens. With this setting it's up to the operating system, and that can take half a minute.");
      else {
        const news = written - disk;
        disk = written;
        draw();
        if (news) board.fly("o", "d", "fsync", { ms: 450 });
        say.say(news ? "The server calls fsync, and now everything so far is on the disk." : "There's nothing new to sync.");
      }
    });
    const crash = btn("Crash the program", () => { down = "program"; draw(); say.say(`<span class="good">All ${written} writes survive.</span> The program is gone, but the operating system still has the data and will get it onto the disk.`); });
    const power = btn("Cut the power", () => { down = "power"; draw(); say.say(written === disk ? `<span class="good">All ${written} writes survive.</span> They'd all made it to the disk.` : `<span class="bad">${written - disk} of ${written} writes ${written - disk === 1 ? "is" : "are"} lost.</span> Only what had made it to the disk is still there.`); });
    const again = btn("Start again", reset);
    function draw() {
      board.stop();
      board.set("p", down ? '<span class="empty">gone</span>' : cells(written));
      board.set("o", down === "power" ? '<span class="empty">gone</span>' : cells(written));
      board.set("d", cells(disk));
      board.mark(down === "power" ? ["p", "o"] : down ? ["p"] : [], "bad");
      board.mark(down === "power" ? ["d"] : down ? ["o", "d"] : []);
      write.disabled = !!down || written >= 6;
      second.disabled = !!down;
      crash.disabled = power.disabled = !!down || !written;
      requestAnimationFrame(board.draw);
    }
    function reset() { written = disk = 0; down = ""; draw(); say.say("Press Write a few times and watch where each write ends up."); }
    body.append(controls(label("appendfsync"), choice(rules, (i) => { rule = i; reset(); }, 1)), board.node, say, controls(write, second, el("span", { class: "gap" }), crash, power, again));
    reset();
  };

  figures.torn = (body) => {
    const END = "\u21b5", log = ["SET a 1", "MULTI", "DECR stock", "INCR sold", "EXEC", "SET b 2"].map((c) => c + END), total = log.join("").length;
    let at = 28;
    const row = el("div", { class: "log" }), say = readout();
    function draw() {
      let position = 0, good = 0, open = false;
      const spans = log.map((command) => {
        const from = position;
        position += command.length;
        if (position <= at) {
          if (command.startsWith("MULTI")) open = true;
          if (command.startsWith("EXEC")) open = false;
          if (!open) good = position;
        }
        return [command, from];
      });
      row.replaceChildren(...spans.map(([command, from]) => el("div", { class: "cells small" }, [...command].map((c, i) =>
        cell(c === " " ? "\u00a0" : c, from + i < good ? "wash" : from + i < at ? "bad" : "ghost dim")))));
      const lost = at - good, half = spans.find(([c, from]) => at > from && at < from + c.length);
      say.say(at === total ? "Everything made it into the file, so there's nothing to cut."
        : !lost ? "The log happens to end right after a complete command, so there's nothing to cut."
        : open ? `<b>Cut ${lost} bytes.</b> MULTI opened a transaction, but the EXEC never made it into the file. None of it can run, even though some of its commands are complete.`
        : `<b>Cut ${lost} byte${lost === 1 ? "" : "s"}.</b> The last command, ${esc(half ? half[0].slice(0, -1) : "")}, is only half there.`);
    }
    body.append(slider("Power fails after", 0, total, at, (v) => { at = v; draw(); }, (v) => `${v} bytes`), row,
      el("div", { class: "controls key" }, cell("", "wash"), label("kept"), cell("", "bad"), label("cut off"), cell("", "ghost"), label("never written")), say);
    draw();
  };

  /* ---------- chapter 11 ---------- */

  figures.rdbfile = (body) => {
    const parts = [
      ["REDIS0011", "The first nine bytes spell REDIS0011. They say what kind of file this is and which version of the format it uses."],
      [[0xfe, 0], "FE announces a database, and 00 is its number. Redis has sixteen of them by default, but you only use the first."],
      [[0], "Next comes a key, and 00 says its value will be a string. For a list it would be 01, and for a sorted set 05."],
      [[5], "This is the length of the key, 5 bytes. It's below 64, so it fits into one byte."],
      ["fruit", "Here's the key itself. You already know it's 5 bytes long, so there's no need to mark where it ends."],
      [[4], "And this is the length of the value, 4 bytes."],
      ["plum", "That's the value. After this, the reader expects either another key or the end."],
      [[0xff], "FF means the file is finished."],
      [[0, 0, 0, 0, 0, 0, 0, 0], "The last eight bytes are for a checksum. All zeros means there isn't one, and that's allowed."],
    ].map(([data, why]) => [typeof data === "string" ? [...data].map((c) => c.charCodeAt(0)) : data, why, typeof data === "string" ? data : ""]);
    let at = 0;
    const say = readout(), groups = parts.map(([data], i) => el("button", { type: "button", class: "part", onclick: () => { at = i; walk.jump(i); } }, data.map((b) => cell(b.toString(16).padStart(2, "0").toUpperCase()))));
    function render(i) {
      at = i;
      groups.forEach((g, k) => { g.classList.toggle("on", k === i); g.setAttribute("aria-pressed", k === i); });
      const from = parts.slice(0, i).reduce((n, p) => n + p[0].length, 0), size = parts[i][0].length;
      say.say(`<span class="tag">Byte ${from}${size > 1 ? ` to ${from + size - 1}` : ""}${parts[i][2] ? `, as text: ${parts[i][2]}` : ""}</span>${parts[i][1]}`);
    }
    const walk = stepper(parts.length, render);
    walk.jump = (i) => { const [back, next] = walk.querySelectorAll("button"); while (+walk.querySelector(".count").textContent.split(" ")[0] - 1 !== i) (+walk.querySelector(".count").textContent.split(" ")[0] - 1 < i ? next : back).click(); };
    body.append(el("div", { class: "parts" }, groups), say, walk);
    render(0);
  };

  figures.lengths = (body) => {
    const scale = (v) => (v < 64 ? v : Math.round(64 * 10 ** ((v - 64) / 36)));
    let n = 5;
    const row = el("div", { class: "log" }), say = readout();
    const bits = (b, marked, dim) => el("div", { class: "cells small" }, [...b.toString(2).padStart(8, "0")].map((c, i) => cell(c, i < marked ? "on" : dim ? "dim" : "wash")));
    function draw() {
      const bytes = n < 64 ? [n] : n < 16384 ? [0x40 | (n >> 8), n & 255] : [0x80, n >>> 24, (n >> 16) & 255, (n >> 8) & 255, n & 255];
      row.replaceChildren(...bytes.map((b, i) => bits(b, i ? 0 : 2, bytes.length === 5 && !i)));
      const text = n.toLocaleString("en");
      say.say(bytes.length === 1 ? `<b>1 byte.</b> The first two bits are 00, so the length is in the other six. Here it's ${text}.`
        : bytes.length === 2 ? `<b>2 bytes.</b> The first two bits are 01, so the length is in the other fourteen. Here it's ${text}.`
        : `<b>5 bytes.</b> The first two bits are 10, so skip the rest of this byte and read the length from the next four. Here it's ${text}.`);
    }
    const slide = slider("Length", 0, 184, 5, (v) => { n = scale(v); draw(); }, (v) => scale(v).toLocaleString("en"));
    body.append(slide, row, say);
    draw();
  };

  /* ---------- chapter 12 ---------- */

  figures.handshake = (body) => play(body, {
    boxes: { r: { title: "Replica", body: "<small>empty</small>" }, m: { title: "Master", body: "<small>stock = 12</small>" } },
    wires: [["r", "m"]],
    wide: { columns: "1fr 1fr", areas: ["r m"], gap: "0 300px" }, narrow: { columns: "1fr", areas: ["r", "m"], gap: "110px" },
    scripts: [[
      { say: "The replica has just started up. All it knows is the address of its master." },
      { go: [["r", "m", "PING"], ["m", "r", "PONG"]], on: ["r"], say: "<b>Are you there?</b> An ordinary PING is enough to show that the connection works and that the other side speaks RESP." },
      { go: [["r", "m", "REPLCONF listening-port 6380"], ["m", "r", "OK"]], on: ["m"], say: "<b>This is me.</b> The replica tells the master which port it can be reached on." },
      { go: [["r", "m", "REPLCONF capa psync2"], ["m", "r", "OK"]], on: ["m"], say: "<b>This is what I can do.</b> This lets newer versions of Redis get along with older ones." },
      { go: [["r", "m", "PSYNC ? -1"], ["m", "r", "+FULLRESYNC 8f2c... 0"]], set: { r: "<small>empty, offset 0</small>" }, on: ["r"], say: "<b>Give me everything.</b> The question mark means \"I don't know you yet\", and -1 means \"I don't have any data\". The master answers with its ID and its offset." },
      { go: [["m", "r", "snapshot"]], set: { r: "<small>stock = 12<br>offset 0</small>", m: "<small>stock = 12<br>1 replica on the list</small>" }, on: ["r", "m"], say: "<b>Here is the picture.</b> The master puts the replica on its list in the same step, so no write can slip through in between." },
      { go: [["m", "r", "SET stock 11"]], set: { m: "<small>stock = 11<br>1 replica on the list</small>", r: "<small>stock = 11<br>offset 33</small>" }, on: ["r", "m"], say: "<b>And now every change.</b> The replica runs each one and doesn't reply. It goes on like this until the connection breaks." },
    ]],
  });

  figures.offsets = (body) => {
    const SIZE = 33, master = { offset: 0, stock: 12 }, copies = { r1: 0, r2: 0 };
    let slow = false, waiting = false;
    const say = readout(), wanted = { r1: 0, r2: 0 };
    const board = stage({ m: { title: "Master" }, r1: { title: "Replica 1" }, r2: { title: "Replica 2" } },
      { columns: "1fr 1fr", areas: ["m r1", "m r2"], gap: "26px 220px" }, { columns: "1fr 1fr", areas: ["m m", "r1 r2"], gap: "70px 16px" });
    board.node.classList.add("centre");
    board.wires.push({ from: "m", to: "r1", down: "narrow" }, { from: "m", to: "r2", down: "narrow" });
    const write = btn("Write", () => {
      master.offset += SIZE;
      const goal = master.offset;
      say.say(`The client already has its OK, while the change is still on its way to the replicas.`);
      draw();
      for (const id of ["r1", "r2"]) board.fly("m", id, "SET", { ms: id === "r2" && slow ? 3500 : 600, down: "narrow", always: true }).then(() => { copies[id] = Math.max(copies[id], goal); draw(); });
    }, "main");
    const ask = btn("WAIT 2 1000", async () => {
      waiting = true;
      draw();
      say.say("The client wants to hear from two replicas and gives them one second.");
      const goal = master.offset, end = performance.now() + 1000, count = () => Object.values(copies).filter((c) => c >= goal).length;
      while (count() < 2 && performance.now() < end) await sleep(50);
      const n = count();
      waiting = false;
      draw();
      say.say(`<span class="tag">WAIT 2 1000</span>` + (n === 2 ? 'replies <b>2</b>. <span class="good">Both replicas have the last write.</span>' : `replies <b>${n}</b>. The second is up, and only ${n} replica${n === 1 ? " has" : "s have"} confirmed. The write itself is still there.`));
    });
    function draw() {
      board.set("m", `<div class="big">${master.offset}</div><small>bytes sent</small>`);
      for (const id of ["r1", "r2"]) {
        const behind = master.offset - copies[id];
        board.set(id, `<div class="big">${copies[id]}</div><small>${behind ? `${behind} bytes behind` : "up to date"}${id === "r2" && slow ? ", slow line" : ""}</small>`);
      }
      board.mark(["r1", "r2"].filter((id) => copies[id] < master.offset), "bad");
      ask.disabled = waiting;
    }
    body.append(controls(toggle("Slow line to replica 2", (on) => { slow = on; draw(); })), board.node, say, controls(write, ask));
    draw();
    say.say("All three show the same number, so both copies are up to date. Press Write.");
  };

  /* ---------- chapter 13 ---------- */

  figures.doors = (body) => {
    const who = ["Stranger", "Logged in", "Listening", "On a replica"], names = ["A stranger", "A client that is logged in", "A client that is listening to a channel", "A client of a replica"], what = ["GET stock", "SET stock 0", "AUTH tulip", "GET", "FLY away"];
    let person = 0, words = 0, run = 0;
    const doors = [
      ["Does the command exist?", (w) => w[0] === "FLY" && "ERR unknown command 'FLY'"],
      ["Is the number of words right?", (w) => w[0] === "GET" && w.length === 1 && "ERR wrong number of arguments for 'get' command"],
      ["Is this client logged in?", (w, p) => p === 0 && w[0] !== "AUTH" && "NOAUTH Authentication required."],
      ["Is it busy listening?", (w, p) => p === 2 && `ERR Can't execute '${w[0].toLowerCase()}': only (P)SUBSCRIBE / (P)UNSUBSCRIBE / PING / QUIT are allowed in this context`],
      ["May this server write?", (w, p) => p === 3 && w[0] === "SET" && "READONLY You can't write against a read only replica."],
    ];
    const list = doors.map(([name], i) => el("li", {}, el("span", { class: "n" }, i + 1), name, el("span", { class: "state" }))), say = readout();
    async function go() {
      const mine = ++run, w = what[words].split(" ");
      list.forEach((li) => { li.className = ""; li.lastChild.textContent = ""; });
      say.say(`${names[person]} sends <b>${what[words]}</b>.`);
      for (let i = 0; i < doors.length; i++) {
        await sleep(reduced.matches ? 0 : 380);
        if (mine !== run) return;
        const problem = doors[i][1](w, person);
        list[i].className = problem ? "stop" : "pass";
        list[i].lastChild.textContent = problem ? "stopped" : "passes";
        if (problem) return say.say(`<span class="bad">Stopped at door ${i + 1}.</span> The command never gets to run, so it can't do any harm.<small class="err">(error) ${esc(problem)}</small>`);
      }
      say.say(`<span class="good">All doors passed.</span> The command runs${w[0] === "AUTH" ? ", and the password is checked there" : ""}.`);
    }
    body.append(controls(label("Who"), choice(who, (i) => { person = i; go(); })), controls(label("Sends"), choice(what, (i) => { words = i; go(); })), el("ol", { class: "doors" }, list), say, controls(btn("Once more", go)));
    go();
  };

  /* ---------- the whole server ---------- */

  const chapter = (text, n) => `<small>${text}${n ? `<br>chapter ${n}` : ""}</small>`;
  figures.machine = (body) => play(body, {
    auto: true,
    boxes: {
      client: { title: "Client", body: chapter("a web server") }, conn: { title: "Connection", body: chapter("buffer, parser", "1") },
      doors: { title: "Checks", body: chapter("may it run?", "9, 13") }, command: { title: "Command", body: chapter("one function", "1 to 9") },
      store: { title: "Store", body: chapter("data, deadlines", "2") }, hub: { title: "One place for changes", body: chapter("everyone hears it here", "2, 10") },
      notes: { title: "Notes", body: chapter("who waits, who watches", "3, 8") }, log: { title: "Log", body: chapter("on disk", "10") }, copy: { title: "Replicas", body: chapter("other servers", "12") },
    },
    wires: [["client", "conn"], ["conn", "doors"], ["doors", "command"], ["command", "store"], ["store", "hub"], ["hub", "notes", { down: true }], ["hub", "log", { down: true }], ["hub", "copy", { down: true }]],
    wide: { columns: "repeat(4, minmax(0, 1fr))", areas: ["client conn doors command", ". . hub store", ". notes log copy"], gap: "42px 62px" },
    narrow: { columns: "repeat(6, minmax(0, 1fr))", areas: ["client client client conn conn conn", "command command command doors doors doors", "store store store store store store", "hub hub hub hub hub hub", "notes notes log log copy copy"], gap: "34px 14px" },
    scripts: [[
      { say: "A client wants to store a number for one minute, so it sends <b>SET stock 12 EX 60</b>." },
      { go: [["client", "conn", "SET stock 12 EX 60"]], on: ["conn"], say: "The bytes arrive, maybe in several pieces. They sit in the buffer until there's a whole command. <code>Connection.pump</code>" },
      { go: [["conn", "doors", "SET ..."]], on: ["doors"], say: "Does the command exist? Is this client logged in? May this server write? If any answer is no, this is as far as it gets. <code>Server.refuse</code>" },
      { go: [["doors", "command", "SET ..."]], on: ["command"], say: "The command turns \"60 seconds\" into a clock time, which will still make sense tomorrow. <code>set_value</code>" },
      { go: [["command", "store", "stock = 12"]], on: ["store"], say: "The store keeps the value and its deadline. There's no other way to get at the data. <code>Store.put</code>" },
      { go: [["store", "hub", "changed!"]], on: ["hub", "store"], say: "The store rings its bell, so everyone who cares about changes hears about it from one place. <code>Server.key_changed</code>" },
      { go: [["hub", "notes", "stock", { down: true }]], on: ["notes"], say: "Clients that are watching this key get a mark. If somebody was waiting for it, they're served next. <code>Server.mark_watchers</code>" },
      { go: [["hub", "log", "SET ... PXAT", { down: true }], ["hub", "copy", "SET ... PXAT", { down: true }]], on: ["log", "copy"], say: "The change goes into the log and out to every replica, with the clock time in place of the 60 seconds. <code>Server.propagate</code>" },
      { go: [["conn", "client", "OK"]], on: ["client", "conn"], say: '<span class="good">The client gets its OK.</span> Now it\'s the next client\'s turn. <code>Connection.send</code>' },
    ]],
  });

  figures.story = (body) => {
    const steps = [
      ["", "One program, one dictionary", "This works fine for as long as nobody else needs the data.", {}],
      ["protocol", "Other programs cannot reach it", "So you give it a network connection, and a language where every message says how long it is.", { show: ["client", "conn"] }],
      ["strings", "Nothing ever goes away", "Now keys can have a deadline, and you check it whenever somebody asks for one.", { value: "deadlines" }],
      ["lists", "Workers keep asking \"anything new?\"", "You add lists. A worker that finds nothing leaves a note, and the server gets back to it when something comes in.", { value: "lists", note: "who waits", show: ["notes"] }],
      ["sorted-sets", "The top ten is sorted again and again", "You keep the names in order all the time, with a dictionary next to them for looking up scores.", { value: "sorted sets" }],
      ["geo", "\"Near me\" needs two numbers", "You fold longitude and latitude into one number, and the sorted set can do the rest.", { value: "places" }],
      ["bits", "A million names to count visitors", "Each visitor gets a single bit instead.", { value: "bits" }],
      ["streams", "Three programs need the same event", "You keep events in a log that nobody empties, and each reader remembers how far it got.", { value: "streams" }],
      ["transactions", "Two people buy the last ticket", "You run several commands without a gap, and keep track of who has looked at which key.", { note: "who watches" }],
      ["pubsub", "Pages keep asking for the seat count", "You let the server speak first, and keep a list of who's listening to what.", { note: "who listens" }],
      ["append-log", "Someone pulls the plug", "You write every change into a file and read it back when the server starts.", { show: ["log"] }],
      ["snapshots", "Reading the diary takes forever", "You take a picture of everything as it is right now.", { show: ["snap"] }],
      ["replication", "The whole computer breaks", "So you send every change to a second server as well.", { show: ["copy"] }],
      ["access", "A stranger sends FLUSHALL", "You put one door in front of everything and ask for a password.", { show: ["door"] }],
    ];
    const board = stage({ client: { title: "Clients" }, conn: { title: "Connection" }, door: { title: "Door" }, store: { title: "Dictionary" }, notes: { title: "Notes about clients" }, log: { title: "Log" }, snap: { title: "Snapshot" }, copy: { title: "Replica" } },
      { columns: "0.8fr 1fr 0.8fr 1.3fr 0.9fr", areas: ["client conn door store log", ". notes notes store snap", ". notes notes store copy"], gap: "26px 44px" },
      { columns: "repeat(6, minmax(0, 1fr))", areas: ["client client client conn conn conn", "notes notes notes door door door", "store store store store store store", "log log snap snap copy copy"], gap: "30px 12px", below: 820 });
    board.node.classList.add("centre", "even");
    const small = { client: "many programs", conn: "buffer and parser", door: "users, checks", log: "every change", snap: "one picture", copy: "a second server" };
    for (const id in small) board.set(id, chapter(small[id]));
    const say = readout();
    const pills = (all, now) => `<div class="slot">${all.map((x) => `<span class="pill ${x === now ? "" : "soft"}">${x}</span>`).join("")}</div>`;
    function render(at) {
      const shown = new Set(["store"]), values = ["strings"], notes = [], [page, title, fix, now] = steps[at];
      steps.slice(0, at + 1).forEach(([, , , s]) => { (s.show || []).forEach((id) => shown.add(id)); if (s.value) values.push(s.value); if (s.note) notes.push(s.note); });
      board.set("store", pills(values, now.value));
      board.set("notes", pills(notes, now.note));
      for (const id in board.parts) board.parts[id].classList.toggle("gone", !shown.has(id));
      board.mark([...(now.show || []), ...(now.value ? ["store"] : []), ...(now.note ? ["notes"] : [])]);
      const wire = (from, to, more) => shown.has(from) && shown.has(to) && { from, to, head: false, ...more };
      board.wires.splice(0, Infinity, ...[wire("client", "conn"), shown.has("door") ? wire("conn", "door") : wire("conn", "store"), wire("door", "store"), wire("notes", "store"),
        wire("store", "log", { head: true }), wire("store", "snap", { head: true }), wire("store", "copy", { head: true })].filter(Boolean));
      board.draw();
      say.say(`<span class="tag">${at ? `Problem ${at}` : "The beginning"}</span><b>${title}.</b> ${fix}` + (page ? ` <a href="${page}.html">Chapter ${at}</a>` : ""));
    }
    body.append(board.node, say, stepper(steps.length, render));
    render(0);
  };

  /* ---------- the quiz ---------- */

  figures.quiz = (body) => {
    // [page, question, answers (the first one is right), why]
    const all = [
      ["protocol", "A client sends one command. How many reads does your server need to get it?", ["One or more, there\'s no way to know", "Exactly one", "One for each word"], "TCP keeps bytes in order but knows nothing about messages, so they can arrive in any number of pieces. That's what the buffer is for."],
      ["strings", "A key expired a minute ago, and nobody has asked for it. Where is it?", ["Perhaps still in memory, but nobody can see it", "Certainly deleted", "In a list of expired keys"], "The deadline is checked every time somebody uses the key, and the background cleaner frees the memory at some point."],
      ["lists", "Two workers wait with BLPOP, and one job is pushed. Who gets it?", ["The worker that has waited longest", "Both of them", "Whoever asks again first"], "The server keeps its notes in order. The item goes to the client at the front, and the other one keeps waiting."],
      ["sorted-sets", "Why does a sorted set also keep a dictionary?", ["To find the score of a name at once", "As a safety copy", "To save memory"], "It also helps when a score changes, because the old score tells you where in the sorted list to look."],
      ["geo", "Two venues are ten metres apart. Are their geohash numbers close?", ["Usually, but not at the border of a large square", "Always", "Never"], "So a search also reads the neighbouring squares and then measures the real distance."],
      ["bits", "Who came on Monday and on Tuesday? Which operation tells you?", ["AND", "OR", "XOR"], "AND only keeps a 1 where both days have one."],
      ["streams", "A reader uses $ in every XREAD call. What goes wrong?", ["It misses entries that arrive between two calls", "It reads everything twice", "Nothing"], "$ means \"after whatever is last right now\". Use it for the first call, then carry on from the last ID you received."],
      ["transactions", "The third of five commands in a transaction fails while running. And the other four?", ["They all run and stay done", "They are undone", "Only the first two run"], "Redis doesn't roll anything back. The error is simply one of the five results."],
      ["pubsub", "A browser connects one second after a message was published. Does it get the message?", ["No, it is gone", "Yes, on connecting", "Yes, if it asks for it"], "Pub/sub doesn't store anything. If you can't afford to lose messages, use a stream."],
      ["append-log", "The Redis process crashes, and the computer keeps running. What is lost with everysec?", ["Nothing that was already written to the log", "About one second", "Everything since the last snapshot"], "The operating system still has the data. You only risk that one second when the power fails."],
      ["snapshots", "Why is a snapshot written to a second file and then renamed?", ["So that a crash never leaves you without a complete file", "Because it is faster", "To keep two versions"], "A rename happens in one step, so the name always points to a complete file."],
      ["replication", "The master says OK. Do the replicas have the write?", ["Not necessarily", "Yes, all of them", "Yes, at least one"], "The master doesn't wait for them. A client that cares can ask with WAIT."],
      ["access", "Where should the check for the login be?", ["In one place, before any command", "At the start of every command", "Only in commands that write"], "If every command had to do its own check, you'd forget one sooner or later."],
    ];
    let right = 0, answered = 0;
    const score = readout();
    const show = () => score.say(answered < all.length ? `<b>${right} right</b> of ${answered} answered. ${all.length - answered} to go.`
      : `<b>${right} of ${all.length}.</b> ${right === all.length ? "You really do know how it works. Now try drawing it from memory." : "Have another look at the chapters you got wrong, and try again tomorrow."}`);
    body.append(...all.map(([page, question, answers, why], n) => {
      const order = answers.map((_, i) => (i + n) % answers.length), result = el("p", { class: "why", hidden: true, role: "status" });
      const options = order.map((k) => el("button", { type: "button", class: "opt", onclick: () => {
        answered++;
        if (!k) right++;
        options.forEach((o, i) => { o.disabled = true; if (!order[i]) o.classList.add("right"); });
        if (k) options[order.indexOf(k)].classList.add("wrong");
        result.hidden = false;
        result.innerHTML = `<b>${k ? "Not quite." : "Right."}</b> ${why} <a href="${page}.html">Chapter ${n + 1}</a>`;
        show();
      } }, answers[k]));
      return el("fieldset", {}, el("legend", {}, `${n + 1}. ${question}`), el("div", {}, options), result);
    }), score);
    show();
  };

  start();
})();
