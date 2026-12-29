import struct
import time
from .harness import Lesson


def build(*records):
    """An RDB file with no checksum, assembled by hand from the format's rules."""
    return (b"REDIS0011" + b"\xfa\x09redis-ver\x057.2.0" + b"\xfe\x00"
            + b"\xfb" + bytes([len(records), 0]) + b"".join(records) + b"\xff" + bytes(8))


def text(value):
    return bytes([len(value)]) + value


class Snapshots(Lesson):
    options = ("--dbfilename", "data.rdb")

    def reload(self, data=None):
        self.server.kill()
        if data is not None:
            (self.folder / "data.rdb").write_bytes(data)
        self.server = self.start(*self.options)
        self.c = self.client()

    def test_settings(self):
        self.assertEqual(self.c("CONFIG", "GET", "dbfilename"), [b"dbfilename", b"data.rdb"])
        self.assertEqual(self.c("CONFIG", "GET", "dir")[0], b"dir")

    def test_a_missing_file_means_an_empty_server(self):
        self.assertEqual(self.c("KEYS", "*"), [])

    def test_strings(self):
        self.reload(build(b"\x00" + text(b"fruit") + text(b"plum"),
                          b"\x00" + text(b"empty") + text(b"")))
        self.assertEqual(sorted(self.c("KEYS", "*")), [b"empty", b"fruit"])
        self.assertEqual(self.c("GET", "fruit"), b"plum")
        self.assertEqual(self.c("GET", "empty"), b"")

    def test_every_length_layout(self):
        middle, large = b"m" * 700, b"L" * 20_000
        self.reload(build(b"\x00" + text(b"mid") + struct.pack(">H", 0x4000 | 700) + middle,
                          b"\x00" + text(b"big") + b"\x80" + struct.pack(">I", 20_000) + large))
        self.assertEqual(self.c("GET", "mid"), middle)
        self.assertEqual(self.c("GET", "big"), large)

    def test_packed_integers_and_compression(self):
        self.reload(build(b"\x00" + text(b"i8") + b"\xc0\x85",
                          b"\x00" + text(b"i16") + b"\xc1\x39\x30",
                          b"\x00" + text(b"i32") + b"\xc2" + struct.pack("<i", -70_000),
                          b"\x00" + text(b"lzf") + b"\xc3\x05\x14" + b"\x00a\xe0\x0a\x00"))
        self.assertEqual([self.c("GET", k) for k in ("i8", "i16", "i32", "lzf")],
                         [b"-123", b"12345", b"-70000", b"a" * 20])

    def test_expiry(self):
        now = int(time.time())
        self.reload(build(b"\xfc" + struct.pack("<Q", (now - 9) * 1000) + b"\x00\x03old\x011",
                          b"\xfd" + struct.pack("<I", now + 100) + b"\x00\x03new\x012",
                          b"\x00\x04none\x013"))
        self.assertIsNone(self.c("GET", "old"))
        self.assertIn(self.c("TTL", "new"), range(95, 102))
        self.assertEqual(self.c("TTL", "none"), -1)

    def test_save_and_load_every_type(self):
        self.c("SET", "s", "v" * 300, "EX", 500)
        self.c("RPUSH", "l", *range(100))
        self.c("ZADD", "z", 1.25, "a", "inf", "b")
        self.c("XADD", "x", "3-4", "f", "v")
        self.assertEqual(self.c("SAVE"), "OK")
        self.c("SET", "unsaved", 1)
        self.reload()
        self.assertEqual(self.c("GET", "s"), b"v" * 300)
        self.assertGreater(self.c("TTL", "s"), 400)
        self.assertEqual(self.c("LLEN", "l"), 100)
        self.assertEqual(self.c("ZRANGE", "z", 0, -1, "WITHSCORES"),
                         [b"a", b"1.25", b"b", b"inf"])
        self.assertEqual(self.c("XRANGE", "x", "-", "+"), [[b"3-4", [b"f", b"v"]]])
        self.assertIsNone(self.c("GET", "unsaved"))
