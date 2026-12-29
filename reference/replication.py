"""Following a master. The master's side is in commands/replicas.py."""
import asyncio
import secrets

from . import rdb
from .protocol import encode_command, parse_command


class State:
    def __init__(self, master):
        self.master = master      # (host, port) on a replica, otherwise None
        self.id = secrets.token_hex(20)
        self.offset = 0           # bytes of write history sent, or applied
        self.replicas = []
        self.link_up = False


async def follow(server):
    loop = asyncio.get_running_loop()
    while True:
        try:
            _, link = await loop.create_connection(
                lambda: MasterLink(server), *server.repl.master)
            await link.closed
        except OSError:
            pass
        await asyncio.sleep(1)


class MasterLink(asyncio.Protocol):
    """Three phases: greet the master, receive a snapshot, apply its writes."""

    def __init__(self, server):
        from .server import Session
        self.server = server
        self.session = Session(internal=True)
        self.buffer = bytearray()
        self.closed = asyncio.get_running_loop().create_future()
        config = server.config
        self.greeting = [
            [b"PING"],
            [b"REPLCONF", b"listening-port", config.port],
            [b"REPLCONF", b"capa", b"psync2"],
            [b"PSYNC", b"?", b"-1"],
        ]
        if config.masterauth:
            self.greeting.insert(0, [b"AUTH", config.masterauth])
        self.phase = self.greet

    def connection_made(self, transport):
        self.transport = transport
        self.send_next()

    def send_next(self):
        self.transport.write(encode_command(self.greeting.pop(0)))

    def data_received(self, data):
        self.buffer += data
        try:
            while self.phase():
                pass
        except Exception as error:
            print(f"Lost the master: {error}", flush=True)
            self.transport.close()

    def take_line(self):
        end = self.buffer.find(b"\r\n")
        if end < 0:
            return None
        line = bytes(self.buffer[:end])
        del self.buffer[:end + 2]
        return line

    def greet(self):
        line = self.take_line()
        if line is None:
            return False
        if line.startswith(b"-"):
            raise ConnectionError(line.decode("utf-8", "replace"))
        if self.greeting:
            self.send_next()
        else:
            word, self.server.repl.id, offset = line.decode().split()
            if word != "+FULLRESYNC":
                raise ConnectionError(f"unexpected reply {word}")
            self.server.repl.offset = int(offset)
            self.phase = self.receive_snapshot
        return True

    def receive_snapshot(self):
        while self.buffer.startswith(b"\n"):   # keepalives while the master saves
            del self.buffer[:1]
        end = self.buffer.find(b"\r\n")
        if end < 0:
            return False
        size = int(self.buffer[1:end])
        # Unlike a bulk string, the snapshot has no trailing \r\n.
        if len(self.buffer) < end + 2 + size:
            return False
        snapshot = bytes(self.buffer[end + 2:end + 2 + size])
        del self.buffer[:end + 2 + size]
        server = self.server
        server.loading = server.keys.follow_writer = True
        try:
            server.keys.clear()
            rdb.load(snapshot, server)
        finally:
            server.loading = server.keys.follow_writer = False
        if server.log:
            server.log.restart(snapshot)
        server.serve_waiters()
        server.repl.link_up = True
        self.phase = self.apply_writes
        return True

    def apply_writes(self):
        parsed = parse_command(self.buffer)
        if parsed is None:
            return False
        args, size = parsed
        del self.buffer[:size]
        server = self.server
        if args and args[0].upper() == b"REPLCONF":
            # The offset we report leaves out the request itself.
            self.transport.write(encode_command([b"REPLCONF", b"ACK", server.repl.offset]))
        elif args:
            server.keys.follow_writer = True
            try:
                server.dispatch(self.session, args)
            finally:
                server.keys.follow_writer = False
        server.repl.offset += size
        return True

    def connection_lost(self, exc):
        self.server.repl.link_up = False
        if not self.closed.done():
            self.closed.set_result(None)
