import socket
import time
from .harness import Client, Lesson, pack

EMPTY = b"REDIS0011\xff" + bytes(8)


class Replication(Lesson):
    def info(self, c):
        text = c("INFO", "replication").decode()
        return dict(l.split(":", 1) for l in text.splitlines() if ":" in l)

    def replica(self, *options):
        folder = self.folder / f"replica{time.monotonic_ns()}"
        folder.mkdir()
        server = self.start("--replicaof", f"127.0.0.1 {self.server.port}", *options,
                            folder=folder)
        c = self.client(server)
        self.eventually(lambda: self.info(c)["master_link_status"] == "up")
        return c

    def fake_replica(self):
        """Play the replica's part by hand."""
        c = self.client()
        self.assertEqual(c("PING"), "PONG")
        self.assertEqual(c("REPLCONF", "listening-port", 1), "OK")
        self.assertEqual(c("REPLCONF", "capa", "psync2"), "OK")
        c.send("PSYNC", "?", -1)
        word, ident, offset = c.line().split()
        self.assertEqual((word, len(ident)), (b"+FULLRESYNC", 40))
        self.assertTrue(c.exactly(int(c.line()[1:])).startswith(b"REDIS"))
        c.offset, c.consumed = int(offset), 0
        return c

    def test_info_on_a_master(self):
        info = self.info(self.c)
        self.assertEqual((info["role"], info["master_repl_offset"]), ("master", "0"))
        self.assertEqual(len(info["master_replid"]), 40)

    def test_what_a_replica_says(self):
        """Play the master's part and check each word of the conversation."""
        listener = socket.create_server(("127.0.0.1", 0))
        self.addCleanup(listener.close)
        listener.settimeout(5)
        folder = self.folder / "r"
        folder.mkdir()
        server = self.start("--replicaof", f"127.0.0.1 {listener.getsockname()[1]}",
                            folder=folder)
        m = Client(sock=listener.accept()[0])
        self.addCleanup(m.close)
        self.assertEqual(m.read(), [b"PING"])
        m.send_raw(b"+PONG\r\n")
        self.assertEqual(m.read(), [b"REPLCONF", b"listening-port", str(server.port).encode()])
        m.send_raw(b"+OK\r\n")
        self.assertEqual(m.read()[:2], [b"REPLCONF", b"capa"])
        m.send_raw(b"+OK\r\n")
        self.assertEqual(m.read(), [b"PSYNC", b"?", b"-1"])
        ask, write = pack("REPLCONF", "GETACK", "*"), pack("SET", "k", "v")
        # The snapshot and the first commands may share a packet.
        m.send_raw(b"+FULLRESYNC " + b"a" * 40 + b" 0\r\n$%d\r\n" % len(EMPTY) + EMPTY + ask)
        self.assertEqual(m.read(), [b"REPLCONF", b"ACK", b"0"])
        m.send_raw(pack("PING") + write + ask)
        total = len(ask) + len(pack("PING")) + len(write)
        self.assertEqual(m.read(), [b"REPLCONF", b"ACK", str(total).encode()])
        self.assertEqual(self.client(server)("GET", "k"), b"v")

    def test_writes_reach_replicas_in_order(self):
        replicas = [self.fake_replica(), self.fake_replica()]
        self.c("SET", "a", 1)
        self.c("GET", "a")
        self.c("INCR", "a")
        for r in replicas:
            self.assertEqual([r.read(), r.read()], [[b"SET", b"a", b"1"], [b"INCR", b"a"]])
            self.assertTrue(r.silent())

    def test_the_server_logs_what_happened_not_what_was_asked(self):
        r = self.fake_replica()
        ident = self.c("XADD", "x", "*", "a", 1)
        self.assertEqual(r.read(), [b"XADD", b"x", ident, b"a", b"1"])
        self.c("SET", "k", 1, "EX", 100)
        self.assertEqual(r.read()[3], b"PXAT")
        self.c("BLPOP", "q", 0.05)
        self.c("RPUSH", "q", 1)
        self.c("BLPOP", "q", 0)
        self.assertEqual([r.read()[0], r.read()], [b"RPUSH", [b"LPOP", b"q"]])
        self.c("MULTI")
        self.c("INCR", "n")
        self.c("INCR", "n")
        self.c("EXEC")
        self.assertEqual([r.read()[0] for _ in range(4)], [b"MULTI", b"INCR", b"INCR", b"EXEC"])
        self.assertTrue(r.silent())

    def test_a_real_pair(self):
        self.c("SET", "before", 1)
        self.c("XADD", "x", "1-1", "a", "b")
        r = self.replica()
        self.assertEqual(self.info(r)["role"], "slave")
        self.assertEqual(r("GET", "before"), b"1")
        self.assertEqual(r("XLEN", "x"), 1)
        self.c("SET", "after", 2, "PX", 200)
        self.assertEqual(self.c("WAIT", 1, 2000), 1)
        self.assertEqual(r("GET", "after"), b"2")
        time.sleep(0.25)
        self.assertIsNone(r("GET", "after"))
        self.assertFails(r("SET", "x", 1), "READONLY")

    def test_wait(self):
        self.assertEqual(self.c("WAIT", 0, 100), 0)
        self.assertEqual(self.c("WAIT", 1, 50), 0)
        good, slow = self.fake_replica(), self.fake_replica()
        self.assertEqual(self.c("WAIT", 5, 50), 2)      # nothing written: both are up to date
        for r in (good, slow):
            self.assertEqual(r.read(), [b"REPLCONF", b"GETACK", b"*"])
        self.c("SET", "k", 1)
        good.read()
        self.c.send("WAIT", 1, 3000)
        at = good.offset + good.consumed
        self.assertEqual(good.read(), [b"REPLCONF", b"GETACK", b"*"])
        good.send("REPLCONF", "ACK", at)
        self.assertEqual(self.c.read(), 1)
        self.assertEqual(self.c("WAIT", 2, 50), 1)

    def test_a_replica_comes_back(self):
        port = self.server.port
        r = self.replica()
        self.server.kill()
        self.eventually(lambda: self.info(r)["master_link_status"] == "down")
        self.server = self.start(port=port)
        self.c = self.client()
        self.c("SET", "fresh", 1)
        self.eventually(lambda: r("GET", "fresh") == b"1")
