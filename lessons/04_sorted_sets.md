# 4. Sorted sets

Keep names ordered by a number, as in a leaderboard.

## The idea

A sorted set answers two kinds of question. "What is Ana's score?" wants a dictionary. "Who are the top ten?" wants an ordered list. Neither structure is good at both, so keep both and update them together.

The order is by score, then by the member's bytes when scores are equal. If you store `(score, member)` pairs, ordinary tuple comparison gives you that.

To move a member you must find its old pair in the ordered list. You know the old score from the dictionary, so a binary search gets you there. Remove the old pair, then insert the new one.

## Two views of the same data

```text
scores (dictionary)          order (sorted pairs)
ana -> 10                    (10, ana)      rank 0
bo  -> 20                    (20, bea)      rank 1
bea -> 20                    (20, bo)       rank 2
```

Now `ZADD race 5 bo` arrives. The dictionary says that bo's old score was 20, so the pair to remove is `(20, bo)`. The new pair `(5, bo)` goes to the front, and the dictionary is updated. Miss one of these three steps and the two views disagree from then on.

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

## Step by step

**Put both structures behind one class.** No command should be able to touch only one of them.

```python
from bisect import bisect_left, insort

class SortedSet:
    def __init__(self):
        self.scores = {}
        self.order = []

    def add(self, member, score):
        is_new = member not in self.scores
        if not is_new:
            self.remove(member)
        self.scores[member] = score
        insort(self.order, (score, member))
        return is_new

    def remove(self, member):
        pair = (self.scores.pop(member), member)
        del self.order[bisect_left(self.order, pair)]

    def rank(self, member):
        return bisect_left(self.order, (self.scores[member], member))

race = SortedSet()
for member, score in [(b"ana", 10.0), (b"bo", 20.0), (b"bea", 20.0)]:
    assert race.add(member, score)
assert race.rank(b"bo") == 2
assert not race.add(b"bo", 5.0)               # moved, not new
assert race.rank(b"bo") == 0
assert [m for _, m in race.order] == [b"bo", b"ana", b"bea"]
```

`bisect_left` finds a position by halving the list again and again. A million members take about 20 comparisons.

**Print scores as Redis does.** Whole numbers have no decimal point, and other numbers use the shortest text that reads back as the same float.

```python
import math

def show_score(score):
    if math.isinf(score):
        return "inf" if score > 0 else "-inf"
    if score == int(score) and abs(score) < 1e17:
        return str(int(score))
    return repr(score)

assert [show_score(s) for s in (10.0, 20.5, 0.1, -3.0)] == ["10", "20.5", "0.1", "-3"]
```

Check for infinity first: `int()` fails on it.

**Reuse your range function.** `ZRANGE` counts positions just as `LRANGE` does. For `REV`, reverse the order first and then take the range.

**Remove empty sets.** When the last member goes, the key goes too, as with lists.

## All or nothing

`ZADD z 1 a oops b` has a bad second score. It must not add `a` and then fail. Check all the input first, then change the data. Do this in every command: a command that returns an error should leave no trace.

## What Redis uses

Inserting into a sorted array moves everything after the new item, which is O(n). Redis uses a skip list: a linked list with extra lanes, where each node is given a random number of lanes. Searches start in the fastest lane and drop down as they get close, taking O(log n) steps on average. Each link also stores how many nodes it jumps over, which gives the rank without counting.

A sorted array is fine here, since moving memory is quick.

## Check

```
python check.py 4
```

## Test yourself

<details><summary>Why keep the dictionary, if the ordered list holds the scores as well?</summary>

To find a member in the ordered list by name you would have to look at every pair. The dictionary gives the score at once, and with the score you can search by halving.
</details>

<details><summary>Two members have the same score. Is their order random?</summary>

No. They are ordered by name, byte by byte. The same data always comes back in the same order, which matters when a client reads a long set page by page.
</details>

<details><summary>What would go wrong if "not a number" were allowed as a score?</summary>

Every comparison with it is false, so it is neither before nor after any other score. Searching by halving relies on a consistent order, and one such value could hide its neighbours.
</details>

## Go further

Write the skip list. Put it behind the same `add`, `remove` and `rank` functions and time both with 1,000, 100,000 and 1,000,000 members. Find out where it starts to win.

Reference: `SortedSet` in [keyspace.py](../reference/keyspace.py), [sortedsets.py](../reference/commands/sortedsets.py). Manual: [Sorted sets](https://redis.io/docs/latest/develop/data-types/sorted-sets/).
