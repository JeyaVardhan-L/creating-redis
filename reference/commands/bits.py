"""Bit operations on ordinary string values. Bit 0 is the leftmost bit."""
from ..protocol import ReplyError
from .registry import SYNTAX, command, integer, span

MAX_OFFSET = 512 * 1024 * 1024 * 8


def bit_offset(raw):
    error = "ERR bit offset is not an integer or out of range"
    offset = integer(raw, error)
    if not 0 <= offset < MAX_OFFSET:
        raise ReplyError(error)
    return offset


@command("SETBIT", 4, write=True)
def setbit(server, session, args):
    key, offset = args[0], bit_offset(args[1])
    if args[2] not in (b"0", b"1"):
        raise ReplyError("ERR bit is not an integer or out of range")
    data = bytearray(server.keys.get(key, bytes) or b"")
    index, mask = offset // 8, 0x80 >> offset % 8
    if index >= len(data):
        data.extend(bytes(index + 1 - len(data)))
    old = int(bool(data[index] & mask))
    data[index] = data[index] | mask if args[2] == b"1" else data[index] & ~mask
    server.keys.put(key, bytes(data), keep_deadline=True)
    return old


@command("GETBIT", 3)
def getbit(server, session, args):
    offset = bit_offset(args[1])
    data = server.keys.get(args[0], bytes) or b""
    index = offset // 8
    return data[index] >> (7 - offset % 8) & 1 if index < len(data) else 0


@command("BITCOUNT", -2)
def bitcount(server, session, args):
    key, *limits = args
    if len(limits) not in (0, 2, 3):
        raise ReplyError(SYNTAX)
    unit = limits[2].upper() if len(limits) == 3 else b"BYTE"
    if unit not in (b"BYTE", b"BIT"):
        raise ReplyError(SYNTAX)
    limits = [integer(x) for x in limits[:2]]
    data = server.keys.get(key, bytes) or b""
    if not limits:
        return int.from_bytes(data).bit_count()
    if unit == b"BYTE":
        low, high = span(*limits, len(data))
        return int.from_bytes(data[low:high]).bit_count()
    size = len(data) * 8
    low, high = span(*limits, size)
    window = int.from_bytes(data) >> (size - high) & ((1 << (high - low)) - 1)
    return window.bit_count()


@command("BITOP", -4, write=True)
def bitop(server, session, args):
    operation, target, *sources = args
    operation = operation.upper()
    if operation not in (b"AND", b"OR", b"XOR", b"NOT"):
        raise ReplyError(SYNTAX)
    if operation == b"NOT" and len(sources) != 1:
        raise ReplyError("ERR BITOP NOT must be called with a single source key.")
    values = [server.keys.get(k, bytes) or b"" for k in sources]
    size = max(map(len, values))
    # Shorter values count as if zeros followed them.
    numbers = [int.from_bytes(v.ljust(size, b"\0")) for v in values]
    result = numbers[0]
    if operation == b"NOT":
        result ^= (1 << size * 8) - 1
    for n in numbers[1:]:
        if operation == b"AND":
            result &= n
        elif operation == b"OR":
            result |= n
        else:
            result ^= n
    if size:
        server.keys.put(target, result.to_bytes(size))
    else:
        server.keys.delete(target)
    return size
