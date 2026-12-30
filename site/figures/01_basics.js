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
