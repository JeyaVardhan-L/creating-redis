import fnmatch

from ..keyspace import TYPE_NAMES, now_ms
from ..protocol import OK, ReplyError, Simple
from .registry import INT64_MAX, INT64_MIN, SYNTAX, command, integer

UNITS = {b"EX": (1000, True), b"PX": (1, True), b"EXAT": (1000, False), b"PXAT": (1, False)}


def deadline_from(amount, unit, name):
    """An absolute deadline in milliseconds, from any of the four spellings."""
    scale, relative = UNITS[unit]
    deadline = amount * scale + (now_ms() if relative else 0)
    if not INT64_MIN <= deadline <= INT64_MAX:
        raise ReplyError(f"ERR invalid expire time in '{name}' command")
    return deadline


@command("SET", -3, write=True)
def set_(server, session, args):
    key, value, *options = args
    condition = deadline = None
    keep = want_old = False
    options = iter(options)
    for option in options:
        option = option.upper()
        if option in (b"NX", b"XX") and condition in (None, option):
            condition = option
        elif option == b"GET":
            want_old = True
        elif option == b"KEEPTTL" and deadline is None:
            keep = True
        elif option in UNITS and deadline is None and not keep:
            amount = next(options, None)
            if amount is None:
                raise ReplyError(SYNTAX)
            amount = integer(amount)
            if amount <= 0:
                raise ReplyError("ERR invalid expire time in 'set' command")
            deadline = deadline_from(amount, option, "set")
        else:
            raise ReplyError(SYNTAX)
    old = server.keys.get(key, bytes if want_old else None)
    if (condition == b"NX" and old is not None) or (condition == b"XX" and old is None):
        return old if want_old else None
    server.keys.put(key, value, keep_deadline=keep)
    if deadline is not None:
        server.keys.set_deadline(key, deadline)
    # Log the absolute time: "in 10 seconds" means something else after a restart.
    server.rewrite = [b"SET", key, value]
    if deadline is not None:
        server.rewrite += [b"PXAT", deadline]
    elif keep:
        server.rewrite.append(b"KEEPTTL")
    return old if want_old else OK


@command("GET", 2)
def get(server, session, args):
    return server.keys.get(args[0], bytes)


def add(server, key, amount):
    stored = server.keys.get(key, bytes)
    total = (0 if stored is None else integer(stored)) + amount
    if not INT64_MIN <= total <= INT64_MAX:
        raise ReplyError("ERR increment or decrement would overflow")
    server.keys.put(key, b"%d" % total, keep_deadline=True)
    return total


@command("INCR", 2, write=True)
def incr(server, session, args):
    return add(server, args[0], 1)


@command("DECR", 2, write=True)
def decr(server, session, args):
    return add(server, args[0], -1)


@command("INCRBY", 3, write=True)
def incrby(server, session, args):
    return add(server, args[0], integer(args[1]))


@command("DEL", -2, write=True)
def delete(server, session, args):
    return sum(server.keys.delete(key) for key in args)


@command("EXISTS", -2)
def exists(server, session, args):
    return sum(server.keys.get(key) is not None for key in args)


@command("TYPE", 2)
def type_(server, session, args):
    value = server.keys.get(args[0])
    return Simple("none" if value is None else TYPE_NAMES[type(value)])


@command("KEYS", 2)
def keys(server, session, args):
    pattern = args[0].decode("latin-1")
    return [k for k in server.keys.live_keys()
            if fnmatch.fnmatchcase(k.decode("latin-1"), pattern)]


@command("DBSIZE", 1)
def dbsize(server, session, args):
    return len(server.keys.live_keys())


@command("FLUSHALL", 1, write=True)
def flushall(server, session, args):
    server.keys.clear()
    return OK


def expire(server, key, raw, unit, name):
    deadline = deadline_from(integer(raw), unit, name)
    if server.keys.get(key) is None:
        return 0
    if deadline <= now_ms() and not server.keys.follow_writer:
        server.keys.delete(key)
        server.rewrite = [b"DEL", key]
    else:
        server.keys.set_deadline(key, deadline)
        server.rewrite = [b"PEXPIREAT", key, deadline]
    return 1


@command("EXPIRE", 3, write=True)
def expire_(server, session, args):
    return expire(server, *args, b"EX", "expire")


@command("PEXPIRE", 3, write=True)
def pexpire(server, session, args):
    return expire(server, *args, b"PX", "pexpire")


@command("PEXPIREAT", 3, write=True)
def pexpireat(server, session, args):
    return expire(server, *args, b"PXAT", "pexpireat")


@command("PERSIST", 2, write=True)
def persist(server, session, args):
    if server.keys.get(args[0]) is None or args[0] not in server.keys.deadlines:
        return 0
    server.keys.set_deadline(args[0], None)
    return 1


@command("PTTL", 2)
def pttl(server, session, args):
    if server.keys.get(args[0]) is None:
        return -2
    deadline = server.keys.deadlines.get(args[0])
    return -1 if deadline is None else max(deadline - now_ms(), 0)


@command("TTL", 2)
def ttl(server, session, args):
    left = pttl(server, session, args)
    return left if left < 0 else (left + 500) // 1000
