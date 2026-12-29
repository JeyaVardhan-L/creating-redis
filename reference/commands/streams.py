from bisect import bisect_left, bisect_right

from ..keyspace import Stream, now_ms
from ..protocol import NULL_ARRAY, ReplyError
from .registry import SYNTAX, command, integer

BAD_ID = "ERR Invalid stream ID specified as stream command argument"
LAST = (1 << 64) - 1


def parse_id(raw, missing_sequence):
    parts = raw.split(b"-")
    if len(parts) > 2 or not all(
            p.isdigit() and len(p) <= 20 and int(p) <= LAST for p in parts):
        raise ReplyError(BAD_ID)
    return int(parts[0]), int(parts[1]) if len(parts) == 2 else missing_sequence


def show(entry_id):
    return "%d-%d" % entry_id


def next_id(raw, last):
    """Work out the ID for a new entry: *, 123-* or a full ID."""
    if raw == b"*":
        # If the clock went backwards, stay on the last millisecond.
        ms = max(now_ms(), last[0])
    elif raw.endswith(b"-*"):
        ms = parse_id(raw[:-2], 0)[0]
    else:
        new = parse_id(raw, 0)
        if new == (0, 0):
            raise ReplyError("ERR The ID specified in XADD must be greater than 0-0")
        if new <= last:
            raise ReplyError("ERR The ID specified in XADD is equal or smaller than "
                             "the target stream top item")
        return new
    if ms < last[0]:
        raise ReplyError("ERR The ID specified in XADD is equal or smaller than "
                         "the target stream top item")
    return ms, last[1] + 1 if ms == last[0] else 0


@command("XADD", -5, write=True)
def xadd(server, session, args):
    key, raw_id, *fields = args
    if len(fields) % 2:
        raise ReplyError("ERR wrong number of arguments for 'xadd' command")
    stream = server.keys.get(key, Stream)
    entry_id = next_id(raw_id, stream.last_id if stream else (0, 0))
    server.keys.get_or_create(key, Stream).append(entry_id, fields)
    server.keys.changed(key)
    # A replica must store the ID we chose, not make up its own.
    server.rewrite = [b"XADD", key, show(entry_id), *fields]
    return show(entry_id)


@command("XLEN", 2)
def xlen(server, session, args):
    return len(server.keys.get(args[0], Stream) or ())


def entries(stream, low, high, count=None):
    high = high if count is None else min(high, low + count)
    return [[show(stream.ids[i]), stream.fields[i]] for i in range(low, high)]


@command("XRANGE", -4)
def xrange(server, session, args):
    key, start, end, *options = args
    count = None
    if options:
        if len(options) != 2 or options[0].upper() != b"COUNT":
            raise ReplyError(SYNTAX)
        count = max(integer(options[1]), 0)
    # "(" leaves the bound itself out.
    find_low = bisect_right if start.startswith(b"(") else bisect_left
    find_high = bisect_left if end.startswith(b"(") else bisect_right
    start = (0, 0) if start == b"-" else parse_id(start.removeprefix(b"("), 0)
    end = (LAST, LAST) if end == b"+" else parse_id(end.removeprefix(b"("), LAST)
    stream = server.keys.get(key, Stream)
    if stream is None:
        return []
    return entries(stream, find_low(stream.ids, start), find_high(stream.ids, end), count)


@command("XREAD", -4)
def xread(server, session, args):
    from ..server import Block
    count = block = None
    words = list(args)
    while words and words[0].upper() != b"STREAMS":
        option = words.pop(0).upper()
        if option not in (b"COUNT", b"BLOCK") or not words:
            raise ReplyError(SYNTAX)
        value = integer(words.pop(0))
        if option == b"COUNT":
            count = value if value > 0 else None
        elif value < 0:
            raise ReplyError("ERR timeout is negative")
        else:
            block = value
    names = words[1:]
    if not names or len(names) % 2:
        raise ReplyError("ERR Unbalanced 'xread' list of streams: for each stream key "
                         "an ID, '+', or '$' must be specified.")
    half = len(names) // 2
    wanted = []
    for key, raw in zip(names[:half], names[half:]):
        stream = server.keys.get(key, Stream)
        if raw == b"$":       # fixed now, not each time we wake up
            after = stream.last_id if stream else (0, 0)
        else:
            after = parse_id(raw, 0)
        wanted.append((key, after))

    def attempt():
        found = []
        for key, after in wanted:
            stream = server.keys.get(key, Stream)
            if stream and stream.last_id > after:
                low = bisect_right(stream.ids, after)
                found.append([key, entries(stream, low, len(stream), count)])
        return found or None

    reply = attempt()
    if reply is not None:
        return reply
    if block is None:
        return NULL_ARRAY
    return Block(names[:half], attempt, block / 1000 or None, lambda: NULL_ARRAY)
