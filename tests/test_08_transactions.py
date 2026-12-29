import time
from .harness import NULL_ARRAY, Lesson


class Transactions(Lesson):
    def setUp(self):
        super().setUp()
        self.other = self.client()

    def test_nothing_runs_until_exec(self):
        self.assertEqual(self.c("MULTI"), "OK")
        self.assertEqual(self.c("SET", "k", 1), "QUEUED")
        self.assertEqual(self.c("INCR", "k"), "QUEUED")
        self.assertIsNone(self.other("GET", "k"))
        self.assertEqual(self.c("EXEC"), ["OK", 2])
        self.assertEqual(self.other("GET", "k"), b"2")

    def test_empty_and_misplaced(self):
        self.assertFails(self.c("EXEC"), "ERR EXEC without MULTI")
        self.assertFails(self.c("DISCARD"), "ERR DISCARD without MULTI")
        self.c("MULTI")
        self.assertFails(self.c("MULTI"))
        self.assertFails(self.c("WATCH", "k"))
        self.assertEqual(self.c("EXEC"), [])

    def test_discard(self):
        self.c("MULTI")
        self.c("SET", "k", 1)
        self.assertEqual(self.c("DISCARD"), "OK")
        self.assertIsNone(self.c("GET", "k"))

    def test_a_failure_while_running_does_not_undo_the_rest(self):
        self.c("SET", "word", "hi")
        self.c("MULTI")
        for args in (("SET", "a", 1), ("INCR", "word"), ("INCR", "a")):
            self.c(*args)
        first, second, third = self.c("EXEC")
        self.assertEqual((first, third), ("OK", 2))
        self.assertFails(second)

    def test_a_failure_while_queueing_cancels_everything(self):
        self.c("MULTI")
        self.c("SET", "k", 1)
        self.assertFails(self.c("SET", "k"))
        self.assertFails(self.c("EXEC"), "EXECABORT")
        self.assertEqual(self.c("EXISTS", "k"), 0)

    def test_clients_queue_separately(self):
        for c in (self.c, self.other):
            c("MULTI")
            c("INCR", "n")
        self.assertEqual(self.c("EXEC"), [1])
        self.assertEqual(self.other("EXEC"), [2])

    def test_blocking_commands_do_not_block_inside(self):
        self.c("MULTI")
        self.c("BLPOP", "q", 0)
        self.assertEqual(self.c("EXEC"), [NULL_ARRAY])

    def attempt(self, *meddle, watch=("a", "b")):
        self.c("WATCH", *watch)
        if meddle:
            self.other(*meddle)
        self.c("MULTI")
        self.c("SET", "result", "written")
        return self.c("EXEC")

    def test_watch(self):
        self.assertEqual(self.attempt(), ["OK"])
        self.assertEqual(self.attempt("SET", "unrelated", 1), ["OK"])
        self.assertEqual(self.attempt("SET", "b", 1), NULL_ARRAY)   # did not exist before
        self.assertEqual(self.attempt("SET", "b", 1), NULL_ARRAY)   # same value, still a write
        self.assertEqual(self.attempt("DEL", "b"), NULL_ARRAY)
        self.assertEqual(self.attempt(), ["OK"])                    # EXEC forgot the old watch

    def test_watch_sees_containers_and_expiry(self):
        self.c("RPUSH", "a", 1)
        self.assertEqual(self.attempt("RPUSH", "a", 2), NULL_ARRAY)
        self.c("SET", "b", 1, "PX", 60)
        self.c("WATCH", "b")
        time.sleep(0.12)
        self.c("MULTI")
        self.c("PING")
        self.assertEqual(self.c("EXEC"), NULL_ARRAY)

    def test_unwatch_and_discard_forget(self):
        for forget in (["UNWATCH"], ["MULTI", "DISCARD"]):
            self.c("WATCH", "a")
            self.other("SET", "a", 1)
            for word in forget:
                self.c(word)
            self.c("MULTI")
            self.c("PING")
            self.assertEqual(self.c("EXEC"), ["PONG"])
