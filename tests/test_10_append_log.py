import time
from .harness import Lesson, pack


class AppendLog(Lesson):
    options = ("--appendonly", "yes")

    def restart(self):
        self.server.kill()
        self.server = self.start(*self.options)
        self.c = self.client()

    def log_path(self):
        return next((self.folder / "appendonlydir").glob("appendonly.aof.*.incr.aof"))

    def test_settings(self):
        self.assertEqual(self.c("CONFIG", "GET", "appendonly"), [b"appendonly", b"yes"])
        self.assertEqual(self.c("CONFIG", "GET", "appendfsync"), [b"appendfsync", b"everysec"])
        other = self.folder / "other"
        other.mkdir()
        c = self.client(self.start("--appendonly", "yes", "--appenddirname", "logs",
                                   "--appendfilename", "my.aof", folder=other))
        self.assertEqual(c("CONFIG", "GET", "appenddirname"), [b"appenddirname", b"logs"])
        self.assertTrue((other / "logs" / "my.aof.manifest").exists())

    def test_manifest_names_the_log(self):
        text = (self.folder / "appendonlydir" / "appendonly.aof.manifest").read_text()
        self.assertIn(f"file {self.log_path().name} seq 1 type i", text)

    def test_only_changes_are_logged(self):
        self.c("SET", "a", 1)
        self.c("GET", "a")
        self.c("DEL", "missing")
        self.c("SET", "a", 2, "NX")
        self.c("INCR", "a")
        self.assertEqual(self.log_path().read_bytes(), pack("SET", "a", 1) + pack("INCR", "a"))

    def test_a_transaction_is_logged_once(self):
        for command in ("MULTI", ("INCR", "a"), ("INCR", "b"), "EXEC"):
            self.c(*([command] if isinstance(command, str) else command))
        self.assertEqual(self.log_path().read_bytes(), pack("MULTI") + pack("INCR", "a")
                         + pack("INCR", "b") + pack("EXEC"))

    def test_data_survives_a_crash(self):
        self.c("SET", "s", b"\r\n\0")
        self.c("RPUSH", "l", 1, 2, 3)
        self.c("LPOP", "l")
        self.c("ZADD", "z", 1.5, "m")
        entry = self.c("XADD", "x", "*", "k", "v")
        self.c("MULTI")
        self.c("INCR", "n")
        self.c("INCR", "n")
        self.c("EXEC")
        for _ in range(2):          # the second time checks that we append, not overwrite
            self.restart()
            self.assertEqual(self.c("GET", "s"), b"\r\n\0")
            self.assertEqual(self.c("LRANGE", "l", 0, -1), [b"2", b"3"])
            self.assertEqual(self.c("ZSCORE", "z", "m"), b"1.5")
            self.assertEqual(self.c("XRANGE", "x", "-", "+"), [[entry, [b"k", b"v"]]])
            self.assertEqual(self.c("GET", "n"), b"2")
            self.c("SET", "again", 1)

    def test_a_blocked_pop_is_logged(self):
        waiting = self.client()
        waiting.send("BLPOP", "q", 0)
        time.sleep(0.1)
        self.c("RPUSH", "q", "a", "b")
        waiting.read()
        self.restart()
        self.assertEqual(self.c("LRANGE", "q", 0, -1), [b"b"])

    def test_expiry_does_not_start_over(self):
        self.c("SET", "k", 1, "PX", 300)
        self.c("INCR", "k")
        self.server.kill()
        time.sleep(0.35)
        self.server = self.start(*self.options)
        self.assertIsNone(self.client()("GET", "k"))

    def test_a_half_written_tail_is_dropped(self):
        self.c("SET", "a", 1)
        self.server.kill()
        with open(self.log_path(), "ab") as f:
            f.write(pack("MULTI") + pack("SET", "a", 2) + pack("SET", "b", 1)[:-4])
        self.server = self.start(*self.options)
        self.c = self.client()
        self.assertEqual(self.c("GET", "a"), b"1")
        self.c("SET", "c", 3)
        self.restart()
        self.assertEqual([self.c("GET", k) for k in "abc"], [b"1", None, b"3"])
