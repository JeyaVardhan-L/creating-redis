from .harness import Lesson


class PubSub(Lesson):
    def test_subscribing_counts_channels(self):
        self.c.send("SUBSCRIBE", "news", "sport", "news")
        self.assertEqual([self.c.read() for _ in range(3)],
                         [[b"subscribe", b"news", 1], [b"subscribe", b"sport", 2],
                          [b"subscribe", b"news", 2]])

    def test_messages_reach_every_subscriber(self):
        listeners = [self.client() for _ in range(3)]
        for c in listeners:
            c("SUBSCRIBE", "news")
        self.assertEqual(self.c("PUBLISH", "news", "rain"), 3)
        self.assertEqual(self.c("PUBLISH", "quiet", "?"), 0)
        for c in listeners:
            self.assertEqual(c.read(), [b"message", b"news", b"rain"])

    def test_a_subscriber_can_only_do_a_few_things(self):
        self.c("SUBSCRIBE", "news")
        self.assertFails(self.c("GET", "k"), "ERR Can't execute 'get'")
        self.assertEqual(self.c("PING"), [b"pong", b""])
        self.assertEqual(self.c("PING", "hi"), [b"pong", b"hi"])

    def test_unsubscribe(self):
        listener = self.client()
        listener("SUBSCRIBE", "a")
        listener("SUBSCRIBE", "b")
        self.assertEqual(listener("UNSUBSCRIBE", "a"), [b"unsubscribe", b"a", 1])
        self.assertEqual(self.c("PUBLISH", "a", "x"), 0)
        self.assertEqual(listener("UNSUBSCRIBE", "never"), [b"unsubscribe", b"never", 1])
        self.assertEqual(listener("UNSUBSCRIBE"), [b"unsubscribe", b"b", 0])
        self.assertEqual(listener("PING"), "PONG")

    def test_a_closed_subscriber_is_forgotten(self):
        gone = self.client()
        gone("SUBSCRIBE", "news")
        gone.close()
        self.eventually(lambda: self.c("PUBLISH", "news", "x") == 0)
