from ..keyspace import SortedSet
from ..protocol import ReplyError
from .registry import SYNTAX, command, integer, number, show_number, span


@command("ZADD", -4, write=True)
def zadd(server, session, args):
    key, *rest = args
    flags = set()
    while rest and rest[0].upper() in (b"NX", b"XX", b"CH"):
        flags.add(rest.pop(0).upper())
    if not rest or len(rest) % 2:
        raise ReplyError(SYNTAX)
    if {b"NX", b"XX"} <= flags:
        raise ReplyError("ERR XX and NX options at the same time are not compatible")
    # Check every score before touching anything, so an error changes nothing.
    pairs = [(number(s), m) for s, m in zip(rest[::2], rest[1::2])]
    return add_members(server, key, pairs, flags)


def add_members(server, key, pairs, flags=frozenset()):
    existing = server.keys.get(key, SortedSet)
    if existing is None and b"XX" in flags:
        return 0
    zset = server.keys.get_or_create(key, SortedSet)
    added = updated = 0
    for score, member in pairs:
        old = zset.scores.get(member)
        if (old is None and b"XX" in flags) or (old is not None and b"NX" in flags):
            continue
        if old != score:
            if zset.add(member, score):
                added += 1
            else:
                updated += 1
    if added or updated:
        server.keys.changed(key)
    return added + updated if b"CH" in flags else added


@command("ZCARD", 2)
def zcard(server, session, args):
    return len(server.keys.get(args[0], SortedSet) or ())


@command("ZSCORE", 3)
def zscore(server, session, args):
    zset = server.keys.get(args[0], SortedSet)
    score = zset.scores.get(args[1]) if zset else None
    return None if score is None else show_number(score)


@command("ZRANK", 3)
def zrank(server, session, args):
    zset = server.keys.get(args[0], SortedSet)
    return zset.rank(args[1]) if zset else None


@command("ZRANGE", -4)
def zrange(server, session, args):
    key, start, stop, *options = args
    options = [o.upper() for o in options]
    if not set(options) <= {b"WITHSCORES", b"REV"}:
        raise ReplyError(SYNTAX)
    start, stop = integer(start), integer(stop)
    zset = server.keys.get(key, SortedSet)
    if zset is None:
        return []
    order = zset.order[::-1] if b"REV" in options else zset.order
    low, high = span(start, stop, len(order))
    if b"WITHSCORES" not in options:
        return [member for _, member in order[low:high]]
    return [x for score, member in order[low:high] for x in (member, show_number(score))]


@command("ZREM", -3, write=True)
def zrem(server, session, args):
    key, *members = args
    zset = server.keys.get(key, SortedSet)
    if zset is None:
        return 0
    removed = sum(zset.remove(m) for m in members)
    if removed:
        server.keys.changed(key)
    return removed
