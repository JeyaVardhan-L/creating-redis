from .harness import Lesson


class Bits(Lesson):
    def test_bits_and_strings_are_the_same_value(self):
        for offset in (1, 2, 4):              # 01101000 is the letter h
            self.assertEqual(self.c("SETBIT", "k", offset, 1), 0)
        self.assertEqual(self.c("GET", "k"), b"h")
        self.assertEqual(self.c("TYPE", "k"), "string")
        self.c("SET", "k", "h")
        self.assertEqual("".join(str(self.c("GETBIT", "k", i)) for i in range(8)), "01101000")

    def test_setbit_returns_the_old_bit(self):
        self.assertEqual([self.c("SETBIT", "k", 7, b) for b in (1, 0, 1)], [0, 1, 0])

    def test_growth_and_reading_past_the_end(self):
        self.c("SETBIT", "k", 23, 1)
        self.assertEqual(self.c("GET", "k"), b"\0\0\x01")
        self.assertEqual(self.c("GETBIT", "k", 10_000), 0)
        self.assertEqual(self.c("GETBIT", "none", 0), 0)

    def test_bad_input(self):
        self.assertFails(self.c("SETBIT", "k", -1, 1), "ERR bit offset")
        self.assertFails(self.c("SETBIT", "k", 2**32, 1), "ERR bit offset")
        self.assertFails(self.c("SETBIT", "k", 0, 2), "ERR bit is not")

    def test_count(self):
        self.c("SET", "k", b"\xff\x00\x0f")
        self.assertEqual(self.c("BITCOUNT", "k"), 12)
        self.assertEqual(self.c("BITCOUNT", "k", 1, -1), 4)
        self.assertEqual(self.c("BITCOUNT", "k", 6, 21, "BIT"), 4)
        self.assertEqual(self.c("BITCOUNT", "none"), 0)

    def test_combining(self):
        self.c("SET", "a", b"\xf0\xff")
        self.c("SET", "b", b"\x3c")
        for name, want in (("AND", b"\x30\x00"), ("OR", b"\xfc\xff"), ("XOR", b"\xcc\xff")):
            self.assertEqual(self.c("BITOP", name, "out", "a", "b"), 2)
            self.assertEqual(self.c("GET", "out"), want)
        self.c("BITOP", "NOT", "out", "a")
        self.assertEqual(self.c("GET", "out"), b"\x0f\x00")
        self.assertEqual(self.c("BITOP", "OR", "out", "no", "nope"), 0)
        self.assertEqual(self.c("EXISTS", "out"), 0)
