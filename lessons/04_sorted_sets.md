# 4. Sorted sets

Keep names ordered by a number, as in a leaderboard.

## The idea

A sorted set answers two kinds of question. "What is Ana's score?" wants a dictionary. "Who are the top ten?" wants an ordered list. Neither structure is good at both, so keep both and update them together.

The order is by score, then by the member's bytes when scores are equal. If you store `(score, member)` pairs, ordinary tuple comparison gives you that.

To move a member you must find its old pair in the ordered list. You know the old score from the dictionary, so a binary search gets you there. Remove the old pair, then insert the new one.

## Build it

| Command | Reply |
|---|---|
| `ZADD key score member...` | How many members are new |
| `ZADD key CH ...` | New and changed members together |
| `ZADD key NX ...` / `XX ...` | Only add / only update |
| `ZRANGE key start stop` | Members in order. `REV` turns it round |
| `ZRANGE ... WITHSCORES` | Member, score, member, score... |
| `ZRANK key member` | Position from 0, or null |
| `ZSCORE key member` | The score as text, or null |
| `ZCARD key`, `ZREM key member...` | Size; how many were removed |

Scores are 64-bit floats. Print whole numbers without a decimal point: `10`, not `10.0`. Infinity is allowed as `inf` and `-inf`. "Not a number" is refused, because it has no place in an order.

## All or nothing

`ZADD z 1 a oops b` has a bad second score. It must not add `a` and then fail. Check all the input first, then change the data. Do this in every command: a command that returns an error should leave no trace.

## What Redis uses

Inserting into a sorted array moves everything after the new item, which is O(n). Redis uses a skip list: a linked list with extra lanes, where each node is given a random number of lanes. Searches start in the fastest lane and drop down as they get close, taking O(log n) steps on average. Each link also stores how many nodes it jumps over, which gives the rank without counting.

A sorted array is fine here, since moving memory is quick.

## Check

```
python check.py 4
```

## Go further

Write the skip list. Put it behind the same `add`, `remove` and `rank` functions and time both with 1,000, 100,000 and 1,000,000 members. Find out where it starts to win.

Reference: `SortedSet` in [keyspace.py](../reference/keyspace.py), [sortedsets.py](../reference/commands/sortedsets.py). Manual: [Sorted sets](https://redis.io/docs/latest/develop/data-types/sorted-sets/).
