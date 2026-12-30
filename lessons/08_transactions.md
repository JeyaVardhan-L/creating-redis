# 8. The last ticket

Run several commands as one step, and notice when somebody was faster.

One ticket is left for tonight. Ana and Bo press "Buy" in the same second. Both web servers read "1 left", both sell it, and two people stand in front of one seat.

Each command is safe by itself. The trouble starts between the commands, where another client can get in. You need two tools for this: a way to run several commands without a gap, and a way to notice that the world has changed since you looked.

## Tool one: a queue of commands

After `MULTI` the server stops running this client's commands and writes them on a list. `EXEC` runs the whole list without a pause. With one thread this is easy: just do not go back to the event loop until you are done.

But there is a catch. While commands are being queued, the client gets no results. It cannot read the number of tickets, think about it and then decide, all inside one transaction.

## Tool two: watch what you read

So the client reads first and says "tell me if this changes". That is `WATCH`. If anybody touches the key before `EXEC`, then `EXEC` does nothing and says so. The client starts over with fresh data.

[Figure: Two buyers, one ticket](https://jeyavardhan-l.github.io/creating-redis/transactions.html#watch) Step through the sale without WATCH first and look at the stock at the end. Then turn WATCH on and do it again.

Nobody had to wait for anybody. This is called *optimistic locking*: go ahead, and check at the end whether you were disturbed. It is quick when conflicts are rare, and with a lock everybody would pay every time.

## Step 1: what a client remembers

The queue belongs to the client, so two clients can be queueing at once. Add these lines to the session:

```python extend server.py Session.__init__
        self.queue = None           # a list between MULTI and EXEC
        self.broken = False         # a command could not be queued
        self.watched = set()        # keys this client has its eye on
        self.stale = False          # one of them has changed
```

> **Trap.** `None` and an empty list are two different states here. Right after `MULTI` the queue is empty and the transaction is open. So test `queue is not None`, and never just `if queue`.

## Step 2: queue instead of run

In `dispatch`, after the command has been checked, one question comes first: is a transaction open? The five commands that control transactions run at once all the same.

```python add server.py
NEVER_QUEUED = {"MULTI", "EXEC", "DISCARD", "WATCH", "QUIT"}
```

```python replace server.py Server.dispatch
    def dispatch(self, session, words):
        """Find the command, check it, then run it or queue it."""
        name = words[0].decode("latin-1").upper()
        command = COMMANDS.get(name)
        problem = self.refuse(session, name, command, len(words) - 1)
        if problem:
            session.broken = session.queue is not None
            return ReplyError(problem)
        if session.queue is not None and name not in NEVER_QUEUED:
            session.queue.append((command, words))
            return Status("QUEUED")
        reply = self.call(session, command, words)
        self.serve_waiting()
        return reply
```

```python replace server.py Server.call
    def call(self, session, command, words):
        try:
            return command.function(self, session, *words[1:])
        except ReplyError as error:
            return error

    def run_queue(self, session, queue):
        """No other client can get in: this never goes back to the loop."""
        replies = []
        for command, words in queue:
            reply = self.call(session, command, words)
            if isinstance(reply, Wait):     # nothing may wait in here
                reply = reply.give_up()
            replies.append(reply)
        return replies
```

```python imports server.py
from resp import Status
```

There are two kinds of failure, and they are treated differently:

- **While queueing.** A misspelled command can never run. The client hears about it at once, `broken` is set, and `EXEC` will refuse the whole list.
- **While running.** `INCR` on a word fails when its turn comes. Its error goes into the results, and the other commands still run. Nothing is undone, which surprises people who know databases.

## Step 3: the five commands

`EXEC` first copies what it needs, then cleans up, and only then decides. That way no path can forget to clean up.

```python new transactions.py
"""MULTI, EXEC and WATCH."""
from commands import MANY, command
from resp import NULL_ARRAY, OK, ReplyError


@command("MULTI", 0)
def multi(server, session):
    if session.queue is not None:
        raise ReplyError("ERR MULTI calls can not be nested")
    session.queue, session.broken = [], False
    return OK


@command("EXEC", 0)
def exec_(server, session):
    if session.queue is None:
        raise ReplyError("ERR EXEC without MULTI")
    for key in list(session.watched):
        server.store.get(key)       # an expired key counts as changed
    queue, broken, stale = session.queue, session.broken, session.stale
    session.queue = None
    server.unwatch(session)
    if broken:
        raise ReplyError("EXECABORT Transaction discarded because of "
                         "previous errors.")
    if stale:
        return NULL_ARRAY
    return server.run_queue(session, queue)


@command("DISCARD", 0)
def discard(server, session):
    if session.queue is None:
        raise ReplyError("ERR DISCARD without MULTI")
    session.queue = None
    server.unwatch(session)
    return OK


@command("WATCH", 1, MANY)
def watch(server, session, *keys):
    if session.queue is not None:
        raise ReplyError("ERR WATCH inside MULTI is not allowed")
    for key in keys:
        server.store.get(key)       # clear out a dead value first
        server.watchers.setdefault(key, set()).add(session)
        session.watched.add(key)
    return OK


@command("UNWATCH", 0)
def unwatch(server, session):
    server.unwatch(session)
    return OK
```

## Step 4: mark the watchers

The server keeps a table from key to the clients watching it. The two doorbells from chapter 2 mark them. An expired key counts as a change too.

```python extend server.py Server.__init__
        self.watchers = {}          # key -> sessions watching it
```

```python extend server.py Server.key_changed
        self.mark_watchers(key)
```

```python extend server.py Server.key_expired
        self.mark_watchers(key)
```

```python inside server.py Server
    def mark_watchers(self, key):
        for session in self.watchers.get(key, ()):
            session.stale = True

    def unwatch(self, session):
        for key in session.watched:
            self.watchers[key].discard(session)
            if not self.watchers[key]:
                del self.watchers[key]
        session.watched.clear()
        session.stale = False

    def forget(self, connection):
        """A client has left. Clean up everything it had."""
        self.unwatch(connection.session)
```

```python extend server.py Connection.connection_lost
        self.server.forget(self)
```

```python imports main.py
import transactions
```

## See it work

```
python talk.py
6379> SET stock 1
OK
6379> WATCH stock
OK
6379> MULTI
OK
6379> DECR stock
QUEUED
```

Before you go on, change the stock from a second terminal with `SET stock 0`. Then come back:

```
6379> EXEC
(nothing)
```

Nothing ran. The stock is still 0, and not -1.

```
python check.py 8
```

## Say it out loud

**In:** Does a Redis transaction roll back when a command fails?

**Out:** No. If a command is malformed, the whole transaction is refused before it starts. If a command fails while running, its error is one of the results and the others stay done. What `MULTI` and `EXEC` promise is that nobody else's commands run in between. `WATCH` adds that nothing runs at all if a key you read has changed.

## Test yourself

<details><summary>Is a client told at once when a watched key changes?</summary>

No. It finds out at `EXEC`. Until then it may go on queueing commands that will never run.
</details>

<details><summary>Somebody writes the same value again. Does that count as a change?</summary>

Yes. The server does not compare values. It only knows that the key was written.
</details>

<details><summary>Why may a blocking command not wait inside a transaction?</summary>

Nobody else can run while the queue is running, so nobody could ever push the item it is waiting for. It answers as if its time had run out.
</details>
