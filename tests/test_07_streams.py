import time
from .harness import NULL_ARRAY, Lesson


class Streams(Lesson):
    def fill(self):
        for i, ident in enumerate(("5-1", "5-2", "7-0", "9-3")):
            self.assertEqual(self.c("XADD", "log", ident, "n", i), ident.encode())

    def ids(self, *args):
        return [e[0].decode() for e in self.c("XRANGE", "log", *args)]

    def test_append_and_type(self):
        self.fill()
        self.assertEqual(self.c("TYPE", "log"), "stream")
        self.assertEqual(self.c("XLEN", "log"), 4)

    def test_ids_must_rise(self):
        self.fill()
        for bad in ("9-3", "9-2", "8-9"):
            self.assertFails(self.c("XADD", "log", bad, "a", 1), "ERR The ID specified in XADD is")
        self.assertFails(self.c("XADD", "new", "0-0", "a", 1), "ERR The ID specified in XADD must")
        self.assertFails(self.c("XADD", "new", "x-1", "a", 1), "ERR Invalid stream ID")
        self.assertFails(self.c("XADD", "new", "9" * 5000 + "-1", "a", 1), "ERR Invalid stream ID")
        self.assertEqual(self.c("EXISTS", "new"), 0)

    def test_the_server_can_pick_the_sequence(self):
        self.assertEqual(self.c("XADD", "s", "0-*", "a", 1), b"0-1")
        self.assertEqual(self.c("XADD", "s", "4-*", "a", 1), b"4-0")
        self.assertEqual(self.c("XADD", "s", "4-*", "a", 1), b"4-1")

    def test_the_server_can_pick_the_whole_id(self):
        before = time.time_ns() // 1_000_000
        seen = [tuple(map(int, self.c("XADD", "s", "*", "a", 1).split(b"-"))) for _ in range(50)]
        self.assertGreaterEqual(seen[0][0], before - 1)
        self.assertEqual(seen, sorted(set(seen)))

    def test_ranges(self):
        self.fill()
        self.assertEqual(self.ids("-", "+"), ["5-1", "5-2", "7-0", "9-3"])
        self.assertEqual(self.ids(5, 7), ["5-1", "5-2", "7-0"])
        self.assertEqual(self.ids("(5-1", "(9-3"), ["5-2", "7-0"])
        self.assertEqual(self.ids("-", "+", "COUNT", 1), ["5-1"])
        self.assertEqual(self.c("XRANGE", "log", "7", "7"), [[b"7-0", [b"n", b"2"]]])

    def test_read_after_an_id(self):
        self.fill()
        self.c("XADD", "other", "1-1", "x", "y")
        self.assertEqual(
            self.c("XREAD", "STREAMS", "log", "other", "7-0", "0"),
            [[b"log", [[b"9-3", [b"n", b"3"]]]], [b"other", [[b"1-1", [b"x", b"y"]]]]])
        self.assertEqual(self.c("XREAD", "STREAMS", "log", "9-3"), NULL_ARRAY)
        self.assertFails(self.c("XREAD", "STREAMS", "log", "other", "0"))

    def test_every_blocked_reader_gets_the_entry(self):
        self.fill()
        readers = [self.client(), self.client()]
        for r in readers:
            r.send("XREAD", "BLOCK", 0, "STREAMS", "log", "$")
            self.assertTrue(r.silent())
        self.c("XADD", "log", "10-0", "hello", "all")
        for r in readers:
            self.assertEqual(r.read(), [[b"log", [[b"10-0", [b"hello", b"all"]]]]])

    def test_blocked_read_gives_up(self):
        self.assertEqual(self.c("XREAD", "BLOCK", 80, "STREAMS", "log", "$"), NULL_ARRAY)
        self.assertEqual(self.c("PING"), "PONG")
