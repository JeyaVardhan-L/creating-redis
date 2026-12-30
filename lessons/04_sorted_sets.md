# 4. Who is on top

Keep names in order of a number, and find anyone's place at once.

Nightowl wants a "hot tonight" board: the ten shows that sold the most tickets, always up to date. Sales come in all the time, so the order keeps changing. Sorting everything again after each sale would be a waste.

A *sorted set* holds names, each with a number called its *score*, and it is always in order.

## Two questions, two structures

Look at what people ask:

- "How many tickets did Luna sell?" You know the name and want the number. That calls for a dictionary.
- "Which ten sold the most?" You want an order. That calls for a sorted list.

Neither structure is good at both, so keep both and always change them together.

[Figure: The same data, twice](https://jeyavardhan-l.github.io/creating-redis/sorted-sets.html#twoviews) Sell tickets for a show and step through what has to happen. The dictionary tells you where to look in the list.

The middle step is the clever one. To move Luna, you first have to find her old pair in the sorted list. You know her old score from the dictionary, so you know exactly which pair to look for.

When two names have the same score, they are ordered by name. The same data always comes back in the same order.

## Finding a place by halving

A sorted list can be searched the way you look up a word in a paper dictionary. Open it in the middle, see which half your word is in, and forget the other half.

[Figure: Searching by halving](https://jeyavardhan-l.github.io/creating-redis/sorted-sets.html#halving) Pick a number to look for and step. Each look throws half of what is left away.

Sixteen items take four or five looks. A million items take about twenty. Python has this ready in the `bisect` module.

## Step 1: one class holds both

Commands never touch the dictionary or the list themselves. They call `add` and `remove`, and those keep the two in step.

```python new sorted_sets.py
"""Names in order of a score."""
import math
from bisect import bisect_left, insort

from commands import MANY, command
from resp import ReplyError
from store import KINDS
from values import SYNTAX, decimal, positions, whole_number


class SortedSet:
    def __init__(self):
        self.scores = {}            # name -> score
        self.order = []             # (score, name), always sorted

    def __len__(self):
        return len(self.scores)

    def add(self, name, score):
        """Returns True if the name is new."""
        is_new = name not in self.scores
        if not is_new:
            self.remove(name)
        self.scores[name] = score
        insort(self.order, (score, name))
        return is_new

    def remove(self, name):
        if name not in self.scores:
            return False
        pair = (self.scores.pop(name), name)
        del self.order[bisect_left(self.order, pair)]
        return True

    def rank(self, name):
        if name not in self.scores:
            return None
        return bisect_left(self.order, (self.scores[name], name))


KINDS[SortedSet] = "zset"
```

Python compares pairs from left to right: first the scores, and if they are equal, the names. That is exactly the order you want, for free.

```python try
from sorted_sets import SortedSet

board = SortedSet()
for name, score in [(b"luna", 10), (b"volt", 20), (b"echo", 20)]:
    assert board.add(name, score)
assert [name for _, name in board.order] == [b"luna", b"echo", b"volt"]
assert not board.add(b"volt", 5)              # moved, not new
assert board.rank(b"volt") == 0
```

## Step 2: write scores the way Redis does

Scores are decimal numbers. Whole ones are shown without a point: `10`, not `10.0`.

```python add sorted_sets.py
def show_score(score):
    if math.isinf(score):
        return "inf" if score > 0 else "-inf"
    if score == int(score) and abs(score) < 1e17:
        return str(int(score))
    return repr(score)
```

Infinity is checked first, because `int()` fails on it. It is a useful score: `+inf` always sorts last.

## Step 3: add, with all or nothing

`ZADD board 1 luna oops volt` has a bad second score. It must not add `luna` and then fail. So check all the input first, and only then change data. Make this a habit in every command: an error leaves no trace.

```python add sorted_sets.py
def add_all(server, key, pairs, flags=()):
    """Add (score, name) pairs. Chapter 5 uses this as well."""
    known = server.store.get(key, SortedSet)
    if known is None and b"XX" in flags:
        return 0
    names = server.store.get_or_create(key, SortedSet)
    added = moved = 0
    for score, name in pairs:
        old = names.scores.get(name)
        if old is None and b"XX" in flags:
            continue
        if old is not None and b"NX" in flags:
            continue
        if names.add(name, score):
            added += 1
        elif old != score:
            moved += 1
    if added or moved:
        server.store.changed(key)
    return added + moved if b"CH" in flags else added


@command("ZADD", 3, MANY, writes=True)
def zadd(server, session, key, *words):
    words, flags = list(words), set()
    while words and words[0].upper() in (b"NX", b"XX", b"CH"):
        flags.add(words.pop(0).upper())
    if not words or len(words) % 2 or {b"NX", b"XX"} <= flags:
        raise ReplyError(SYNTAX)
    pairs = [(decimal(score), name)
             for score, name in zip(words[::2], words[1::2])]
    return add_all(server, key, pairs, flags)
```

`NX` only adds new names, `XX` only moves known ones, and `CH` makes the reply count both.

## Step 4: ask

`ZRANGE` counts positions exactly like `LRANGE`, so `positions` from chapter 3 does the work again.

```python add sorted_sets.py
@command("ZRANGE", 3, 5)
def zrange(server, session, key, start, stop, *options):
    options = {option.upper() for option in options}
    if not options <= {b"REV", b"WITHSCORES"}:
        raise ReplyError(SYNTAX)
    start, stop = whole_number(start), whole_number(stop)
    names = server.store.get(key, SortedSet)
    if names is None:
        return []
    order = names.order[::-1] if b"REV" in options else names.order
    low, high = positions(start, stop, len(order))
    reply = []
    for score, name in order[low:high]:
        reply.append(name)
        if b"WITHSCORES" in options:
            reply.append(show_score(score))
    return reply


@command("ZRANK", 2)
def zrank(server, session, key, name):
    names = server.store.get(key, SortedSet)
    return names.rank(name) if names else None


@command("ZSCORE", 2)
def zscore(server, session, key, name):
    names = server.store.get(key, SortedSet)
    if names is None or name not in names.scores:
        return None
    return show_score(names.scores[name])


@command("ZCARD", 1)
def zcard(server, session, key):
    return len(server.store.get(key, SortedSet) or ())


@command("ZREM", 2, MANY, writes=True)
def zrem(server, session, key, *gone):
    names = server.store.get(key, SortedSet)
    if names is None:
        return 0
    removed = sum(names.remove(name) for name in gone)
    if removed:
        server.store.changed(key)
    return removed
```

```python imports main.py
import sorted_sets
```

## See it work

```
python talk.py
6379> ZADD board 120 luna 340 volt 95 echo
(number) 3
6379> ZRANGE board 0 1 REV WITHSCORES
1) "volt"
2) "340"
3) "luna"
4) "120"
6379> ZRANK board luna
(number) 1
```

```
python check.py 4
```

## What Redis does instead

Putting something into the middle of a sorted array moves everything after it. For small boards that is quick. Redis is built for millions of names and uses a *skip list*: a chain of items with extra lanes on top. The higher the lane, the more items it jumps over.

[Figure: A skip list](https://jeyavardhan-l.github.io/creating-redis/sorted-sets.html#skiplist) Pick a target. The search starts in the top lane, goes right while it can, and drops one lane when the next stop would be too far.

It finds things about as fast as halving does, and adding an item changes a few links and moves nothing.

## Say it out loud

**In:** Why does a sorted set keep its data twice?

**Out:** Because two kinds of questions are asked. A dictionary gives the score of a name at once. An ordered structure gives the top ten, a range or a rank. The dictionary also helps to update the order: it knows the old score, and with that the old pair can be found quickly and moved.

## Test yourself

<details><summary>What if "not a number" were allowed as a score?</summary>

Every comparison with it is false, so it is neither before nor after anything. Halving needs a clear order, and one such value could hide its neighbours. Redis refuses it, and so does `decimal`.
</details>

<details><summary>Two shows sold the same number of tickets. Is their order random?</summary>

No. They are ordered by name, byte by byte. A client that reads a long board page by page never sees a name twice for that reason.
</details>
