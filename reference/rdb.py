"""Snapshots in the RDB file format."""
import os
import struct
from collections import deque

from .keyspace import SortedSet, Stream
from .protocol import encode_command, parse_command

STRING, LIST, ZSET = 0, 1, 5
AUX, RESIZE, EXPIRE_MS, EXPIRE_S, SELECT_DB, END = 0xFA, 0xFB, 0xFC, 0xFD, 0xFE, 0xFF

# The real stream encoding is a format of its own. We keep streams as XADD
# commands in an auxiliary field, which other RDB readers skip.
STREAM_FIELD = b"kvlab-streams"


class BadSnapshot(Exception):
    pass


def _crc_table():
    table = []
    for byte in range(256):
        for _ in range(8):
            byte = (byte >> 1) ^ (0x95AC9329AC4BC9B5 if byte & 1 else 0)
        table.append(byte)
    return table


_CRC = _crc_table()


def crc64(data) -> int:
    crc = 0
    for byte in data:
        crc = _CRC[(crc ^ byte) & 0xFF] ^ (crc >> 8)
    return crc


# --- writing ------------------------------------------------------------------

def _length(n) -> bytes:
    if n < 1 << 6:
        return bytes([n])
    if n < 1 << 14:
        return struct.pack(">H", 0x4000 | n)
    if n < 1 << 32:
        return b"\x80" + struct.pack(">I", n)
    return b"\x81" + struct.pack(">Q", n)


def _string(data) -> bytes:
    return _length(len(data)) + data


def _value(value):
    if isinstance(value, bytes):
        return STRING, _string(value)
    if isinstance(value, deque):
        return LIST, _length(len(value)) + b"".join(map(_string, value))
    pairs = (_string(m) + struct.pack("<d", s) for s, m in value.order)
    return ZSET, _length(len(value)) + b"".join(pairs)


def dump(keys) -> bytes:
    out = [b"REDIS0011", bytes([AUX]), _string(b"redis-ver"), _string(b"7.2.0")]
    live = keys.live_keys()
    streams = [k for k in live if isinstance(keys.data[k], Stream)]
    if streams:
        log = b"".join(_stream_commands(k, keys) for k in streams)
        out += [bytes([AUX]), _string(STREAM_FIELD), _string(log)]
    plain = [k for k in live if k not in set(streams)]
    if plain:
        timed = sum(k in keys.deadlines for k in plain)
        out += [bytes([SELECT_DB, 0, RESIZE]), _length(len(plain)), _length(timed)]
    for key in plain:
        if key in keys.deadlines:
            out.append(bytes([EXPIRE_MS]) + struct.pack("<Q", keys.deadlines[key]))
        kind, body = _value(keys.data[key])
        out.append(bytes([kind]) + _string(key) + body)
    out.append(bytes([END]))
    body = b"".join(out)
    return body + struct.pack("<Q", crc64(body))


def _stream_commands(key, keys):
    stream = keys.data[key]
    out = [encode_command([b"XADD", key, "%d-%d" % i, *f])
           for i, f in zip(stream.ids, stream.fields)]
    if key in keys.deadlines:
        out.append(encode_command([b"PEXPIREAT", key, keys.deadlines[key]]))
    return b"".join(out)


def save(path, data):
    """Write beside the target, then rename, so a crash cannot leave half a file."""
    temporary = path.with_name(path.name + ".tmp")
    with open(temporary, "wb") as f:
        f.write(data)
        f.flush()
        os.fsync(f.fileno())
    os.replace(temporary, path)


# --- reading ------------------------------------------------------------------

class Reader:
    def __init__(self, data):
        self.data, self.pos = data, 0

    def take(self, n) -> bytes:
        if self.pos + n > len(self.data):
            raise BadSnapshot("the file ends too early")
        self.pos += n
        return self.data[self.pos - n:self.pos]

    def byte(self) -> int:
        return self.take(1)[0]

    def length(self):
        """Returns (number, is_special). The top two bits pick the layout."""
        first = self.byte()
        kind = first >> 6
        if kind == 0:
            return first & 0x3F, False
        if kind == 1:
            return (first & 0x3F) << 8 | self.byte(), False
        if kind == 3:
            return first & 0x3F, True
        if first == 0x80:
            return struct.unpack(">I", self.take(4))[0], False
        if first == 0x81:
            return struct.unpack(">Q", self.take(8))[0], False
        raise BadSnapshot(f"unknown length byte {first:#x}")

    def string(self) -> bytes:
        n, special = self.length()
        if not special:
            return self.take(n)
        if n in (0, 1, 2):        # small integers are stored in 1, 2 or 4 bytes
            return str(int.from_bytes(self.take(1 << n), "little", signed=True)).encode()
        if n == 3:
            packed, size = self.length()[0], self.length()[0]
            return lzf_decompress(self.take(packed), size)
        raise BadSnapshot(f"unknown string encoding {n}")


def lzf_decompress(data, size) -> bytes:
    out, i = bytearray(), 0
    try:
        while i < len(data):
            control = data[i]
            i += 1
            if control < 32:      # copy the next control+1 bytes as they are
                out += data[i:i + control + 1]
                i += control + 1
                continue
            length = control >> 5
            if length == 7:
                length += data[i]
                i += 1
            start = len(out) - ((control & 0x1F) << 8 | data[i]) - 1
            i += 1
            if start < 0:
                raise BadSnapshot("bad LZF reference")
            for k in range(length + 2):   # may overlap what we are writing
                out.append(out[start + k])
    except IndexError:
        raise BadSnapshot("truncated LZF data") from None
    if len(out) != size:
        raise BadSnapshot("LZF data has the wrong size")
    return bytes(out)


def load(data, server):
    """Fill the server's keyspace from a snapshot."""
    r, keys = Reader(data), server.keys
    if r.take(5) != b"REDIS" or not r.take(4).isdigit():
        raise BadSnapshot("this is not an RDB file")
    deadline, streams = None, b""
    while True:
        op = r.byte()
        if op == END:
            break
        if op == AUX:
            name, value = r.string(), r.string()
            if name == STREAM_FIELD:
                streams = value
        elif op == SELECT_DB:
            if r.length()[0] != 0:
                raise BadSnapshot("only database 0 is supported")
        elif op == RESIZE:
            r.length(), r.length()
        elif op == EXPIRE_MS:
            deadline = struct.unpack("<Q", r.take(8))[0]
        elif op == EXPIRE_S:
            deadline = struct.unpack("<I", r.take(4))[0] * 1000
        else:
            key = r.string()
            keys.put(key, _read_value(r, op))
            if deadline is not None:
                keys.set_deadline(key, deadline)
            deadline = None
    end = r.pos
    if len(data) >= end + 8:      # a checksum of zero means "not computed"
        expected = struct.unpack("<Q", r.take(8))[0]
        if expected and expected != crc64(data[:end]):
            raise BadSnapshot("the checksum does not match")
    _load_streams(streams, server)


def _read_value(r, kind):
    if kind == STRING:
        return r.string()
    if kind == LIST:
        return deque(r.string() for _ in range(r.length()[0]))
    if kind == ZSET:
        result = SortedSet()
        for _ in range(r.length()[0]):
            member = r.string()
            result.add(member, struct.unpack("<d", r.take(8))[0])
        return result
    raise BadSnapshot(f"value type {kind} is not supported")


def _load_streams(log, server):
    from .server import Session
    session, pos = Session(internal=True), 0
    while pos < len(log):
        parsed = parse_command(log, pos)
        if parsed is None:
            raise BadSnapshot("truncated stream data")
        args, pos = parsed
        server.dispatch(session, args)
