# 2. Remember and forget

Store values under names, count with them, and have them disappear on time.

Nightowl's front page takes a while to put together, and it's the same page for everybody. So the web server would like to say "remember this under the name `front`, but only for 60 seconds". It would also like to count visitors while it's at it.

You can do both with a dictionary that goes from a *key* to a *value*. Redis is mostly that: a dictionary you can reach over the network. Everything you build after this chapter either adds a new kind of value to it or keeps it safe.

## Store the deadline as a clock time

Most keys stay around until someone deletes them, and only a few have a deadline. Put the deadlines in a second dictionary, so the keys that don't have one cost you nothing extra.

When a client says "for 10 seconds", work out the clock time right away and store that. "Ten seconds" is useless a moment later, because you'd have to remember when you heard it. "12:00:10" stays correct whenever you look.

[Figure: The life of one key](https://jeyavardhan-l.github.io/creating-redis/strings.html#expiry) This key has ten seconds to live. Let the clock run past that, press GET, and compare what the client gets with what's still in memory. Then try switching off one of the two cleaners.

As the figure shows, there are two cleaners. The first one checks a key's deadline whenever somebody uses it, and that's enough to make every answer correct. But plenty of keys are never asked for again, and they'd sit in memory forever. So a second cleaner runs in the background a few times a second, looks at some of the keys that have deadlines, and throws out the dead ones.

## Step 1: one door to the data

Put both dictionaries into a class and make every command go through it. If commands could reach into the dictionary themselves, sooner or later you'd write one that forgets to check the deadline.

```python new store.py
"""The data, and the deadlines of the keys that have one."""
import random
import time

from resp import ReplyError

WRONGTYPE = ("WRONGTYPE Operation against a key holding "
             "the wrong kind of value")
KINDS = {bytes: "string"}           # later chapters add their own


def now_ms():
    return time.time_ns() // 1_000_000


class Store:
    def __init__(self, on_change, on_expire):
        self.data = {}
        self.deadlines = {}         # key -> clock time in milliseconds
        self.on_change = on_change  # called after a key has changed
        self.on_expire = on_expire  # called after a key died of old age

    def is_expired(self, key):
        deadline = self.deadlines.get(key)
        return deadline is not None and deadline <= now_ms()

    def get(self, key, kind=None):
        """The value, or None. Checks the deadline on the way."""
        if self.is_expired(key):
            self.drop(key)
            self.on_expire(key)
        value = self.data.get(key)
        if value is not None and kind and not isinstance(value, kind):
            raise ReplyError(WRONGTYPE)
        return value

    def put(self, key, value, keep_deadline=False):
        self.data[key] = value
        if not keep_deadline:
            self.deadlines.pop(key, None)
        self.on_change(key)

    def set_deadline(self, key, deadline):
        if deadline is None:
            self.deadlines.pop(key, None)
        else:
            self.deadlines[key] = deadline
        self.on_change(key)

    def drop(self, key):
        del self.data[key]
        self.deadlines.pop(key, None)

    def delete(self, key):
        if self.get(key) is None:
            return False
        self.drop(key)
        self.on_change(key)
        return True

    def live_keys(self):
        return [k for k in list(self.data) if self.get(k) is not None]

    def clear(self):
        for key in list(self.data):
            self.drop(key)
            self.on_change(key)

    def sweep(self):
        """The background cleaner. Looks at 20 keys at a time."""
        while self.deadlines:
            size = min(20, len(self.deadlines))
            sample = random.sample(list(self.deadlines), size)
            dead = [key for key in sample if self.is_expired(key)]
            for key in dead:
                self.get(key)
            if len(dead) * 4 < size:
                return
```

`sweep` picks a random handful of keys. If at least a quarter of them turned out to be dead, there are probably lots more, so it goes around again. Otherwise it stops and gives the thread back to the clients.

Think of `on_change` and `on_expire` as doorbells. Nobody's listening for them yet, but from chapter 3 on, other parts of the server will want to know when a key has changed, and this class is the one place that always knows.

## Step 2: read numbers strictly

Clients send numbers as text, and Python's `int()` is more forgiving than Redis. It happily takes `" 1"`, `"+1"` and even `"1_000"`. So check that the text looks right first, and only then convert it.

```python new values.py
"""Turning words from the client into numbers, strictly."""
import re

from resp import ReplyError

NOT_WHOLE = "ERR value is not an integer or out of range"
SYNTAX = "ERR syntax error"
SMALLEST, LARGEST = -2**63, 2**63 - 1


def whole_number(text, error=NOT_WHOLE):
    if not re.fullmatch(rb"0|-?[1-9][0-9]{0,18}", text):
        raise ReplyError(error)
    number = int(text)
    if not SMALLEST <= number <= LARGEST:
        raise ReplyError(error)
    return number
```

The `{0,18}` part means 19 digits at the most. If someone sends you a number with a million digits, it gets turned away before Python wastes any time on it.

```python try
from resp import ReplyError
from values import whole_number

assert whole_number(b"-42") == -42
for bad in (b"", b" 1", b"+1", b"01", b"-0", b"1_000", b"9" * 19):
    try:
        whole_number(bad)
    except ReplyError:
        continue
    raise AssertionError(bad)
```

## Step 3: SET and GET

The options of `SET` can come in any order, so go through them one by one. `EX` and `PX` each take the next word as well, which is the amount.

```python new strings.py
"""Plain values, counters and deadlines."""
import fnmatch

from commands import MANY, command
from resp import OK, ReplyError, Status
from store import KINDS, now_ms
from values import LARGEST, SMALLEST, SYNTAX, whole_number


def deadline_from(amount, unit):
    """A clock time from EX 10, PX 500 or PXAT <time>."""
    scale = 1000 if unit == b"EX" else 1
    start = 0 if unit == b"PXAT" else now_ms()
    deadline = start + amount * scale
    if not SMALLEST <= deadline <= LARGEST:
        raise ReplyError("ERR invalid expire time")
    return deadline


@command("SET", 2, MANY, writes=True)
def set_value(server, session, key, value, *options):
    condition = deadline = None
    options = list(options)
    while options:
        option = options.pop(0).upper()
        if option in (b"NX", b"XX") and condition is None:
            condition = option
        elif option in (b"EX", b"PX", b"PXAT") and options and not deadline:
            amount = whole_number(options.pop(0))
            if amount <= 0:
                raise ReplyError("ERR invalid expire time in 'set' command")
            deadline = deadline_from(amount, option)
        else:
            raise ReplyError(SYNTAX)
    exists = server.store.get(key) is not None
    if (condition == b"NX" and exists) or (condition == b"XX" and not exists):
        return None
    server.store.put(key, value)
    server.log_as = [b"SET", key, value]
    if deadline:
        server.store.set_deadline(key, deadline)
        server.log_as += [b"PXAT", deadline]
    return OK


@command("GET", 1)
def get(server, session, key):
    return server.store.get(key, bytes)
```

`NX` means "only if this key is new", and `XX` means "only if it already exists".

The `log_as` lines don't do anything yet. In chapter 10 the server starts keeping a diary of every change, and "in 10 seconds" would be a silly thing to write in a diary. This function happens to know the real clock time, so it leaves a note of it for later.

## Step 4: counters

[Figure: Two visitors at the same moment](https://jeyavardhan-l.github.io/creating-redis/strings.html#lost) Step through two web servers that each count a visitor. Then switch to INCR and do it again.

A client could read the number, add one and write it back. As you've just seen, when two clients do that at the same moment, one of the visits disappears. `INCR` does all of it inside the server, where nobody can get in between.

There's no special counter type, by the way. A counter is an ordinary value that happens to be made of digits.

```python add strings.py
def add(server, key, amount):
    text = server.store.get(key, bytes)
    total = (0 if text is None else whole_number(text)) + amount
    if not SMALLEST <= total <= LARGEST:
        raise ReplyError("ERR increment or decrement would overflow")
    server.store.put(key, b"%d" % total, keep_deadline=True)
    return total


@command("INCR", 1, writes=True)
def incr(server, session, key):
    return add(server, key, 1)


@command("DECR", 1, writes=True)
def decr(server, session, key):
    return add(server, key, -1)


@command("INCRBY", 2, writes=True)
def incrby(server, session, key, amount):
    return add(server, key, whole_number(amount))
```

> **Trap.** Write `text is None` here. If you write `if not text`, an empty value `""` counts as a missing key, and you'll start counting from zero on top of something that was there.

## Step 5: the commands around them

```python add strings.py
@command("DEL", 1, MANY, writes=True)
def delete(server, session, *keys):
    return sum(server.store.delete(key) for key in keys)


@command("EXISTS", 1, MANY)
def exists(server, session, *keys):
    return sum(server.store.get(key) is not None for key in keys)


@command("TYPE", 1)
def type_(server, session, key):
    value = server.store.get(key)
    return Status("none" if value is None else KINDS[type(value)])


@command("KEYS", 1)
def keys(server, session, pattern):
    pattern = pattern.decode("latin-1")
    return [key for key in server.store.live_keys()
            if fnmatch.fnmatchcase(key.decode("latin-1"), pattern)]


@command("DBSIZE", 0)
def dbsize(server, session):
    return len(server.store.live_keys())


@command("FLUSHALL", 0, writes=True)
def flushall(server, session):
    server.store.clear()
    return OK


def expire_at(server, key, deadline):
    if server.store.get(key) is None:
        return 0
    server.store.set_deadline(key, deadline)
    server.log_as = [b"PEXPIREAT", key, deadline]
    return 1


@command("EXPIRE", 2, writes=True)
def expire(server, session, key, seconds):
    return expire_at(server, key, deadline_from(whole_number(seconds), b"EX"))


@command("PEXPIREAT", 2, writes=True)
def pexpireat(server, session, key, moment):
    return expire_at(server, key, whole_number(moment))


@command("PERSIST", 1, writes=True)
def persist(server, session, key):
    if server.store.get(key) is None or key not in server.store.deadlines:
        return 0
    server.store.set_deadline(key, None)
    return 1


@command("PTTL", 1)
def pttl(server, session, key):
    if server.store.get(key) is None:
        return -2
    deadline = server.store.deadlines.get(key)
    return -1 if deadline is None else max(deadline - now_ms(), 0)


@command("TTL", 1)
def ttl(server, session, key):
    left = pttl(server, session, key)
    return left if left < 0 else (left + 500) // 1000
```

`TTL` is short for *time to live*. It answers -1 if the key has no deadline and -2 if there's no such key.

## Step 6: connect the store to the server

```python imports server.py
from store import Store
```

```python extend server.py Server.__init__
        self.store = Store(self.key_changed, self.key_expired)
        self.changed = False        # has a command changed anything?
        self.log_as = None          # chapter 10 reads this
```

```python inside server.py Server
    def key_changed(self, key):
        """The store calls this after every change."""
        self.changed = True

    def key_expired(self, key):
        """The store calls this when a key has died of old age."""

    async def housekeeping(self):
        while True:
            await asyncio.sleep(0.1)
            self.store.sweep()
```

The background cleaner has to be started alongside the listener:

```python replace server.py Server.serve
    async def serve(self):
        loop = asyncio.get_running_loop()
        listener = await loop.create_server(
            lambda: Connection(self), "127.0.0.1", self.options.port)
        print(f"Ready on port {self.options.port}", flush=True)
        self.tasks = [asyncio.create_task(self.housekeeping())]
        await listener.serve_forever()
```

And don't forget to load the new commands:

```python imports main.py
import strings
```

## See it work

Restart your server, then:

```
python talk.py
6379> SET front "<h1>Tonight</h1>" EX 10
OK
6379> TTL front
(number) 8
6379> GET front
"<h1>Tonight</h1>"
```

Wait a few seconds and ask for `front` again. You'll get `(nothing)`.

```
python check.py 2
```

## Say it out loud

**In:** How does Redis delete expired keys without a timer for each one?

**Out:** It does it in two ways. Whenever a key is read, Redis checks its deadline first, so a client can never see a dead key. And several times a second it takes a small random sample of the keys that have deadlines and removes the dead ones, going again if there were a lot of them. The check on reading keeps the answers right, and the sampling gets the memory back.

## Test yourself

<details><summary>Wouldn't checking on access be enough?</summary>

Your answers would all be correct, yes. But a key that nobody ever asks for again would stay in memory for good. Login sessions are like that: most of them are never looked at after they expire.
</details>

<details><summary>Should INCR keep a key's deadline?</summary>

Yes, since it only changes the value of a key that's already there. It's handy, too. You can count requests in a key that disappears after a minute, and you've got yourself a simple rate limit.
</details>

<details><summary>Why does a plain SET remove the old deadline?</summary>

Because it stores a new value, and the deadline belonged to the old one. If you forget this, values start vanishing and it'll take you a long time to work out why.
</details>
