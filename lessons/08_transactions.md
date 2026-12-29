# 8. Transactions

Run several commands as one step, and notice when somebody else got there first.

## The idea

After `MULTI`, the server stops running a client's commands and puts them in a list. `EXEC` runs the list from start to end. With a single thread, "nobody can come in between" takes no work: run them all before going back to the event loop.

The list belongs to the connection. Two clients can be queueing at the same time.

## Build it

| Command | Reply |
|---|---|
| `MULTI` | `OK` |
| Any command after that | `QUEUED` |
| `EXEC` | An array with each command's reply |
| `DISCARD` | `OK`, and the list is thrown away |
| `WATCH key...` | `OK` |
| `UNWATCH` | `OK` |

`EXEC` or `DISCARD` without `MULTI`, `MULTI` inside `MULTI`, and `WATCH` after `MULTI` are errors.

## Two kinds of failure

A command that could never run, because its name or argument count is wrong, fails while queueing. Send the error at once and remember it. `EXEC` then refuses everything with an error starting `EXECABORT`.

A command that fails while running, such as `INCR` on a word, puts its error in the results. The others still run and stay done. There is no rollback, which surprises people who know SQL.

A blocking command inside a transaction does not wait. It answers as if its time had run out.

## WATCH

Queued commands do not give you their results until the end, so you cannot read a value, decide, and write inside one transaction. The answer is to read first and check later:

```
WATCH stock
GET stock          the client sees 3 and decides
MULTI
SET stock 2
EXEC               null array if stock changed after WATCH
```

On a null array, the client starts again. This is called optimistic locking: nobody waits, and the rare loser retries.

Keep a table from key to the clients watching it. Whenever a key changes, mark those clients. `EXEC` looks at the mark. Changes include deleting, creating, expiring, and writing the same value again.

`EXEC`, `DISCARD`, `UNWATCH` and disconnecting all clear a client's watches, even when `EXEC` fails.

### Two clients, one item left

```text
client A                    client B                   stock
WATCH stock                                            1
GET stock        -> 1                                  1
                            WATCH stock                1
                            GET stock        -> 1      1
MULTI                                                  1
DECR stock       -> QUEUED                             1
EXEC             -> [0]                                0     B is marked
                            MULTI                      0
                            DECR stock       -> QUEUED 0
                            EXEC             -> null   0     nothing ran
```

B learns that the world has changed, reads again, sees 0 and tells its user that the item is sold out. Without `WATCH`, the stock would now be -1.

## Step by step

**Give each connection four fields.** The queue is `None` when no transaction is open, and an empty list right after `MULTI`. Those are two different states, so do not test it with `if queue:`.

```python
class Session:
    def __init__(self):
        self.queue = None         # None: no transaction is open
        self.broken = False       # a command could not be queued
        self.watched = set()
        self.stale = False        # a watched key has changed
```

**Decide in one place whether to queue.** In your dispatch function, after the name and argument count have been checked:

```python no-run
if session.queue is not None and name not in ("MULTI", "EXEC", "DISCARD", "WATCH"):
    session.queue.append((command, args))
    return Status("QUEUED")
```

If one of the earlier checks fails while a queue is open, set `session.broken`.

**Write EXEC in this order.** First copy what you need, then clean up, then decide. That way no path can forget to clean up.

```python
def finish(session, run):
    queue, broken, stale = session.queue, session.broken, session.stale
    session.queue, session.broken, session.stale = None, False, False
    session.watched.clear()       # also remove the session from the watch table
    if broken:
        return "EXECABORT"
    if stale:
        return None               # sent as a null array
    return [run(command) for command in queue]

session = Session()
session.queue = [1, 2]
assert finish(session, lambda n: n * 10) == [10, 20]
session.queue, session.stale = [1], True
assert finish(session, lambda n: n * 10) is None
session.queue = [1]
assert finish(session, lambda n: n * 10) == [10]
```

**Mark watchers when a key changes.** Look the key up in the watch table and set `stale` on each session there. Do it for the client's own writes too: a client that watches a key and changes it itself before `MULTI` also gets the null array.

## One place for changes

Marking watchers is the second thing that must happen on every change, after waking blocked clients. The log and the replicas will be next. Send all changes through one function now, and those lessons become short.

## Check

```
python check.py 8
```

## Test yourself

<details><summary>Why does an error while running not undo the commands before it?</summary>

Undoing would mean remembering the old state of everything the transaction touched. Such errors come from mistakes in the client's code, like using a list command on a string, and Redis chose to stay simple and fast.
</details>

<details><summary>EXEC returned a null array. Which of the commands ran?</summary>

None. The check comes before the first one.
</details>

<details><summary>Is the client told at once when a watched key changes?</summary>

No. It finds out at `EXEC`. Until then it may go on queueing commands that will never run.
</details>

## Go further

Write a client that moves money between two accounts with `WATCH`. Run 20 copies at once and check that the total never changes. Count the retries.

Reference: [transactions.py](../reference/commands/transactions.py), and `run_transaction` in [server.py](../reference/server.py). Manual: [Transactions](https://redis.io/docs/latest/develop/using-commands/transactions/).
