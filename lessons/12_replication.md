# 12. A second server

Keep a copy on another machine that follows every change.

The log saves your data from a crash, but Nightowl is still offline until someone gets up and restarts the machine. And if the disk itself dies, the log dies with it. So they'd like a second server that already has everything.

The first server is the *master*, and it takes all the writes. The second is a *replica*. It copies whatever the master does, and clients can read from it.

## Snapshot first, then every change

You've already built both halves of this. A new replica gets a snapshot, the one from chapter 11, which brings it up to date. After that it gets every change, in exactly the form that goes into the log.

[Figure: How a replica joins](https://jeyavardhan-l.github.io/creating-redis/replication.html#handshake) Step through the conversation. The replica speaks first, and the last step goes on forever.

There's one spot where you have to be careful. Suppose a write comes in after you've taken the picture but before the replica is on your list. The replica would never hear about it. Luckily, with one thread this is easy to prevent: do both in the same step, and there's no room for anything in between.

Also, the end of the snapshot and the first few changes often arrive in the same read. So the replica uses a single buffer for the whole conversation, the same way you did in chapter 1.

## How far behind is it?

Both sides count the bytes of the changes. The master counts what it has sent, and the replica counts what it has carried out. That count is called the *offset*, and when the two match, the copy is up to date.

[Figure: Who has my write?](https://jeyavardhan-l.github.io/creating-redis/replication.html#offsets) Write something and watch the two replicas catch up. Then slow one of them down and use WAIT to ask how many have the last write.

The master says `OK` as soon as it has the write itself, without waiting for its replicas. That keeps it fast, but if it dies a moment later, the write might be lost. A client that cares can send `WAIT`, which asks how many replicas have the write and gives them a little time to confirm it.

## Step 1: the master's side

```python new replication.py
"""Copies on other machines."""
import asyncio

import rdb
from commands import MANY, check, command
from resp import (NO_REPLY, OK, ReplyError, encode_command, take_command)
from values import whole_number
from waiting import Wait

ACKS = object()                     # WAIT waits for this "key"
NOT_IN_MULTI = {"PSYNC", "REPLCONF"}


@check
def only_the_master_writes(server, session, name, command):
    if command.writes and server.master:
        return "READONLY You can't write against a read only replica."
    if session.queue is not None and name in NOT_IN_MULTI:
        return f"ERR {name} is not allowed inside a transaction"


@command("REPLCONF", 2, MANY)
def replconf(server, session, option, value, *more):
    if option.upper() == b"ACK":
        session.connection.acked = whole_number(value)
        server.touched.append(ACKS)
        return NO_REPLY
    return OK


@command("PSYNC", 2)
def psync(server, session, known_id, known_offset):
    if server.master:
        raise ReplyError("ERR a replica cannot have replicas here")
    # Picture and list in one step. No write can slip in between.
    picture = rdb.dump(server.store)
    head = (f"+FULLRESYNC {server.repl_id} {server.offset}\r\n"
            f"${len(picture)}\r\n")
    session.connection.transport.write(head.encode() + picture)
    if session.connection not in server.replicas:
        server.replicas.append(session.connection)
    return NO_REPLY


@command("WAIT", 2)
def wait(server, session, wanted, milliseconds):
    if server.master:
        raise ReplyError("ERR WAIT cannot be used with replica instances.")
    wanted, milliseconds = whole_number(wanted), whole_number(milliseconds)
    if milliseconds < 0:
        raise ReplyError("ERR timeout is negative")
    target = server.last_write

    def count():
        return sum(replica.acked >= target for replica in server.replicas)

    if count() >= wanted:
        return count()
    server.feed_replicas(encode_command([b"REPLCONF", b"GETACK", b"*"]))
    return Wait([ACKS], lambda: count() if count() >= wanted else None,
                milliseconds / 1000, count)
```

`WAIT` uses the same `Wait` as `BLPOP`. The key it waits for is a private object that no client could ever name, and every `ACK` from a replica touches it.

The picture goes out with its length in front, like any other value, except that there's no `\r\n` at the end. That's just how Redis does it, and it's easy to trip over.

In the server, `propagate` now has someone else to tell:

```python extend server.py Server.__init__
        self.master = None          # (host, port), if this is a replica
        if options.replicaof:
            host, port = options.replicaof.split()
            self.master = host, int(port)
            self.store.keep_expired = True
        self.repl_id = secrets.token_hex(20)
        self.offset = 0             # bytes of changes sent, or done
        self.last_write = 0         # the offset after the last write
        self.replicas = []
        self.link_up = False
```

```python extend server.py Server.propagate
        if self.master is None:
            self.feed_replicas(data)
            self.last_write = self.offset
```

```python inside server.py Server
    def feed_replicas(self, data):
        self.offset += len(data)
        for connection in self.replicas:
            connection.transport.write(data)
```

```python extend server.py Server.forget
        if connection in self.replicas:
            self.replicas.remove(connection)
```

```python extend server.py Connection.__init__
        self.acked = 0              # how far this replica has come
```

```python imports server.py
import secrets
import replication
```

## Step 2: the replica's side

The replica goes through three phases, and the bytes in its buffer mean something different in each:

1. While it's greeting the master, it sends a line, reads the answer and sends the next line.
2. Then it waits until every announced byte of the picture has arrived, and loads it.
3. From then on it follows: it takes a command, runs it and doesn't reply.

Each phase is a function that returns `False` when it needs more bytes.

```python add replication.py
class MasterLink(asyncio.Protocol):
    """The replica's end of the connection."""

    def __init__(self, server, session):
        self.server, self.session = server, session
        self.buffer = bytearray()
        self.closed = asyncio.get_running_loop().create_future()
        self.greetings = [
            [b"PING"],
            [b"REPLCONF", b"listening-port", server.options.port],
            [b"REPLCONF", b"capa", b"psync2"],
            [b"PSYNC", b"?", b"-1"],
        ]
        self.phase = self.greet

    def connection_made(self, transport):
        self.transport = transport
        self.say_next()

    def say_next(self):
        self.transport.write(encode_command(self.greetings.pop(0)))

    def data_received(self, data):
        self.buffer += data
        try:
            while self.phase():
                pass
        except Exception as error:
            print(f"Lost the master: {error}", flush=True)
            self.transport.close()

    def connection_lost(self, error):
        self.server.link_up = False
        if not self.closed.done():
            self.closed.set_result(None)

    def greet(self):
        end = self.buffer.find(b"\r\n")
        if end < 0:
            return False
        line = self.buffer[:end].decode()
        del self.buffer[:end + 2]
        if line.startswith("-"):
            raise ConnectionError(line)
        if self.greetings:
            self.say_next()
        else:                       # +FULLRESYNC <id> <offset>
            _, self.server.repl_id, offset = line.split()
            self.server.offset = int(offset)
            self.phase = self.receive_picture
        return True

    def receive_picture(self):
        end = self.buffer.find(b"\r\n")
        if end < 0:
            return False
        size = int(self.buffer[1:end])
        if len(self.buffer) < end + 2 + size:
            return False
        picture = bytes(self.buffer[end + 2:end + 2 + size])
        del self.buffer[:end + 2 + size]
        server = self.server
        server.loading = server.store.ignore_deadlines = True
        server.store.clear()
        rdb.load(picture, server, self.session)
        server.loading = server.store.ignore_deadlines = False
        server.link_up = True
        self.phase = self.follow_changes
        return True

    def follow_changes(self):
        found = take_command(self.buffer)
        if found is None:
            return False
        words, size = found
        del self.buffer[:size]
        server = self.server
        if words[0].upper() == b"REPLCONF":     # "how far are you?"
            self.transport.write(
                encode_command([b"REPLCONF", b"ACK", server.offset]))
        else:
            server.store.ignore_deadlines = True
            server.dispatch(self.session, words)
            server.store.ignore_deadlines = False
        server.offset += size
        return True


async def follow(server, new_session):
    """Connect, copy, follow. When the link breaks, start again."""
    loop = asyncio.get_running_loop()
    while True:
        try:
            _, link = await loop.create_connection(
                lambda: MasterLink(server, new_session()), *server.master)
            await link.closed
        except OSError:
            pass
        await asyncio.sleep(1)
```

The offset goes up by `size`, which is the number of bytes the parser really used. Don't try to work it out again from the words, because the same command can be written in more than one way.

> **Trap.** When you answer `GETACK`, the offset you send must not include the bytes of that `GETACK` itself. Add those after you've answered.

If the link breaks, the replica holds on to its old data until the new picture arrives. An answer that's a few seconds old is usually better than no answer.

## Step 3: only one clock decides

No two computers agree exactly on what time it is. If each server removed expired keys on its own, the copies would slowly drift apart. So only the master decides, and its `DEL` arrives at the replica like any other change. In the meantime, the replica hides an expired key from its readers but doesn't delete it.

```python extend store.py Store.__init__
        self.keep_expired = False   # True on a replica
```

```python replace store.py Store.get
    def get(self, key, kind=None):
        """The value, or None. Checks the deadline on the way."""
        if self.is_expired(key):
            if self.keep_expired:
                return None
            self.drop(key)
            self.on_expire(key)
        value = self.data.get(key)
        if value is not None and kind and not isinstance(value, kind):
            raise ReplyError(WRONGTYPE)
        return value
```

```python replace server.py Server.housekeeping
    async def housekeeping(self):
        while True:
            await asyncio.sleep(0.1)
            if self.master is None:
                self.store.sweep()
            if self.log:
                self.log.tick()
```

## Step 4: start following, and tell others about it

```python replace server.py Server.serve
    async def serve(self):
        self.load()
        loop = asyncio.get_running_loop()
        listener = await loop.create_server(
            lambda: Connection(self), "127.0.0.1", self.options.port)
        print(f"Ready on port {self.options.port}", flush=True)
        self.tasks = [asyncio.create_task(self.housekeeping())]
        if self.master:
            self.tasks.append(asyncio.create_task(
                replication.follow(self, Session)))
        await listener.serve_forever()
```

When people or monitoring tools want to know how a server is doing, they use `INFO replication`:

```python add replication.py
@command("INFO", 0, MANY)
def info(server, session, *sections):
    lines = ["# Replication",
             "role:" + ("slave" if server.master else "master")]
    if server.master:
        lines.append(f"master_host:{server.master[0]}")
        lines.append(f"master_port:{server.master[1]}")
        lines.append("master_link_status:"
                     + ("up" if server.link_up else "down"))
    else:
        lines.append(f"connected_slaves:{len(server.replicas)}")
    lines.append(f"master_replid:{server.repl_id}")
    lines.append(f"master_repl_offset:{server.offset}")
    return "\r\n".join(lines) + "\r\n"
```

```python extend main.py add_options
    parser.add_argument("--replicaof", metavar='"HOST PORT"')
```

I've left one combination out. If a replica also kept its own append-only file, it would have to start that file over every time it got a new picture. It's safer to refuse this than to have somebody rely on it:

```python replace server.py Server.load
    def load(self):
        """Fill the store from disk."""
        if self.master and self.options.appendonly == "yes":
            raise SystemExit("A replica cannot keep its own log here.")
        self.loading = self.store.ignore_deadlines = True
        snapshot = rdb.path_of(self.options)
        if self.options.appendonly == "yes":
            log = AppendLog(self.options)
            log.open(self, Session())
            self.log = log
        elif snapshot.exists():
            rdb.load(snapshot.read_bytes(), self, Session())
        self.loading = self.store.ignore_deadlines = False
```

## See it work

Start two servers in two terminals. The second one follows the first:

```
python workspace/main.py --port 6379
```

```
python workspace/main.py --port 6380 --replicaof "127.0.0.1 6379"
```

Now write to the first and read from the second:

```
python talk.py
6379> SET stock 12
OK
6379> WAIT 1 1000
(number) 1
```

```
python talk.py --port 6380
6380> GET stock
"12"
6380> SET stock 0
(error) READONLY You can't write against a read only replica.
```

```
python check.py 12
```

The checker plays each side of the conversation by hand, and then runs a real pair of servers.

## Say it out loud

**In:** The master replied OK and then died. Can the write be lost, although there is a replica?

**Out:** Yes. The master doesn't wait for its replicas before it replies, so if it dies before the change has gone out, the replica never sees it. `WAIT` makes that less likely to catch you out, because the client finds out how many replicas have the write. It doesn't undo the write if the answer is zero, though.

## Test yourself

<details><summary>WAIT 1 1000 returned 0. Was the write undone?</summary>

No. The master has it, and it'll still reach the replicas. The answer only means that none of them had confirmed it in time.
</details>

<details><summary>In real Redis, whose writes does WAIT look at?</summary>

Only the ones from the client that sent it. Yours waits for the last write from anybody, which is a little stricter and a lot simpler.
</details>

<details><summary>The network drops out for a second. What does the replica do?</summary>

It connects again and gets a complete new picture. Real Redis keeps the most recent changes in memory, so a replica that comes back quickly can carry on from its offset. That's a good exercise if you want one.
</details>
