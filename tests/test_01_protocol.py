import time
from .harness import Lesson, pack


class Protocol(Lesson):
    def test_ping_gets_pong(self):
        self.assertEqual(self.c("PING"), "PONG")

    def test_ping_returns_a_message(self):
        self.assertEqual(self.c("PING", "still there?"), b"still there?")

    def test_command_names_ignore_case(self):
        self.assertEqual(self.c("eChO", "x"), b"x")

    def test_echo_keeps_any_bytes(self):
        for value in (b"", b"a\r\nb", bytes(range(256)), b"z" * 200_000):
            self.assertEqual(self.c("ECHO", value), value)

    def test_command_arriving_one_byte_at_a_time(self):
        for byte in pack("ECHO", "slow"):
            self.c.send_raw(bytes([byte]))
            time.sleep(0.002)
        self.assertEqual(self.c.read(), b"slow")

    def test_many_commands_in_one_packet(self):
        self.c.send_raw(b"".join(pack("ECHO", i) for i in range(500)))
        self.assertEqual([self.c.read() for _ in range(500)],
                         [str(i).encode() for i in range(500)])

    def test_a_quiet_client_does_not_hold_up_others(self):
        self.c.send_raw(b"*2\r\n$4\r\nECHO\r\n")
        others = [self.client() for _ in range(20)]
        for i, other in enumerate(others):
            self.assertEqual(other("ECHO", i), str(i).encode())
        self.c.send_raw(b"$4\r\ndone\r\n")
        self.assertEqual(self.c.read(), b"done")

    def test_mistakes_are_reported_and_the_connection_lives(self):
        self.assertFails(self.c("NOSUCHTHING"), "ERR unknown command")
        self.assertFails(self.c("ECHO"), "ERR wrong number of arguments")
        self.assertEqual(self.c("PING"), "PONG")

    def test_an_absurd_length_is_refused(self):
        bad = self.client()
        bad.send_raw(b"*" + b"9" * 5000 + b"\r\n")
        self.assertFails(bad.read(), "ERR Protocol error")
        self.assertEqual(self.c("PING"), "PONG")

    def test_a_client_that_vanishes_is_harmless(self):
        gone = self.client()
        gone.send_raw(b"*1\r\n$4\r\nPI")
        gone.close()
        self.assertEqual(self.c("PING"), "PONG")
