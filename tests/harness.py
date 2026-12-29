"""Starts the server under test and talks to it over a real socket.

Nothing here imports the reference server, so any program in any language that
accepts the same options can be checked.
"""
import os
import shlex
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
NULL_ARRAY = "null array"


class Failure(str):
    """An error reply."""


def free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def pack(*args):
    out = b"*%d\r\n" % len(args)
    for a in args:
        a = a if isinstance(a, bytes) else str(a).encode()
        out += b"$%d\r\n%s\r\n" % (len(a), a)
    return out


class Client:
    def __init__(self, port=None, sock=None):
        self.sock = sock or socket.create_connection(("127.0.0.1", port), timeout=5)
        self.sock.settimeout(5)
        self.sock.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
        self.buffer = b""
        self.consumed = 0

    def send_raw(self, data):
        self.sock.sendall(data)

    def send(self, *args):
        self.send_raw(pack(*args))

    def __call__(self, *args):
        self.send(*args)
        return self.read()

    def _fill(self):
        data = self.sock.recv(65536)
        if not data:
            raise ConnectionError("the server closed the connection")
        self.buffer += data

    def line(self):
        while b"\r\n" not in self.buffer:
            self._fill()
        line, self.buffer = self.buffer.split(b"\r\n", 1)
        self.consumed += len(line) + 2
        return line

    def exactly(self, n):
        while len(self.buffer) < n:
            self._fill()
        data, self.buffer = self.buffer[:n], self.buffer[n:]
        self.consumed += n
        return data

    def read(self):
        line = self.line()
        kind, rest = line[:1], line[1:]
        if kind == b"+":
            return rest.decode()
        if kind == b"-":
            return Failure(rest.decode())
        if kind == b":":
            return int(rest)
        if kind == b"$":
            if rest == b"-1":
                return None
            return self.exactly(int(rest) + 2)[:-2]
        if kind == b"*":
            return NULL_ARRAY if rest == b"-1" else [self.read() for _ in range(int(rest))]
        raise AssertionError(f"not a RESP reply: {line!r}")

    def silent(self, seconds=0.15):
        """True if nothing arrives for a moment."""
        if self.buffer:
            return False
        self.sock.settimeout(seconds)
        try:
            self._fill()
            return False
        except TimeoutError:
            return True
        finally:
            self.sock.settimeout(5)

    def close(self):
        self.sock.close()


class Program:
    def __init__(self, folder, *options, port=None):
        self.port = port or free_port()
        command = shlex.split(os.environ.get("KVLAB_SERVER", "python workspace/main.py"),
                              posix=os.name != "nt")
        if command[0] == "python":     # some systems only have python3
            command[0] = sys.executable
        command[0] = shutil.which(command[0]) or command[0]
        self.output = tempfile.TemporaryFile()
        self.process = subprocess.Popen(
            [*command, "--port", str(self.port), "--dir", str(folder), *map(str, options)],
            cwd=ROOT, stdout=self.output, stderr=subprocess.STDOUT)
        deadline = time.monotonic() + 10
        while True:
            try:
                socket.create_connection(("127.0.0.1", self.port), timeout=0.2).close()
                return
            except OSError:
                if self.process.poll() is not None or time.monotonic() > deadline:
                    self.kill()
                    raise AssertionError(
                        f"Nothing is listening on port {self.port}. The server printed:\n"
                        + self.printed) from None
                time.sleep(0.03)

    def kill(self):
        """A hard stop, like a crash."""
        if self.process.poll() is None:
            self.process.kill()
        self.process.wait()
        if not self.output.closed:
            self.output.seek(0)
            self.printed = self.output.read().decode(errors="replace")[-3000:] or "(nothing)"
            self.output.close()


class Lesson(unittest.TestCase):
    options = ()

    def setUp(self):
        self.folder = Path(tempfile.mkdtemp(prefix="kvlab-"))
        self.addCleanup(shutil.rmtree, self.folder, ignore_errors=True)
        self.server = self.start(*self.options)
        self.c = self.client()

    def start(self, *options, folder=None, port=None):
        program = Program(folder or self.folder, *options, port=port)
        self.addCleanup(program.kill)
        return program

    def client(self, server=None):
        c = Client((server or self.server).port)
        self.addCleanup(c.close)
        return c

    def assertFails(self, reply, start="ERR"):
        self.assertIsInstance(reply, Failure, f"expected an error, got {reply!r}")
        self.assertTrue(reply.startswith(start), f"expected {start}..., got {reply!r}")

    def eventually(self, check, seconds=5):
        deadline = time.monotonic() + seconds
        while not (result := check()):
            if time.monotonic() > deadline:
                self.fail("this did not happen in time")
            time.sleep(0.03)
        return result
