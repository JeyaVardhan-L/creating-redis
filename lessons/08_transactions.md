# 8. The last ticket

Run several commands as one step, and notice when somebody else got there first.

There's one ticket left for tonight. Ana and Bo press "Buy" in the same second. Both web servers read "1 left", both sell it, and that evening two people are standing in front of the same seat.

None of the commands did anything wrong. The problem is what happens between them, because that's when another client can get in. To fix it, you need a way to run several commands with no gap in between, and a way to notice that something changed after you looked.

## Tool one: a queue of commands

After a client sends `MULTI`, the server stops running its commands and writes them on a list instead. When `EXEC` arrives, it runs the whole list without a break. With one thread that's easy to guarantee, because you simply don't go back to the event loop until you're finished.

There's a catch, though. The client doesn't get any results while its commands are being queued. So it can't read the number of tickets, think about it, and then decide what to do, all within one transaction.

## Tool two: watch what you read

So the client does its reading first, and tells the server to keep an eye on what it read. That's `WATCH`. If anyone touches the key before `EXEC`, then `EXEC` does nothing and says so, and the client starts over with fresh data.

[Figure: Two buyers, one ticket](https://jeyavardhan-l.github.io/creating-redis/transactions.html#watch) Go through the sale without WATCH first, and look at the stock when you're done. Then turn WATCH on and go through it again.

Notice that nobody ever had to wait for anybody else. This approach is called *optimistic locking*: you go ahead as if nothing will go wrong, then check at the end whether something did. When conflicts are rare, it's a lot cheaper than making everyone line up for a lock.

## Step 1: what a client remembers

Each client has its own queue, so that two of them can be queueing at the same time. Add these lines to the session:

```python extend server.py Session.__init__
        self.queue = None           # a list between MULTI and EXEC
        self.broken = False         # a command could not be queued
        self.watched = set()        # keys this client has its eye on
        self.stale = False          # one of them has changed
```

> **Trap.** `None` and an empty list mean different things here. Right after `MULTI` the queue is empty, but the transaction is open. So check `queue is not None`, because a plain `if queue` gets this wrong.

## Step 2: queue instead of run

Once `dispatch` has checked a command, it now has to ask whether a transaction is open. If so, the command goes into the queue. The only exceptions are the five commands below, which always run right away.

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

Commands can go wrong at two different moments, and Redis treats them differently.

A misspelled command is caught while queueing. It could never run, so the client hears about it straight away, `broken` is set, and `EXEC` will refuse the whole list later.

Something like `INCR` on a word only fails when its turn comes. Its error ends up among the results, and all the other commands still run. Nothing gets undone, which comes as a shock to people who are used to SQL databases.

## Step 3: the five commands

`EXEC` copies what it needs, cleans up, and only then decides what to do. In that order, there's no way to leave through a side door and forget the cleaning.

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

The server keeps a table that says who's watching which key. When one of the two doorbells from chapter 2 rings, it marks the clients on that list. A key that expires counts as changed, too.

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

Before you go on, open a second terminal and change the stock with `SET stock 0`. Then come back to the first one:

```
6379> EXEC
(nothing)
```

Nothing ran. The stock is still 0, where it would have been -1 without `WATCH`.

```
python check.py 8
```

## Say it out loud

**In:** Does a Redis transaction roll back when a command fails?

**Out:** No. If a command is malformed, the whole transaction is refused before it starts. If a command fails while it's running, you get its error as one of the results and the others stay done. What `MULTI` and `EXEC` do promise is that nobody else's commands run in between. Add `WATCH`, and nothing runs at all if a key you read has changed.

## Test yourself

<details><summary>Does the client hear about it as soon as a watched key changes?</summary>

No, it only finds out at `EXEC`. Until then it might keep queueing commands that are never going to run.
</details>

<details><summary>Somebody writes the same value again. Does that count as a change?</summary>

Yes. The server doesn't compare values. All it knows is that somebody wrote to the key.
</details>

<details><summary>Why can't a blocking command wait inside a transaction?</summary>

While the queue is running, no other client gets a turn, so nobody could ever push the item it's waiting for. It answers as if its time had already run out.
</details>
