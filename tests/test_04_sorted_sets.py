from .harness import Lesson


class SortedSets(Lesson):
    def fill(self):
        return self.c("ZADD", "race", 30, "cy", 10, "ana", 20.5, "bo", 20.5, "bea")

    def test_order_is_score_then_name(self):
        self.assertEqual(self.fill(), 4)
        self.assertEqual(self.c("ZRANGE", "race", 0, -1), [b"ana", b"bea", b"bo", b"cy"])
        self.assertEqual(self.c("ZRANGE", "race", -2, -1), [b"bo", b"cy"])
        self.assertEqual(self.c("ZRANGE", "race", 0, 1, "WITHSCORES"),
                         [b"ana", b"10", b"bea", b"20.5"])
        self.assertEqual(self.c("ZRANGE", "race", 0, 0, "REV"), [b"cy"])

    def test_rank_score_and_size(self):
        self.fill()
        self.assertEqual(self.c("ZRANK", "race", "bo"), 2)
        self.assertIsNone(self.c("ZRANK", "race", "dee"))
        self.assertEqual(self.c("ZSCORE", "race", "bo"), b"20.5")
        self.assertIsNone(self.c("ZSCORE", "none", "bo"))
        self.assertEqual(self.c("ZCARD", "race"), 4)

    def test_updating_moves_a_member(self):
        self.fill()
        self.assertEqual(self.c("ZADD", "race", 1, "cy"), 0)
        self.assertEqual(self.c("ZADD", "race", "CH", 2, "cy"), 1)
        self.assertEqual(self.c("ZRANK", "race", "cy"), 0)
        self.assertEqual(self.c("ZCARD", "race"), 4)

    def test_remove(self):
        self.fill()
        self.assertEqual(self.c("ZREM", "race", "ana", "nobody"), 1)
        self.assertEqual(self.c("ZREM", "race", "bo", "bea", "cy"), 3)
        self.assertEqual(self.c("TYPE", "race"), "none")

    def test_one_bad_score_changes_nothing(self):
        self.assertFails(self.c("ZADD", "z", 1, "ok", "heavy", "bad"), "ERR value is not a valid")
        self.assertFails(self.c("ZADD", "z", "nan", "bad"))
        self.assertEqual(self.c("EXISTS", "z"), 0)

    def test_infinity_sorts_last(self):
        self.c("ZADD", "z", "+inf", "top", 1e300, "big", "-inf", "low")
        self.assertEqual(self.c("ZRANGE", "z", 0, -1), [b"low", b"big", b"top"])
        self.assertEqual(self.c("ZSCORE", "z", "top"), b"inf")
