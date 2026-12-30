  /* ---------- chapter 8 ---------- */

  const stock = (n) => `<small>stock</small><div class="big">${n}</div>`;
  figures.watch = (body) => play(body, {
    names: ["Without WATCH", "With WATCH"],
    boxes: { a: { title: "Ana's request", body: "<small>wants one ticket</small>" }, r: { title: "Redis", body: stock(1) }, b: { title: "Bo's request", body: "<small>wants one ticket</small>" } },
    wires: [["a", "r"], ["b", "r"]],
    wide: { columns: "1fr 1fr 1fr", areas: ["a r b"], gap: "30px 120px" },
    narrow: { columns: "1fr 1fr", areas: ["a b", "r r"], gap: "48px 16px" },
    scripts: [[
      { say: "One ticket is left. Ana and Bo press Buy in the same second." },
      { go: [["a", "r", "GET stock"], ["r", "a", "1"]], set: { a: "<small>saw 1 ticket</small>" }, on: ["a"], say: "Ana's request looks first. One ticket is there, so it may sell." },
      { go: [["b", "r", "GET stock"], ["r", "b", "1"]], set: { b: "<small>saw 1 ticket</small>" }, on: ["b"], say: "Bo's request looks as well, and sees the same ticket." },
      { go: [["a", "r", "DECR stock"], ["r", "a", "0"]], set: { a: "<small>sold a ticket</small>", r: stock(0) }, on: ["a", "r"], say: "Ana gets the ticket. The stock is now 0." },
      { go: [["b", "r", "DECR stock"], ["r", "b", "-1"]], set: { b: "<small>sold a ticket</small>", r: stock(-1) }, bad: ["b", "r"], say: '<span class="bad">Sold twice.</span> Bo\'s request acted on something that was no longer true, and nobody told it.' },
    ], [
      { say: "The same second, the same ticket. This time both requests watch the key before they look." },
      { go: [["a", "r", "WATCH stock"], ["a", "r", "GET stock"], ["r", "a", "1"]], set: { a: "<small>saw 1 ticket<br>watching stock</small>" }, on: ["a"], say: "Ana's request says \"tell me if this changes\", and then reads." },
      { go: [["b", "r", "WATCH stock"], ["b", "r", "GET stock"], ["r", "b", "1"]], set: { b: "<small>saw 1 ticket<br>watching stock</small>" }, on: ["b"], say: "Bo's request does the same. Two clients may watch one key." },
      { go: [["a", "r", "MULTI, DECR, EXEC"], ["r", "a", "0"]], set: { a: "<small>sold a ticket</small>", r: stock(0), b: "<small>saw 1 ticket<br><b>marked: stock changed</b></small>" }, on: ["a", "r"], say: "Ana's transaction runs. The key changed, so the server puts a mark on everybody else who is watching it." },
      { go: [["b", "r", "MULTI, DECR, EXEC"], ["r", "b", "(nothing)"]], set: { b: "<small>EXEC did nothing</small>" }, on: ["b"], say: "Bo's EXEC sees the mark and runs nothing. The stock is untouched." },
      { go: [["b", "r", "GET stock"], ["r", "b", "0"]], set: { b: "<small>shows \"sold out\"</small>" }, on: ["b"], say: '<span class="good">One ticket, one buyer.</span> Bo\'s request starts over, reads 0 and says "sold out".' },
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
      say.say(on.has(id) ? `Page ${i + 1} is listening now. It will hear the next message, but nothing that was sent before.` : `Page ${i + 1} has stopped listening. The server crosses it off.`);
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
      say.say(`<span class="tag">PUBLISH seats &quot;${text}&quot;</span>` + (to.length ? `replies <b>${to.length}</b>: that many clients were listening. The server has already forgotten the message.` : "replies <b>0</b>. Nobody was listening, so the message is gone for good."));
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
    say.say("Two open pages are listening to the channel. Click a page to let it join or leave.");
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
      say.say(now ? `Write ${written} is on the disk before the client hears OK. That is safe, and slow.` : `Write ${written} is with the operating system, and the client has its OK. It is not on the disk yet.`);
      await board.fly("p", "o", `write ${written}`, { ms: 450 });
      if (now) board.fly("o", "d", "fsync", { ms: 450 });
    }, "main");
    const second = btn("One second passes", () => {
      if (rule === 2) say.say("Nothing happens. With this setting the system decides, and it may take half a minute.");
      else {
        const news = written - disk;
        disk = written;
        draw();
        if (news) board.fly("o", "d", "fsync", { ms: 450 });
        say.say(news ? "The server calls fsync, and everything so far is on the disk." : "Nothing new to sync.");
      }
    });
    const crash = btn("Crash the program", () => { down = "program"; draw(); say.say(`<span class="good">All ${written} writes survive.</span> The program is gone, but the operating system still has the data and will put it on the disk.`); });
    const power = btn("Cut the power", () => { down = "power"; draw(); say.say(written === disk ? `<span class="good">All ${written} writes survive.</span> They were on the disk.` : `<span class="bad">${written - disk} of ${written} writes ${written - disk === 1 ? "is" : "are"} lost.</span> Only what was on the disk is still there.`); });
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
    function reset() { written = disk = 0; down = ""; draw(); say.say("Press Write a few times. Each write goes from left to right."); }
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
      say.say(at === total ? "Everything was written. Nothing has to be cut."
        : !lost ? "The log ends exactly after a complete command. Nothing has to be cut."
        : open ? `<b>Cut ${lost} bytes.</b> The transaction was opened with MULTI, and its EXEC never arrived. None of it may run, not even the complete commands inside it.`
        : `<b>Cut ${lost} byte${lost === 1 ? "" : "s"}.</b> The last command, ${esc(half ? half[0].slice(0, -1) : "")}, is only half there.`);
    }
    body.append(slider("Power fails after", 0, total, at, (v) => { at = v; draw(); }, (v) => `${v} bytes`), row,
      el("div", { class: "controls key" }, cell("", "wash"), label("kept"), cell("", "bad"), label("cut off"), cell("", "ghost"), label("never written")), say);
    draw();
  };

  /* ---------- chapter 11 ---------- */

  figures.rdbfile = (body) => {
    const parts = [
      ["REDIS0011", "The first nine bytes say what this file is, and which version of the format it uses. They spell REDIS0011."],
      [[0xfe, 0], "FE announces a database, and 00 is its number. Redis can have sixteen. You use only the first."],
      [[0], "Now a key follows. 00 says that its value will be a string. A list would be 01, a sorted set 05."],
      [[5], "The length of the key: 5 bytes. It is below 64, so one byte is enough."],
      ["fruit", "The key itself, exactly 5 bytes. No end mark is needed."],
      [[4], "The length of the value: 4 bytes."],
      ["plum", "The value. After it the reader expects the next key, or the end."],
      [[0xff], "FF means the end."],
      [[0, 0, 0, 0, 0, 0, 0, 0], "Eight bytes for a checksum. All zeros means there is none, and that is allowed."],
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
      say.say(bytes.length === 1 ? `<b>1 byte.</b> The first two bits are 00: the other six hold the length, here ${text}.`
        : bytes.length === 2 ? `<b>2 bytes.</b> The first two bits are 01: the other fourteen hold the length, here ${text}.`
        : `<b>5 bytes.</b> The first two bits are 10: ignore the rest of this byte, the next four bytes hold the length, here ${text}.`);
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
      { say: "The replica has just been started. It knows the address of its master and nothing else." },
      { go: [["r", "m", "PING"], ["m", "r", "PONG"]], on: ["r"], say: "<b>Are you there?</b> A plain PING shows that the connection works and that the other side speaks RESP." },
      { go: [["r", "m", "REPLCONF listening-port 6380"], ["m", "r", "OK"]], on: ["m"], say: "<b>This is me.</b> The replica says on which port it can be reached itself." },
      { go: [["r", "m", "REPLCONF capa psync2"], ["m", "r", "OK"]], on: ["m"], say: "<b>This is what I can do.</b> Newer versions can talk to older ones this way." },
      { go: [["r", "m", "PSYNC ? -1"], ["m", "r", "+FULLRESYNC 8f2c... 0"]], set: { r: "<small>empty, offset 0</small>" }, on: ["r"], say: "<b>Give me everything.</b> The question mark means \"I do not know you yet\", and -1 means \"I have no data\". The master answers with its ID and its offset." },
      { go: [["m", "r", "snapshot"]], set: { r: "<small>stock = 12<br>offset 0</small>", m: "<small>stock = 12<br>1 replica on the list</small>" }, on: ["r", "m"], say: "<b>Here is the picture.</b> In the same step the master puts the replica on its list, so no write can fall in between." },
      { go: [["m", "r", "SET stock 11"]], set: { m: "<small>stock = 11<br>1 replica on the list</small>", r: "<small>stock = 11<br>offset 33</small>" }, on: ["r", "m"], say: "<b>And now every change.</b> The replica runs it and does not reply. This goes on until the connection breaks." },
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
      say.say(`The client already has its OK. The change is still on its way to the replicas.`);
      draw();
      for (const id of ["r1", "r2"]) board.fly("m", id, "SET", { ms: id === "r2" && slow ? 3500 : 600, down: "narrow", always: true }).then(() => { copies[id] = Math.max(copies[id], goal); draw(); });
    }, "main");
    const ask = btn("WAIT 2 1000", async () => {
      waiting = true;
      draw();
      say.say("The client waits. It wants to hear from two replicas, and gives them one second.");
      const goal = master.offset, end = performance.now() + 1000, count = () => Object.values(copies).filter((c) => c >= goal).length;
      while (count() < 2 && performance.now() < end) await sleep(50);
      const n = count();
      waiting = false;
      draw();
      say.say(`<span class="tag">WAIT 2 1000</span>` + (n === 2 ? 'replies <b>2</b>. <span class="good">Both replicas have the last write.</span>' : `replies <b>${n}</b>. The second is over, and only ${n} replica${n === 1 ? " has" : "s have"} it. The write itself still stands.`));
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
    say.say("All three have the same number, so the copies are up to date. Press Write.");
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
        if (problem) return say.say(`<span class="bad">Stopped at door ${i + 1}.</span> The command never runs, so it cannot do any harm.<small class="err">(error) ${esc(problem)}</small>`);
      }
      say.say(`<span class="good">All doors passed.</span> The command runs${w[0] === "AUTH" ? ", and the password is checked there" : ""}.`);
    }
    body.append(controls(label("Who"), choice(who, (i) => { person = i; go(); })), controls(label("Sends"), choice(what, (i) => { words = i; go(); })), el("ol", { class: "doors" }, list), say, controls(btn("Once more", go)));
    go();
  };
