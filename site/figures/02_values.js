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
