import time
from .harness import NULL_ARRAY, Lesson, pack


class Lists(Lesson):
    def test_push_at_both_ends(self):
        self.assertEqual(self.c("RPUSH", "q", "c", "d"), 2)
        self.assertEqual(self.c("LPUSH", "q", "b", "a"), 4)
        self.assertEqual(self.c("LRANGE", "q", 0, -1), [b"a", b"b", b"c", b"d"])
        self.assertEqual(self.c("LLEN", "q"), 4)
        self.assertEqual(self.c("TYPE", "q"), "list")

    def test_ranges(self):
        self.c("RPUSH", "q", *"abcde")
        for start, stop, want in [(1, 2, b"bc"), (-2, -1, b"de"), (0, 99, b"abcde"),
                                  (-99, 1, b"ab"), (3, 1, b""), (9, 10, b""), (0, -9, b"")]:
            with self.subTest(start=start, stop=stop):
                self.assertEqual(b"".join(self.c("LRANGE", "q", start, stop)), want)
        self.assertEqual(self.c("LRANGE", "none", 0, -1), [])

    def test_pops(self):
        self.c("RPUSH", "q", *"abcd")
        self.assertEqual(self.c("LPOP", "q"), b"a")
        self.assertEqual(self.c("RPOP", "q"), b"d")
        self.assertEqual(self.c("LPOP", "q", 5), [b"b", b"c"])
        self.assertIsNone(self.c("LPOP", "q"))

    def test_an_emptied_list_is_gone(self):
        self.c("RPUSH", "q", 1)
        self.c("LPOP", "q")
        self.assertEqual(self.c("EXISTS", "q"), 0)

    def test_types_do_not_mix(self):
        self.c("SET", "s", 1)
        self.assertFails(self.c("RPUSH", "s", 1), "WRONGTYPE")
        self.c("RPUSH", "q", 1)
        self.assertFails(self.c("GET", "q"), "WRONGTYPE")
        self.assertEqual(self.c("SET", "q", "now a string"), "OK")

    def test_blocking_pop_with_something_there(self):
        self.c("RPUSH", "second", "x")
        self.assertEqual(self.c("BLPOP", "first", "second", 0), [b"second", b"x"])

    def test_blocked_clients_are_served_in_order(self):
        early, late = self.client(), self.client()
        early.send("BLPOP", "q", 0)
        time.sleep(0.1)
        late.send("BLPOP", "q", 0)
        time.sleep(0.1)
        self.assertEqual(self.c("RPUSH", "q", "one", "two", "three"), 3)
        self.assertEqual(early.read(), [b"q", b"one"])
        self.assertEqual(late.read(), [b"q", b"two"])
        self.assertEqual(self.c("LRANGE", "q", 0, -1), [b"three"])

    def test_blocking_pop_gives_up(self):
        began = time.monotonic()
        self.assertEqual(self.c("BLPOP", "q", 0.2), NULL_ARRAY)
        self.assertGreaterEqual(time.monotonic() - began, 0.18)
        self.assertEqual(self.c("RPUSH", "q", "kept"), 1)
        self.assertEqual(self.c("LLEN", "q"), 1)

    def test_nothing_is_handed_to_a_client_that_left(self):
        gone = self.client()
        gone.send("BLPOP", "q", 0)
        time.sleep(0.1)
        gone.close()
        time.sleep(0.1)
        self.c("RPUSH", "q", "precious")
        self.assertEqual(self.c("LPOP", "q"), b"precious")

    def test_naming_a_key_twice_takes_one_item(self):
        other = self.client()
        other.send("BLPOP", "q", "q", 0)
        time.sleep(0.1)
        self.c("RPUSH", "q", "a", "b")
        self.assertEqual(other.read(), [b"q", b"a"])
        self.assertTrue(other.silent())
        self.assertEqual(self.c("LRANGE", "q", 0, -1), [b"b"])

    def test_commands_behind_a_blocked_one_wait_their_turn(self):
        other = self.client()
        other.send_raw(pack("BLPOP", "q", 0) + pack("ECHO", "after"))
        self.assertTrue(other.silent())
        self.c("RPUSH", "q", "v")
        self.assertEqual([other.read(), other.read()], [[b"q", b"v"], b"after"])
