# 10. Survive a crash

Write down every change, so that the data comes back after a restart.

Someone trips over a cable. The computer goes dark, and with it goes every value in memory: the sessions, the queue, the board. Nightowl's first question afterwards is "why was none of this written down?"

So keep a diary. After every command that changes something, add that command to the end of a file. When the server starts, it reads the file from the top and runs the commands again. This file is called the *append-only file*, or AOF.

You already have most of the parts. The commands are written in RESP, and `take_command` from chapter 1 can read them back.

## Three places a write can be

"Written to a file" is less certain than it sounds. The operating system first keeps the data in its own memory and puts it on the disk a little later. To force it onto the disk at once there is `fsync`, and that is slow.

[Figure: What survives?](https://jeyavardhan-l.github.io/creating-redis/append-log.html#crash) Send some writes, then crash the program or cut the power. Compare the three settings for fsync.

If only your program crashes, the operating system still has the data, and nothing is lost. If the power fails, whatever was not on the disk yet is gone. Redis lets the user choose:

| `--appendfsync` | When it syncs | A power cut can cost |
|---|---|---|
| `always` | After every write | Almost nothing, and every write is slow |
| `everysec` | Once a second | About one second of writes |
| `no` | When the system likes | Everything since then |

`everysec` is the default, and it is what most people want.

## Write what happened, not what was asked

Some commands would mean something else if you ran them again tomorrow:

| The client sent | Write this |
|---|---|
| `SET k v EX 10` | `SET k v PXAT` and a clock time |
| `XADD s * a 1` | `XADD s` with the ID that was chosen |
| `BLPOP q 0` | `LPOP q`, when it got an item |
| `SET k v NX`, and it did nothing | Nothing |
| A key expired | `DEL k` |

That explains the `log_as` lines you have been writing since chapter 2. Now something reads them.

## Step 1: notice a change

The store sets `changed` on every change. Before a command, clear it. Afterwards, look at it. If something changed, pass the command on, or its `log_as` version. This is safer than a list of "commands that write", because a write that did nothing is left out too.

```python replace server.py Server.call
    def call(self, session, command, words):
        return self.record(
            words, lambda: command.function(self, session, *words[1:]))

    def record(self, words, action):
        """Do something. If it changed the data, pass that on."""
        self.changed, self.log_as = False, None
        try:
            reply = action()
        except ReplyError as error:
            reply = error
        if self.changed:
            self.changed = False
            self.propagate(self.log_as or words)
        return reply

    def propagate(self, words):
        """One change, for everyone who keeps a copy of the data."""
        if self.loading:
            return                  # it came from the file
        if self.batch is not None:
            self.batch.append(words)
            return
        data = encode_command(words)
        if self.log:
            self.log.append(data)
```

```python extend server.py Server.__init__
        self.log = None             # the append-only file
        self.loading = False        # reading data from disk
        self.batch = None           # changes made by a transaction
```

```python imports server.py
from resp import encode_command
```

```python add resp.py
def encode_command(words):
    """A command as a client would send it."""
    return encode([word if isinstance(word, bytes) else str(word).encode()
                   for word in words])
```

A client that was waiting gets its item outside of `call`, so that has to be recorded as well:

```python replace server.py Server.serve_waiting
    def serve_waiting(self):
        while self.touched:
            key = self.touched.pop(0)
            for connection in list(self.waiting.get(key, [])):
                reply = self.record(None, connection.wait.attempt)
                if reply is not None and not isinstance(reply, ReplyError):
                    connection.end_wait(reply)
```

And a key that dies of old age leaves a `DEL`:

```python extend server.py Server.key_expired
        self.propagate([b"DEL", key])
```

## Step 2: transactions stay whole

A crash in the middle of a transaction must not bring back half of it. Collect its changes first, then write them between `MULTI` and `EXEC`.

```python replace server.py Server.run_queue
    def run_queue(self, session, queue):
        """No other client can get in: this never goes back to the loop."""
        self.batch, replies = [], []
        for command, words in queue:
            reply = self.call(session, command, words)
            if isinstance(reply, Wait):     # nothing may wait in here
                reply = reply.give_up()
            replies.append(reply)
        batch, self.batch = self.batch, None
        if len(batch) > 1:
            batch = [[b"MULTI"], *batch, [b"EXEC"]]
        for words in batch:
            self.propagate(words)
        return replies
```

## Step 3: the file

Redis keeps its log in a folder with a *manifest*, a small text file that names the log files in use. Yours names one:

```
appendonlydir/
  appendonly.aof.manifest        file appendonly.aof.1.incr.aof seq 1 type i
  appendonly.aof.1.incr.aof      the commands
```

A crash can also leave half a command at the end of the log, because the write itself was cut short. When you load the file, stop after the last command that is complete and not inside an open transaction. Then cut the rest off.

[Figure: A torn ending](https://jeyavardhan-l.github.io/creating-redis/append-log.html#torn) Drag the slider to the place where the power went out, and see what is kept.

> **Trap.** Do cut the file. If you only skip the broken piece, your next write lands right behind it and makes the whole end unreadable.

```python new aof.py
"""The append-only file: every change, in order."""
import os
import time
from pathlib import Path

from resp import take_command


class AppendLog:
    def __init__(self, options):
        self.folder = Path(options.dir) / options.appenddirname
        self.name = options.appendfilename
        self.policy = options.appendfsync
        self.unsynced = False
        self.last_sync = time.monotonic()

    def open(self, server, session):
        """Replay what is there, then get ready to add to it."""
        self.folder.mkdir(parents=True, exist_ok=True)
        manifest = self.folder / f"{self.name}.manifest"
        if not manifest.exists():
            first = f"{self.name}.1.incr.aof"
            (self.folder / first).touch()
            manifest.write_text(f"file {first} seq 1 type i\n")
        for name in read_manifest(manifest):
            replay(self.folder / name, server, session)
        # No buffer of our own: a crash would lose what is in it.
        self.file = open(self.folder / name, "ab", buffering=0)

    def append(self, data):
        self.file.write(data)
        self.unsynced = True
        if self.policy == "always":
            self.sync()

    def sync(self):
        os.fsync(self.file.fileno())
        self.unsynced = False
        self.last_sync = time.monotonic()

    def tick(self):
        """Called several times a second."""
        if self.policy == "everysec" and self.unsynced:
            if time.monotonic() - self.last_sync >= 1:
                self.sync()


def read_manifest(path):
    """The names of the logs, oldest first."""
    names = []
    for line in path.read_text().splitlines():
        words = line.split()
        entry = dict(zip(words[::2], words[1::2]))
        if entry["type"] != "i":
            raise SystemExit("This log starts from a snapshot, "
                             "which this server cannot read.")
        names.append(Path(entry["file"]).name)
    return names


def replay(path, server, session):
    data = path.read_bytes()
    at = good = 0
    while (found := take_command(data, at)) is not None:
        words, at = found
        server.dispatch(session, words)
        if session.queue is None:   # not inside a transaction
            good = at
    if good < len(data):
        print(f"Dropping {len(data) - good} bytes of an unfinished write")
        os.truncate(path, good)
```

`replay` uses the normal `dispatch`. So `MULTI` queues as usual, and an unfinished transaction never runs.

## Step 4: time stands still while loading

Imagine this log: `SET n 1 PXAT <noon>`, then `INCR n`. You restart after noon. If deadlines counted during the replay, `n` would die before the `INCR`, and `INCR` would create a new `n` without a deadline. A dead key would come back to life.

So ignore deadlines while loading. If a key had expired while the server was running, the log contains its `DEL`. Afterwards, the clock counts again.

```python extend store.py Store.__init__
        self.ignore_deadlines = False
```

```python replace store.py Store.is_expired
    def is_expired(self, key):
        if self.ignore_deadlines:
            return False
        deadline = self.deadlines.get(key)
        return deadline is not None and deadline <= now_ms()
```

## Step 5: connect it

Load before you listen, so that no client sees a half-filled server.

```python inside server.py Server
    def load(self):
        """Fill the store from disk."""
        self.loading = self.store.ignore_deadlines = True
        if self.options.appendonly == "yes":
            log = AppendLog(self.options)
            log.open(self, Session())
            self.log = log
        self.loading = self.store.ignore_deadlines = False
```

```python imports server.py
from aof import AppendLog
```

```python replace server.py Server.serve
    async def serve(self):
        self.load()
        loop = asyncio.get_running_loop()
        listener = await loop.create_server(
            lambda: Connection(self), "127.0.0.1", self.options.port)
        print(f"Ready on port {self.options.port}", flush=True)
        self.tasks = [asyncio.create_task(self.housekeeping())]
        await listener.serve_forever()
```

```python replace server.py Server.housekeeping
    async def housekeeping(self):
        while True:
            await asyncio.sleep(0.1)
            self.store.sweep()
            if self.log:
                self.log.tick()
```

```python extend main.py add_options
    parser.add_argument("--appendonly", choices=["yes", "no"], default="no")
    parser.add_argument("--appenddirname", default="appendonlydir")
    parser.add_argument("--appendfilename", default="appendonly.aof")
    parser.add_argument("--appendfsync", default="everysec",
                        choices=["always", "everysec", "no"])
```

Clients can ask for these settings with `CONFIG GET`:

```python add basic.py
VISIBLE = {"port", "dir", "dbfilename", "appendonly", "appenddirname",
           "appendfilename", "appendfsync"}


@command("CONFIG", 2, MANY)
def config(server, session, action, *names):
    if action.upper() != b"GET":
        raise ReplyError("ERR only CONFIG GET is supported")
    reply = []
    for name in names:
        text = name.decode("latin-1").lower()
        if text in VISIBLE:
            reply += [name, str(getattr(server.options, text, ""))]
    return reply
```

```python imports basic.py
from resp import ReplyError
```

## See it work

This time start the server with a log:

```
python workspace/main.py --appendonly yes --dir workspace
```

```
python talk.py
6379> SET stock 12
OK
6379> DECR stock
(number) 11
```

Now stop the server with Ctrl+C, start it again with the same command, and ask for `stock`. Then open the file in `workspace/appendonlydir` with a text editor. You can read every word of it.

```
python check.py 10
```

The checker kills your server without warning and starts it again.

## Say it out loud

**In:** Redis replied OK to a write, and then the power failed. Is the write safe?

**Out:** It depends on `appendfsync`. With `always` the log is forced onto the disk after each write, so it is safe. With `everysec`, the default, the last second or so may be lost. With `no`, the operating system decides. If only the Redis process crashes, nothing is lost in any of these cases, because the system already has the data.

## Test yourself

<details><summary>Why log a command after running it, and not before?</summary>

Only afterwards do you know whether it changed anything, which ID was chosen and who got the item.
</details>

<details><summary>One counter goes up all day. How long does the log get?</summary>

As long as the number of changes. Redis therefore rewrites its log from time to time: it saves the current data as a new starting point and begins an empty log behind it. The finished server in `reference/` does that with `BGREWRITEAOF`.
</details>

<details><summary>Why is nothing logged while the log is being replayed?</summary>

The commands are already in the file. Logging them again would double it at every start.
</details>
