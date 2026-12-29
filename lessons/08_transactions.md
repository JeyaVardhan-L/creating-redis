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

## One place for changes

Marking watchers is the second thing that must happen on every change, after waking blocked clients. The log and the replicas will be next. Send all changes through one function now, and those lessons become short.

## Check

```
python check.py 8
```

## Go further

Write a client that moves money between two accounts with `WATCH`. Run 20 copies at once and check that the total never changes. Count the retries.

Reference: [transactions.py](../reference/commands/transactions.py), and `run_transaction` in [server.py](../reference/server.py). Manual: [Transactions](https://redis.io/docs/latest/develop/using-commands/transactions/).
