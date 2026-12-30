# 3. Wait for work

Add a queue, and let a client sleep until there is something in it.

After each sale Nightowl sends a ticket by email. That takes a second or two, too long for a web page. So the web server only writes down the job, and a separate program, the *worker*, picks jobs up and sends the emails.

A Redis list is made for this. The web server pushes at one end, and the worker pops from the other.

## Positions, from both sides

An ordinary array is slow at the front: when the first item leaves, all the others move up one place. Python's `deque` is built to be fast at both ends, so use that.

Clients read a list by position. Counting starts at 0, and negative numbers count from the end. Both ends of a range are included.

[Figure: Positions in a list](https://jeyavardhan-l.github.io/creating-redis/lists.html#positions) Push and pop at both ends, then move start and stop. The blue items are what LRANGE returns.

## Waiting without stopping

Now the worker. With `LPOP` it would have to ask "anything yet?" again and again. `BLPOP` lets it ask once and get its answer when an item arrives.

The client waits, and the server must not. There is only one thread, so a command that sleeps would freeze everybody. The trick is that a waiting client is only a note: "worker A wants something from `mail`". The command ends without a reply, the server carries on, and the next push looks at the notes.

[Figure: Clients that wait](https://jeyavardhan-l.github.io/creating-redis/lists.html#blocked) Let two workers wait, then push a job. Who gets it? Try pushing three at once, or let a worker leave while it waits.

The one that has waited longest goes first. And when a client disconnects, its note has to go, or the next job would be handed to nobody and lost.

## Step 1: ranges, written once

Sorted sets and bit counts use the same positions, so give this its own function. Python's slices leave the end out and Redis includes it, which is where the `+ 1` comes from.

```python add values.py
def positions(start, stop, size):
    """Turn Redis's start and stop into a Python slice."""
    if start < 0:
        start = max(start + size, 0)
    if stop < 0:
        stop += size
    stop = min(stop, size - 1)
    return (start, stop + 1) if start <= stop else (0, 0)


def decimal(text, error="ERR value is not a valid float"):
    try:
        if b"_" in text or text != text.strip():
            raise ValueError
        number = float(text)
    except ValueError:
        raise ReplyError(error) from None
    if number != number:            # only "not a number" differs from itself
        raise ReplyError(error)
    return number
```

```python try
from values import positions

letters = "abcde"
for start, stop, expected in [(0, -1, "abcde"), (-2, -1, "de"),
                              (1, 99, "bcde"), (3, 1, ""), (0, -9, "")]:
    low, high = positions(start, stop, len(letters))
    assert letters[low:high] == expected
```

## Step 2: values that change in place

A string is replaced as a whole. A list stays where it is and changes inside, so the store needs two more methods. A list that becomes empty stops existing.

```python inside store.py Store
    def get_or_create(self, key, kind):
        """For lists and the like. Call changed() after editing it."""
        value = self.get(key, kind)
        if value is None:
            value = self.data[key] = kind()
        return value

    def changed(self, key):
        """Something inside this key changed. Empty ones go away."""
        value = self.data.get(key)
        if value is not None and value != b"" and len(value) == 0:
            self.drop(key)
        self.on_change(key)
```

## Step 3: push, pop and look

```python new lists.py
"""Lists: fast at both ends, and clients can wait for them."""
from collections import deque

from commands import MANY, command
from resp import NULL_ARRAY, ReplyError
from store import KINDS
from values import decimal, positions, whole_number

KINDS[deque] = "list"


@command("RPUSH", 2, MANY, writes=True)
def rpush(server, session, key, *items):
    queue = server.store.get_or_create(key, deque)
    queue.extend(items)
    length = len(queue)
    server.store.changed(key)
    return length


@command("LPUSH", 2, MANY, writes=True)
def lpush(server, session, key, *items):
    queue = server.store.get_or_create(key, deque)
    queue.extendleft(items)         # one by one, so the last ends in front
    length = len(queue)
    server.store.changed(key)
    return length


@command("LLEN", 1)
def llen(server, session, key):
    return len(server.store.get(key, deque) or ())


@command("LRANGE", 3)
def lrange(server, session, key, start, stop):
    start, stop = whole_number(start), whole_number(stop)
    items = list(server.store.get(key, deque) or ())
    low, high = positions(start, stop, len(items))
    return items[low:high]


def pop(server, key, count, left):
    """One item, or a list of up to `count` items."""
    if count is not None:
        count = whole_number(count)
        if count < 0:
            raise ReplyError("ERR value is out of range, must be positive")
    queue = server.store.get(key, deque)
    if queue is None:
        return None if count is None else NULL_ARRAY
    if count == 0:
        return []
    take = queue.popleft if left else queue.pop
    items = [take() for _ in range(min(count or 1, len(queue)))]
    server.store.changed(key)
    return items[0] if count is None else items


@command("LPOP", 1, 2, writes=True)
def lpop(server, session, key, count=None):
    return pop(server, key, count, left=True)


@command("RPOP", 1, 2, writes=True)
def rpop(server, session, key, count=None):
    return pop(server, key, count, left=False)
```

## Step 4: a reply that says "not yet"

A command that cannot answer returns a `Wait` instead of a value. It says which keys matter, how to try again, how long to wait and what to answer when time runs out.

```python new waiting.py
"""What a command returns when it has nothing to give yet."""


class Wait:
    def __init__(self, keys, attempt, seconds, give_up):
        self.keys = set(keys)       # a set: one key may be named twice
        self.attempt = attempt      # call it again; None means still no
        self.seconds = seconds      # 0 waits forever
        self.give_up = give_up      # makes the answer when time runs out
```

With that, `BLPOP` is short. It tries once. If that fails, it hands the same `attempt` to the server for later.

```python imports lists.py
from waiting import Wait
```

```python add lists.py
def blocking_pop(server, words, left):
    *keys, seconds = words
    seconds = decimal(seconds, "ERR timeout is not a float or out of range")
    if not 0 <= seconds < 1e9:
        raise ReplyError("ERR timeout is negative or too long")

    def attempt():
        for key in keys:
            if server.store.get(key, deque):
                item = pop(server, key, None, left)
                server.log_as = [b"LPOP" if left else b"RPOP", key]
                return [key, item]
        return None

    reply = attempt()
    if reply is not None:
        return reply
    return Wait(keys, attempt, seconds, lambda: NULL_ARRAY)


@command("BLPOP", 2, MANY, writes=True)
def blpop(server, session, *words):
    return blocking_pop(server, words, left=True)


@command("BRPOP", 2, MANY, writes=True)
def brpop(server, session, *words):
    return blocking_pop(server, words, left=False)
```

## Step 5: keep the notes

The connection learns to wait. While it does, `pump` stops, so commands behind the blocked one stay in the buffer and replies keep their order.

```python imports server.py
from waiting import Wait
```

```python extend server.py Connection.__init__
        self.wait = None            # set while a command is blocked
        self.timer = None
```

```python replace server.py Connection.pump
    def pump(self):
        """Run every whole command in the buffer, in order."""
        while self.wait is None and not self.transport.is_closing():
            words = self.next_command()
            if words is None:
                return
            if words:
                reply = self.server.dispatch(self.session, words)
                if isinstance(reply, Wait):
                    self.begin_wait(reply)
                else:
                    self.send(reply)
```

```python inside server.py Connection
    def begin_wait(self, wait):
        self.wait = wait
        for key in wait.keys:
            self.server.waiting.setdefault(key, []).append(self)
        if wait.seconds:
            loop = asyncio.get_running_loop()
            self.timer = loop.call_later(
                wait.seconds, lambda: self.end_wait(wait.give_up()))

    def stop_waiting(self):
        """Remove every note about this client."""
        for key in self.wait.keys:
            self.server.waiting[key].remove(self)
            if not self.server.waiting[key]:
                del self.server.waiting[key]
        self.wait = None
        if self.timer:
            self.timer.cancel()
            self.timer = None

    def end_wait(self, reply):
        self.stop_waiting()
        self.send(reply)
        asyncio.get_running_loop().call_soon(self.pump)

    def connection_lost(self, error):
        if self.wait:
            self.stop_waiting()
```

There are three ways out of a wait: an item came, time ran out, or the client left. All three go through `stop_waiting`, so none of them can leave a note behind.

## Step 6: serve them after a push

The doorbell from chapter 2 gets its first listener. When a key changes and somebody waits for it, remember the key. After the command is done, go through the notes.

```python extend server.py Server.__init__
        self.waiting = {}           # key -> connections, oldest first
        self.touched = []           # changed keys that somebody waits for
```

```python extend server.py Server.key_changed
        if key in self.waiting:
            self.touched.append(key)
```

```python inside server.py Server
    def serve_waiting(self):
        while self.touched:
            key = self.touched.pop(0)
            for connection in list(self.waiting.get(key, [])):
                try:
                    reply = connection.wait.attempt()
                except ReplyError:
                    continue        # the key now holds another kind of value
                if reply is not None:
                    connection.end_wait(reply)
```

```python replace server.py Server.dispatch
    def dispatch(self, session, words):
        """Find the command, check it, run it."""
        name = words[0].decode("latin-1").upper()
        command = COMMANDS.get(name)
        problem = self.refuse(session, name, command, len(words) - 1)
        if problem:
            return ReplyError(problem)
        reply = self.call(session, command, words)
        self.serve_waiting()
        return reply
```

```python imports main.py
import lists
```

## See it work

You need three terminals: your server, and two of these. In the first, let the worker wait:

```
python talk.py
6379> BLPOP mail 0
```

Nothing comes back, and that is right. In the second:

```
python talk.py
6379> RPUSH mail "ticket for Ana"
(number) 1
```

The first terminal wakes up at that moment with `mail` and the job.

```
python check.py 3
```

> **Trap.** The push replies 1, although the list is empty a moment later. The length is measured after the push and before anything is handed out.

## Say it out loud

**In:** How can one thread keep a thousand clients waiting?

**Out:** A waiting client uses no thread and no processor time. It is an entry in a table: this connection wants something from this key. The command returns without replying, and the event loop goes on. When a push changes the key, the server looks in the table, takes the client that has waited longest and sends the reply it was owed.

## Test yourself

<details><summary>A client sends BLPOP and then GET without waiting. When is GET answered?</summary>

After `BLPOP` is. Replies carry no labels, so a client can only match them to its commands by order.
</details>

<details><summary>Three workers wait, and one item arrives. What do the other two see?</summary>

Nothing. They stay in the table and keep waiting.
</details>

<details><summary>The worker crashes after popping a job. What happens to the job?</summary>

It is gone. Redis has `BLMOVE`, which pops an item and puts it in a second list in the same step, so a crashed worker's jobs can be found again. Adding it is a good exercise.
</details>
