"""RESP2: turning bytes into commands, and Python values into replies."""


class ProtocolError(Exception):
    """The peer sent bytes that are not valid RESP. The connection must close."""


class ReplyError(Exception):
    """An error meant for the client. The first word is the error code."""


class Simple(str):
    """A status such as OK, sent as a simple string instead of a bulk string."""


class Raw(bytes):
    """Bytes that are already encoded."""


class ManyReplies(list):
    """Several top-level replies to one command (SUBSCRIBE a b c)."""


NULL_ARRAY = object()
NO_REPLY = object()
OK = Simple("OK")

MAX_LINE = 64 * 1024
MAX_ARGS = 1024 * 1024
MAX_BULK = 512 * 1024 * 1024


def encode(value) -> bytes:
    if value is None:
        return b"$-1\r\n"
    if value is NULL_ARRAY:
        return b"*-1\r\n"
    if value is NO_REPLY:
        return b""
    if isinstance(value, Raw):
        return bytes(value)
    if isinstance(value, ManyReplies):
        return b"".join(encode(v) for v in value)
    if isinstance(value, Simple):
        return b"+%s\r\n" % value.encode()
    if isinstance(value, ReplyError):
        text = str(value).replace("\r", " ").replace("\n", " ")
        return b"-%s\r\n" % text.encode("utf-8", "replace")
    if isinstance(value, int):
        return b":%d\r\n" % value
    if isinstance(value, str):
        value = value.encode()
    if isinstance(value, (bytes, bytearray)):
        return b"$%d\r\n%s\r\n" % (len(value), value)
    return b"*%d\r\n" % len(value) + b"".join(encode(v) for v in value)


def encode_command(args) -> bytes:
    return encode([a if isinstance(a, bytes) else str(a).encode() for a in args])


def _number(buf, pos, limit):
    """Read `<digits>\\r\\n` at pos. Returns (number, next position) or None."""
    end = buf.find(b"\r\n", pos)
    if end < 0:
        if len(buf) - pos > MAX_LINE:
            raise ProtocolError("too big length line")
        return None
    text = bytes(buf[pos:end])
    if (len(text) > 20 or not text.removeprefix(b"-").isdigit()
            or int(text) > limit):
        raise ProtocolError("invalid length")
    return int(text), end + 2


def parse_command(buf, pos=0):
    """Read one command at pos.

    Returns (args, next position), or None when the command has not fully
    arrived. TCP may cut a command anywhere, so None is an everyday result.
    """
    if pos >= len(buf):
        return None
    if buf[pos] != ord("*"):
        return _parse_inline(buf, pos)
    header = _number(buf, pos + 1, MAX_ARGS)
    if header is None:
        return None
    count, pos = header
    args = []
    for _ in range(count):
        if pos >= len(buf):
            return None
        if buf[pos] != ord("$"):
            raise ProtocolError("expected '$'")
        header = _number(buf, pos + 1, MAX_BULK)
        if header is None:
            return None
        size, pos = header
        if size < 0:
            raise ProtocolError("invalid bulk length")
        if len(buf) < pos + size + 2:
            return None
        if buf[pos + size:pos + size + 2] != b"\r\n":
            raise ProtocolError("bulk string is missing its terminator")
        args.append(bytes(buf[pos:pos + size]))
        pos += size + 2
    return args, pos


def _parse_inline(buf, pos):
    """Plain words on a line, so that telnet and netcat work."""
    end = buf.find(b"\n", pos)
    if end < 0:
        if len(buf) - pos > MAX_LINE:
            raise ProtocolError("too big inline request")
        return None
    return bytes(buf[pos:end]).split(), end + 1
