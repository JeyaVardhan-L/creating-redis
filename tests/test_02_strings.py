import time
from .harness import Lesson


class Strings(Lesson):
    def test_store_and_fetch(self):
        self.assertEqual(self.c("SET", "city", "Oslo"), "OK")
        self.assertEqual(self.client()("GET", "city"), b"Oslo")
        self.assertIsNone(self.c("GET", "nowhere"))

    def test_an_empty_value_is_not_a_missing_one(self):
        self.c("SET", "blank", "")
        self.assertEqual(self.c("GET", "blank"), b"")
        self.assertEqual(self.c("EXISTS", "blank", "blank", "no"), 2)

    def test_values_expire(self):
        self.c("SET", "a", 1, "PX", 80)
        self.c("SET", "b", 1, "ex", 1)
        self.assertEqual(self.c("GET", "a"), b"1")
        time.sleep(0.15)
        self.assertIsNone(self.c("GET", "a"))
        self.assertEqual(self.c("TYPE", "a"), "none")
        self.assertEqual(self.c("GET", "b"), b"1")

    def test_a_plain_set_clears_the_old_expiry(self):
        self.c("SET", "a", 1, "PX", 80)
        self.c("SET", "a", 2)
        time.sleep(0.15)
        self.assertEqual(self.c("GET", "a"), b"2")

    def test_conditions(self):
        self.assertIsNone(self.c("SET", "k", 1, "XX"))
        self.assertEqual(self.c("SET", "k", 1, "NX"), "OK")
        self.assertIsNone(self.c("SET", "k", 2, "NX"))
        self.assertEqual(self.c("GET", "k"), b"1")
        self.assertFails(self.c("SET", "k", 1, "NX", "XX"))
        self.assertFails(self.c("SET", "k", 1, "PX", 0))

    def test_ttl(self):
        self.c("SET", "k", 1)
        self.assertEqual(self.c("TTL", "k"), -1)
        self.assertEqual(self.c("TTL", "none"), -2)
        self.assertEqual(self.c("EXPIRE", "k", 100), 1)
        self.assertEqual(self.c("TTL", "k"), 100)
        self.assertEqual(self.c("PERSIST", "k"), 1)
        self.assertEqual(self.c("PTTL", "k"), -1)
        self.assertEqual(self.c("EXPIRE", "k", -1), 1)
        self.assertIsNone(self.c("GET", "k"))

    def test_counting(self):
        self.assertEqual(self.c("INCR", "n"), 1)
        self.assertEqual(self.c("INCRBY", "n", 41), 42)
        self.assertEqual(self.c("DECR", "n"), 41)
        self.assertEqual(self.c("GET", "n"), b"41")

    def test_counting_keeps_the_expiry(self):
        self.c("SET", "n", 1, "EX", 100)
        self.c("INCR", "n")
        self.assertGreater(self.c("TTL", "n"), 90)

    def test_counting_refuses_other_text(self):
        for bad in ("ten", "1.5", " 1", "1_000", "", "-0", 2**63, "9" * 5000):
            self.c("SET", "n", bad)
            self.assertFails(self.c("INCR", "n"), "ERR value is not an integer")
        self.c("SET", "n", 2**63 - 1)
        self.assertFails(self.c("INCR", "n"), "ERR increment")

    def test_delete_counts_what_it_removed(self):
        self.c("SET", "a", 1)
        self.assertEqual(self.c("DEL", "a", "a", "b"), 1)
        self.assertEqual(self.c("TYPE", "a"), "none")

    def test_keys_matches_a_pattern(self):
        for k in ("user:1", "user:2", "job:1"):
            self.c("SET", k, 1)
        self.assertEqual(sorted(self.c("KEYS", "user:*")), [b"user:1", b"user:2"])
