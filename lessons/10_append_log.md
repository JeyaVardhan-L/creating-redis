# 10. Survive a crash

Write down every change, so your data is still there after a restart.

Somebody trips over a cable. The computer goes dark, and everything your server had in memory goes with it: the logins, the queue, the board. The first thing they ask at Nightowl is why nobody wrote any of it down.

Fair question. Let's keep a diary. Whenever a command changes something, you add that command to the end of a file, and when the server starts, it reads the file from the top and runs everything again. Redis calls it the *append-only file*, or AOF.

You've already built most of this without knowing it. The commands go into the file as RESP, and `take_command` from chapter 1 can read them back out.

## Three places a write can be

You'd think that once you've written something to a file, it's safe. It isn't quite. The operating system keeps the data in its own memory for a while and puts it on the disk when it gets around to it. You can force it to do that right now with `fsync`, but it's slow.

[Figure: What survives?](https://jeyavardhan-l.github.io/creating-redis/append-log.html#crash) Send some writes, then crash the program or cut the power. Try it with each of the three fsync settings.

If only your program crashes, the operating system still has the data, so you lose nothing. If the power goes out, you lose whatever hadn't reached the disk. Redis leaves it to you how much of that risk to take:

| `--appendfsync` | When it syncs | A power cut can cost |
|---|---|---|
| `always` | After every write | Almost nothing, and every write is slow |
| `everysec` | Once a second | About one second of writes |
| `no` | When the system likes | Everything since then |

The default is `everysec`, and most people should leave it that way.

## Write down what happened

You can't always log a command the way the client sent it, because some commands would do something different if you ran them again tomorrow:

| The client sent | Write this |
|---|---|
| `SET k v EX 10` | `SET k v PXAT` and a clock time |
| `XADD s * a 1` | `XADD s` with the ID that was chosen |
| `BLPOP q 0` | `LPOP q`, when it got an item |
| `SET k v NX`, and it did nothing | Nothing |
| A key expired | `DEL k` |

And that's what all those `log_as` lines were for. You've been leaving notes since chapter 2, and now somebody finally reads them.

## Step 1: notice a change

The store sets `changed` whenever something changes. So clear it before each command and look at it afterwards. If something did change, pass on the command, or its `log_as` version if there is one. You could also keep a list of commands that write, but then you'd be logging every write that ended up doing nothing.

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

A client that was waiting gets its item somewhere outside of `call`, so that needs recording too:

```python replace server.py Server.serve_waiting
    def serve_waiting(self):
        while self.touched:
            key = self.touched.pop(0)
            for connection in list(self.waiting.get(key, [])):
                reply = self.record(None, connection.wait.attempt)
                if reply is not None and not isinstance(reply, ReplyError):
                    connection.end_wait(reply)
```

And when a key dies of old age, it leaves a `DEL` behind:

```python extend server.py Server.key_expired
        self.propagate([b"DEL", key])
```

## Step 2: transactions stay whole

If the server crashes in the middle of writing a transaction, you don't want half of it back after the restart. So collect all its changes first, and then write them out between `MULTI` and `EXEC`.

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

Redis keeps its log in a folder, next to a small text file called a *manifest* that lists which log files are in use. Yours only ever lists one:

```
appendonlydir/
  appendonly.aof.manifest        file appendonly.aof.1.incr.aof seq 1 type i
  appendonly.aof.1.incr.aof      the commands
```

The crash can also hit while the log itself is being written, and then the file ends with half a command. When you load it, stop after the last command that's complete and isn't part of an unfinished transaction, and cut off whatever comes after that.

[Figure: A torn ending](https://jeyavardhan-l.github.io/creating-redis/append-log.html#torn) Drag the slider to the point where the power went out and see how much is kept.

> **Trap.** Make sure you really cut the file. If you just skip the broken piece while reading, your next write lands right behind it, and then the server can't read that one either.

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

`replay` sends everything through the normal `dispatch`. `MULTI` queues as it always does, and a transaction that never got its `EXEC` never runs.

## Step 4: time stands still while loading

This one's sneaky. Say the log contains `SET n 1 PXAT <noon>` followed by `INCR n`, and you restart the server after lunch. If deadlines counted during the replay, `n` would die before the `INCR`, and then `INCR` would create a brand new `n` with no deadline at all. You'd have brought a dead key back to life.

So ignore deadlines while loading. If a key did expire while the server was running, its `DEL` is in the log anyway. When you're done loading, the clock counts again.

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

Load everything before you start listening. Otherwise the first clients would see a store that's only half full.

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

Clients can look up these settings with `CONFIG GET`:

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

Start the server with a log this time:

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

Now stop the server with Ctrl+C, start it again with the same command, and ask for `stock`. It's still there. Have a look at the file in `workspace/appendonlydir` with a text editor, too. You'll be able to read every word of it.

```
python check.py 10
```

For this chapter, the checker kills your server without any warning and then starts it again.

## Say it out loud

**In:** Redis replied OK to a write, and then the power failed. Is the write safe?

**Out:** It depends on `appendfsync`. With `always`, the log is forced onto the disk after every write, so it's safe. With `everysec`, the default, you might lose the last second or so. With `no`, it's up to the operating system. If only the Redis process crashes and the machine stays up, you don't lose anything with any of them, because the system already has the data.

## Test yourself

<details><summary>Why log a command after running it, and not before?</summary>

Because you don't know enough before. Only afterwards can you tell whether it changed anything, which ID was picked and who got the item.
</details>

<details><summary>One counter goes up all day long. How big does the log get?</summary>

It gets an entry for every single change, even though all you need is the last number. Redis rewrites its log every now and then for that reason: it saves the data as it is now as a new starting point, and begins an empty log behind it. The finished server in `reference/` can do that too, with `BGREWRITEAOF`.
</details>

<details><summary>Why is nothing logged while the log is being replayed?</summary>

Those commands are already in the file. If you logged them again, the file would double in size every time you started the server.
</details>
