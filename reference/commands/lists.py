from collections import deque
from itertools import islice

from ..protocol import NULL_ARRAY, ReplyError
from .registry import command, integer, span, timeout_seconds


def push(server, args, left):
    key, *values = args
    items = server.keys.get_or_create(key, deque)
    items.extendleft(values) if left else items.extend(values)
    length = len(items)
    server.keys.changed(key)
    return length      # counted before any blocked client takes its share


@command("RPUSH", -3, write=True)
def rpush(server, session, args):
    return push(server, args, left=False)


@command("LPUSH", -3, write=True)
def lpush(server, session, args):
    return push(server, args, left=True)


@command("LLEN", 2)
def llen(server, session, args):
    return len(server.keys.get(args[0], deque) or ())


@command("LRANGE", 4)
def lrange(server, session, args):
    start, stop = integer(args[1]), integer(args[2])
    items = server.keys.get(args[0], deque) or ()
    return list(islice(items, *span(start, stop, len(items))))


def pop(server, args, left):
    if len(args) > 2:
        raise ReplyError("ERR syntax error")
    count = integer(args[1]) if len(args) == 2 else None
    if count is not None and count < 0:
        raise ReplyError("ERR value is out of range, must be positive")
    items = server.keys.get(args[0], deque)
    if items is None:
        return None if count is None else NULL_ARRAY
    take = items.popleft if left else items.pop
    if count == 0:
        return []
    taken = [take() for _ in range(min(count or 1, len(items)))]
    server.keys.changed(args[0])
    return taken[0] if count is None else taken


@command("LPOP", -2, write=True)
def lpop(server, session, args):
    return pop(server, args, left=True)


@command("RPOP", -2, write=True)
def rpop(server, session, args):
    return pop(server, args, left=False)


def blocking_pop(server, args, left):
    from ..server import Block
    *keys, timeout = args
    timeout = timeout_seconds(timeout)

    def attempt():
        for key in keys:
            if server.keys.get(key, deque):
                value = pop(server, [key], left)
                # Replicas and the log see a plain pop. They must never wait.
                server.rewrite = [b"LPOP" if left else b"RPOP", key]
                return [key, value]
        return None

    reply = attempt()
    if reply is None:
        return Block(keys, attempt, timeout, lambda: NULL_ARRAY)
    return reply


@command("BLPOP", -3, write=True)
def blpop(server, session, args):
    return blocking_pop(server, args, left=True)


@command("BRPOP", -3, write=True)
def brpop(server, session, args):
    return blocking_pop(server, args, left=False)
