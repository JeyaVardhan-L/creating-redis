# 3. Wait for work

Add a queue, and let a client sleep until there's something in it.

After each sale, Nightowl emails the ticket. Sending an email takes a second or two, which is far too long to keep someone staring at a web page. So the web server just writes down "send this ticket" and gets on with things. A separate program, the *worker*, picks up those notes and does the sending.

A Redis list is a good place for the notes. The web server pushes onto one end and the worker pops from the other.

## Positions, from both sides

Ordinary arrays are slow at the front, because when the first item leaves, everything behind it has to move up one place. Python has a type called `deque` that's quick at both ends, so we'll use that.

Clients read a list by position. Counting starts at 0, negative numbers count back from the end, and both ends of a range are included.

[Figure: Positions in a list](https://jeyavardhan-l.github.io/creating-redis/lists.html#positions) Push and pop at both ends, then move start and stop. The blue items are what LRANGE gives back.

## Waiting without stopping

Back to the worker. If all it had was `LPOP`, it would have to keep asking "anything yet? anything yet?" all day. With `BLPOP` it asks once, and the answer comes when there's something to give it.

The awkward part is that the client is allowed to wait and your server isn't. You have one thread, so a command that sleeps would freeze everybody. The way out is to treat a waiting client as nothing more than a note that says "worker A wants something from `mail`". The command finishes without replying, the server carries on, and the next push reads the notes.

[Figure: Clients that wait](https://jeyavardhan-l.github.io/creating-redis/lists.html#blocked) Let both workers wait, then push a job and see who gets it. Try pushing three at once, or have a worker leave while it's waiting.

Whoever has waited longest goes first. And when a client disconnects, its note has to be thrown away, or the next job gets handed to someone who isn't there anymore.

## Step 1: ranges, written once

Sorted sets and bit counts are going to need the same positions later, so give this its own function. The `+ 1` is there because Redis includes the end of a range and Python's slices don't.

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

When you change a string, you replace the whole thing. A list stays put and changes on the inside, so the store needs two more methods. There's also a small rule to follow: once a list is empty, its key stops existing.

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

When a command can't answer yet, it returns a `Wait` in place of a value. The `Wait` says which keys to keep an eye on, how to try again, how long to wait, and what to answer if the time runs out.

```python new waiting.py
"""What a command returns when it has nothing to give yet."""


class Wait:
    def __init__(self, keys, attempt, seconds, give_up):
        self.keys = set(keys)       # a set: one key may be named twice
        self.attempt = attempt      # call it again; None means still no
        self.seconds = seconds      # 0 waits forever
        self.give_up = give_up      # makes the answer when time runs out
```

With that in place, `BLPOP` is short. It tries once, and if there's nothing there, it hands the same `attempt` to the server to try again later.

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

Now the connection has to learn how to wait. While it's waiting, `pump` stops, which means that any commands behind the blocked one stay in the buffer and the replies still come out in the right order.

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

A wait can end because an item arrived, because the time ran out, or because the client left. All of these go through `stop_waiting`, so you can't end up with a note that nobody cleaned up.

## Step 6: serve them after a push

Remember the doorbell from chapter 2? This is its first listener. When a key changes and somebody's waiting for it, write the key down. Once the command is finished, go through the notes.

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

You'll want three terminals for this: your server and two clients. In the first client, let the worker wait:

```
python talk.py
6379> BLPOP mail 0
```

Nothing comes back, which is exactly what should happen. Now in the second one:

```
python talk.py
6379> RPUSH mail "ticket for Ana"
(number) 1
```

The moment you press Enter, the first terminal wakes up with `mail` and the job.

```
python check.py 3
```

> **Trap.** The push answers 1, even though the list is empty again a moment later. That's correct. The length is taken right after the push, before anything is handed out.

## Say it out loud

**In:** How can one thread keep a thousand clients waiting?

**Out:** A waiting client doesn't use a thread or any processor time. It's an entry in a table that says which connection wants something from which key. The blocking command returns without replying, and the event loop carries on. When a push changes that key, the server looks in the table, picks the client that has waited longest and sends it the reply it was owed.

## Test yourself

<details><summary>A client sends BLPOP and then GET without waiting. When does GET get its answer?</summary>

After `BLPOP` does. Replies don't carry any labels, so the only way a client can match them to its commands is by order.
</details>

<details><summary>Three workers are waiting and one item arrives. What do the other two see?</summary>

Nothing at all. They stay in the table and keep waiting.
</details>

<details><summary>The worker crashes right after popping a job. What happens to the job?</summary>

It's gone. Redis has a command for this, `BLMOVE`, which pops an item and puts it into a second list in the same step. If the worker crashes, you can find its jobs in that second list. It makes a good exercise once you've finished this chapter.
</details>
