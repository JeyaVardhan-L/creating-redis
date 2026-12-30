# 4. Who is on top

Keep names in order of a number, and look up anyone's place straight away.

Nightowl wants a "hot tonight" board with the ten shows that have sold the most tickets. Sales come in all the time, so the order never sits still for long, and sorting everything again after each sale would be a lot of work for one small change.

Redis has a type for this called a *sorted set*. It holds names, gives each one a number called its *score*, and keeps the whole thing in order as you go.

## Two questions, two structures

People will ask this board two rather different things. One is "how many tickets did Luna sell?", where you have the name and want the number. A dictionary is perfect for that. The other is "which ten sold the most?", and for that you want a sorted list.

A dictionary can't tell you who's on top, and a sorted list is slow at finding Luna. So you keep both, and you make sure they always change together.

[Figure: The same data, twice](https://jeyavardhan-l.github.io/creating-redis/sorted-sets.html#twoviews) Sell some tickets for a show and step through what has to happen. Keep an eye on how the dictionary tells you where to look in the list.

The middle step is the one I'd look at twice. To move Luna, you first have to find her old pair in the sorted list, and that would be slow if you had to search for her name. But the dictionary knows her old score, so you know exactly which pair you're after.

If two names have the same score, they're ordered by name. That way the same data always comes back in the same order.

## Finding a place by halving

You already know how to search a sorted list if you've ever used a paper dictionary. You open it somewhere in the middle, see which half your word must be in, and forget about the other half.

[Figure: Searching by halving](https://jeyavardhan-l.github.io/creating-redis/sorted-sets.html#halving) Pick a number to look for and start looking. Each look rules out half of what's left.

With sixteen items this takes four or five looks. With a million items it's still only about twenty. Python has it ready for you in the `bisect` module.

## Step 1: one class holds both

Commands never touch the dictionary or the list themselves. They call `add` and `remove`, and those two methods make sure the pair stays in step.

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

There's a nice bit of luck in how Python compares pairs. It looks at the scores first and only looks at the names when the scores are equal, which is the order Redis wants.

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

Scores are decimal numbers, but whole ones are shown without the point, so you'll see `10` and never `10.0`.

```python add sorted_sets.py
def show_score(score):
    if math.isinf(score):
        return "inf" if score > 0 else "-inf"
    if score == int(score) and abs(score) < 1e17:
        return str(int(score))
    return repr(score)
```

Infinity gets checked first because `int()` crashes on it. It's a perfectly good score, too: anything with `+inf` always sorts last.

## Step 3: add all of it or none of it

Say a client sends `ZADD board 1 luna oops volt`. The second score is nonsense. You don't want to add `luna` and only then notice, so read and check all of the input before you change anything. It's worth doing this in every command you write, because then a command that fails leaves no mess behind.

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

`NX` only adds new names, `XX` only moves names that are already there, and `CH` makes the reply count both kinds.

## Step 4: ask

`ZRANGE` counts positions the same way as `LRANGE`, so you can use `positions` from chapter 3 again.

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

When you put something in the middle of a sorted array, everything after it has to shift over. For a small board you'd never notice. Redis is made for sets with millions of names, though, so it uses a *skip list*, which is a chain of items with express lanes on top. The higher the lane, the more items it skips.

[Figure: A skip list](https://jeyavardhan-l.github.io/creating-redis/sorted-sets.html#skiplist) Pick a target. The search starts in the top lane, goes right for as long as it can, and drops down a lane when the next stop would be too far.

It finds things about as fast as halving does. Adding an item only means changing a few links, and nothing has to shift over.

## Say it out loud

**In:** Why does a sorted set keep its data twice?

**Out:** Because it gets asked two kinds of questions. A dictionary gives you the score of a name right away, and an ordered structure gives you the top ten, a range or someone's rank. The dictionary also helps when a score changes, since it knows the old score and with that you can find the old pair quickly and move it.

## Test yourself

<details><summary>What would happen if "not a number" were allowed as a score?</summary>

Every comparison with it comes out false, so it's neither before nor after anything else. Halving only works if the order is clear, and one value like that could make its neighbours impossible to find. Redis refuses it, and so does your `decimal` function.
</details>

<details><summary>Two shows have sold the same number of tickets. Is their order random?</summary>

No, they're ordered by name, byte by byte. This means that a client reading a long board page by page won't see the same name twice just because of a tie.
</details>
