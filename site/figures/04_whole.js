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
      { say: "A client wants to store a number for one minute: <b>SET stock 12 EX 60</b>." },
      { go: [["client", "conn", "SET stock 12 EX 60"]], on: ["conn"], say: "The bytes arrive, perhaps in pieces. They wait in the buffer until a whole command is there. <code>Connection.pump</code>" },
      { go: [["conn", "doors", "SET ..."]], on: ["doors"], say: "Does the command exist? Is this client logged in? May this server write? Any \"no\" ends the trip here. <code>Server.refuse</code>" },
      { go: [["doors", "command", "SET ..."]], on: ["command"], say: "The command turns \"60 seconds\" into a clock time, because that means the same tomorrow. <code>set_value</code>" },
      { go: [["command", "store", "stock = 12"]], on: ["store"], say: "The store keeps the value and its deadline. It is the only door to the data. <code>Store.put</code>" },
      { go: [["store", "hub", "changed!"]], on: ["hub", "store"], say: "The store rings its bell. Whoever cares about changes hears it from this one place. <code>Server.key_changed</code>" },
      { go: [["hub", "notes", "stock", { down: true }]], on: ["notes"], say: "Clients that watch this key get a mark. If somebody was waiting for it, they are served next. <code>Server.mark_watchers</code>" },
      { go: [["hub", "log", "SET ... PXAT", { down: true }], ["hub", "copy", "SET ... PXAT", { down: true }]], on: ["log", "copy"], say: "The change goes into the log and to every replica, with the clock time in it. <code>Server.propagate</code>" },
      { go: [["conn", "client", "OK"]], on: ["client", "conn"], say: '<span class="good">The client gets its OK.</span> Only now does the next client have a turn. <code>Connection.send</code>' },
    ]],
  });

  figures.story = (body) => {
    const steps = [
      ["", "One program, one dictionary", "It works well, as long as only this program needs the data.", {}],
      ["protocol", "Other programs cannot reach it", "Give it a network connection, and a language in which every message says how long it is.", { show: ["client", "conn"] }],
      ["strings", "Nothing ever goes away", "Give keys a deadline, and check it whenever somebody asks.", { value: "deadlines" }],
      ["lists", "Workers keep asking \"anything new?\"", "Add lists. A worker that finds nothing leaves a note and is called when something comes.", { value: "lists", note: "who waits", show: ["notes"] }],
      ["sorted-sets", "The top ten is sorted again and again", "Keep the names in order all the time, and a dictionary beside it to find their scores.", { value: "sorted sets" }],
      ["geo", "\"Near me\" needs two numbers", "Fold longitude and latitude into one number. The sorted set does the rest.", { value: "places" }],
      ["bits", "A million names to count visitors", "Give each visitor one bit.", { value: "bits" }],
      ["streams", "Three programs need the same event", "Keep events in a log that nobody empties. Each reader remembers its own place.", { value: "streams" }],
      ["transactions", "Two people buy the last ticket", "Run several commands without a gap, and note who has looked at which key.", { note: "who watches" }],
      ["pubsub", "Pages keep asking for the seat count", "Let the server speak first. Keep a list of who listens to what.", { note: "who listens" }],
      ["append-log", "Someone pulls the plug", "Write every change into a file, and read it again at the start.", { show: ["log"] }],
      ["snapshots", "Reading the diary takes forever", "Take a picture of everything as it is now.", { show: ["snap"] }],
      ["replication", "The whole computer breaks", "Send every change to a second server.", { show: ["copy"] }],
      ["access", "A stranger sends FLUSHALL", "Put one door before everything, and ask for a password.", { show: ["door"] }],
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
      ["protocol", "A client sends one command. How many reads does your server need to get it?", ["One or more. You cannot know", "Exactly one", "One for each word"], "TCP keeps the order of bytes, and it knows nothing about messages. That is why there is a buffer."],
      ["strings", "A key expired a minute ago, and nobody has asked for it. Where is it?", ["Perhaps still in memory, but nobody can see it", "Certainly deleted", "In a list of expired keys"], "Every access checks the deadline first. The background cleaner frees the memory some time later."],
      ["lists", "Two workers wait with BLPOP, and one job is pushed. Who gets it?", ["The worker that has waited longest", "Both of them", "Whoever asks again first"], "The notes are kept in order. One item goes to one client, and the other keeps waiting."],
      ["sorted-sets", "Why does a sorted set also keep a dictionary?", ["To find the score of a name at once", "As a safety copy", "To save memory"], "With the old score from the dictionary, the old pair in the sorted list can be found by halving."],
      ["geo", "Two venues are ten metres apart. Are their geohash numbers close?", ["Usually, but not at the border of a large square", "Always", "Never"], "That is why a search also reads the neighbouring squares and then measures the real distance."],
      ["bits", "Who came on Monday and on Tuesday? Which operation tells you?", ["AND", "OR", "XOR"], "AND keeps a 1 only where both days have one."],
      ["streams", "A reader uses $ in every XREAD call. What goes wrong?", ["It misses entries that arrive between two calls", "It reads everything twice", "Nothing"], "$ means \"after the last entry right now\". Use it once, then continue from the last ID you received."],
      ["transactions", "The third of five commands in a transaction fails while running. And the other four?", ["They all run and stay done", "They are undone", "Only the first two run"], "Redis has no rollback. The error is one of the five results."],
      ["pubsub", "A browser connects one second after a message was published. Does it get the message?", ["No, it is gone", "Yes, on connecting", "Yes, if it asks for it"], "Pub/sub stores nothing. If messages must not be lost, use a stream."],
      ["append-log", "The Redis process crashes, and the computer keeps running. What is lost with everysec?", ["Nothing that was already written to the log", "About one second", "Everything since the last snapshot"], "The operating system still has the data. The one second is the risk when the power fails."],
      ["snapshots", "Why is a snapshot written to a second file and then renamed?", ["So that a crash never leaves you without a complete file", "Because it is faster", "To keep two versions"], "The rename happens in one step. The name always points to a complete file."],
      ["replication", "The master says OK. Do the replicas have the write?", ["Not necessarily", "Yes, all of them", "Yes, at least one"], "The master does not wait for them. A client that cares can ask with WAIT."],
      ["access", "Where should the check for the login be?", ["In one place, before any command", "At the start of every command", "Only in commands that write"], "If it were in every command, one of them would be forgotten sooner or later."],
    ];
    let right = 0, answered = 0;
    const score = readout();
    const show = () => score.say(answered < all.length ? `<b>${right} right</b> of ${answered} answered. ${all.length - answered} to go.`
      : `<b>${right} of ${all.length}.</b> ${right === all.length ? "You know how it works. Now draw it from memory." : "Read the chapters behind your wrong answers again, then come back tomorrow."}`);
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
