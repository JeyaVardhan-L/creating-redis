"""Connections, command dispatch, blocking, and the path every write takes."""
import asyncio
import itertools
import traceback
from collections import deque
from dataclasses import dataclass
from typing import Any, Callable

from . import aof, rdb, replication
from .access import Users
from .commands import COMMANDS
from .keyspace import Keyspace
from .protocol import (NO_REPLY, NULL_ARRAY, OK, ProtocolError, ReplyError, Simple,
                       encode, encode_command, parse_command)

WHILE_SUBSCRIBED = {"SUBSCRIBE", "UNSUBSCRIBE", "PING", "QUIT"}
RUNS_INSIDE_MULTI = {"MULTI", "EXEC", "DISCARD", "WATCH", "QUIT"}
_ids = itertools.count(1)


@dataclass
class Block:
    """Returned by a command that wants to wait.

    `attempt` runs again whenever one of `keys` changes and returns a reply, or
    None to go on waiting. `timeout` is in seconds; None means no limit.
    """
    keys: list
    attempt: Callable[[], Any]
    timeout: float | None
    on_timeout: Callable[[], Any]


class Session:
    """What the server remembers about one client."""

    def __init__(self, user=None, internal=False, conn=None):
        self.id = next(_ids)
        self.user = user
        self.internal = internal  # log replay or our master: skips client checks
        self.conn = conn
        self.queue = None         # a list between MULTI and EXEC
        self.broken = False       # a command failed to queue
        self.watched = set()
        self.stale = False        # a watched key changed
        self.channels = set()
        self.write_offset = 0     # replication offset after our last write


class Waiter:
    def __init__(self, server, conn, block):
        self.server, self.conn, self.block = server, conn, block
        self.keys = set(block.keys)   # BLPOP may name one key twice
        for key in self.keys:
            server.waiters.setdefault(key, []).append(self)
        self.timer = None
        if block.timeout is not None:
            self.timer = asyncio.get_running_loop().call_later(
                block.timeout, lambda: self.finish(block.on_timeout()))

    def cancel(self):
        if self.timer:
            self.timer.cancel()
        for key in self.keys:
            queue = self.server.waiters[key]
            queue[:] = [w for w in queue if w is not self]
            if not queue:
                del self.server.waiters[key]
        self.conn.waiter = None

    def finish(self, reply):
        self.cancel()
        self.conn.send(encode(reply))
        # Commands may have piled up behind the blocked one.
        asyncio.get_running_loop().call_soon(self.conn.pump)


class Connection(asyncio.Protocol):
    def __init__(self, server):
        self.server = server
        self.session = Session(user=server.users.initial_user(), conn=self)
        self.buffer = bytearray()
        self.waiter = None
        self.paused = False
        self.acked = 0            # when this client is a replica
        self.replica_port = 0

    def connection_made(self, transport):
        self.transport = transport
        self.server.connections.add(self)

    def data_received(self, data):
        self.buffer += data
        self.pump()

    def pump(self):
        """Run every complete command in the buffer, in order."""
        pos = 0
        while self.waiter is None and not self.paused and not self.transport.is_closing():
            try:
                parsed = parse_command(self.buffer, pos)
            except ProtocolError as error:
                self.send(encode(ReplyError(f"ERR Protocol error: {error}")))
                self.transport.close()
                break
            if parsed is None:
                break
            args, pos = parsed
            if args:
                self.handle(args)
        del self.buffer[:pos]

    def handle(self, args):
        try:
            reply = self.server.dispatch(self.session, args)
        except Exception:         # our bug: report it, and keep serving everyone
            traceback.print_exc()
            reply = ReplyError("ERR internal error")
        if isinstance(reply, Block):
            self.waiter = Waiter(self.server, self, reply)
            return
        self.send(encode(reply))
        if args[0].upper() == b"QUIT":
            self.transport.close()

    def send(self, data):
        if data and not self.transport.is_closing():
            self.transport.write(data)

    def pause_writing(self):      # the client reads slower than we write
        self.paused = True
        self.transport.pause_reading()

    def resume_writing(self):
        self.paused = False
        if not self.transport.is_closing():
            self.transport.resume_reading()
            self.pump()

    def connection_lost(self, exc):
        if self.waiter:
            self.waiter.cancel()  # never pop an element for a client that left
        self.server.forget(self)


class Server:
    def __init__(self, config):
        self.config = config
        self.keys = Keyspace(on_change=self._key_changed, on_expire=self._key_expired)
        self.users = Users(config.requirepass)
        self.connections = set()
        self.channels = {}        # channel name -> set of connections
        self.watchers = {}        # key -> set of sessions
        self.waiters = {}         # key -> waiters, oldest first
        self.ready = deque()      # keys that changed and have waiters
        self.dirty = False        # has the running command changed anything?
        self.rewrite = None       # what to log in place of the client's command
        self.transaction = None   # writes collected during EXEC
        self.loading = False
        self.log = None
        self.repl = replication.State(config.replicaof)
        self.keys.is_replica = self.repl.master is not None

    # --- running commands -------------------------------------------------

    def dispatch(self, session, args):
        name = args[0].decode("latin-1").upper()
        command = COMMANDS.get(name)
        problem = self._refuse(session, name, command, args)
        if problem:
            if session.queue is not None:
                session.broken = True
            return ReplyError(problem)
        if session.queue is not None and name not in RUNS_INSIDE_MULTI:
            session.queue.append((command, args))
            return Simple("QUEUED")
        reply = self.call(session, command, args)
        self.serve_waiters()
        return reply

    def _refuse(self, session, name, command, args):
        if command is None:
            shown = args[0][:64].decode("utf-8", "replace")
            return f"ERR unknown command '{shown}'"
        if not command.accepts(len(args)):
            return f"ERR wrong number of arguments for '{name.lower()}' command"
        if session.internal:
            return None
        if session.user is None and name not in ("AUTH", "QUIT"):
            return "NOAUTH Authentication required."
        if session.channels and name not in WHILE_SUBSCRIBED:
            return (f"ERR Can't execute '{name.lower()}': only (P|S)SUBSCRIBE / "
                    "(P|S)UNSUBSCRIBE / PING / QUIT / RESET are allowed in this context")
        if command.write and self.repl.master:
            return "READONLY You can't write against a read only replica."
        if session.queue is not None and command.no_multi:
            return f"ERR {name} is not allowed inside a transaction"
        return None

    def call(self, session, command, args):
        return self._run(session, lambda: command.run(self, session, args), args)

    def _run(self, session, action, args):
        """Run an action, then log it if it changed anything."""
        self.dirty, self.rewrite = False, None
        try:
            reply = action()
        except ReplyError as error:
            reply = error
        if self.dirty:
            self.dirty = False    # EXEC must not log what its commands logged
            self.propagate(self.rewrite or args)
            session.write_offset = self.repl.offset
        return reply

    def run_transaction(self, session, queue):
        """No other client can run in between: this function never awaits."""
        self.transaction = []
        replies = []
        try:
            for command, args in queue:
                reply = self.call(session, command, args)
                if isinstance(reply, Block):
                    reply = reply.on_timeout()
                replies.append(reply)
        finally:
            writes, self.transaction = self.transaction, None
            if len(writes) > 1:
                writes = [[b"MULTI"], *writes, [b"EXEC"]]
            for write in writes:
                self.propagate(write)
            if writes:
                session.write_offset = self.repl.offset
        return replies

    # --- reacting to changes ----------------------------------------------

    def _key_changed(self, key):
        self.dirty = True
        self._notify(key)

    def _key_expired(self, key):
        self.propagate([b"DEL", key])
        self._notify(key)

    def _notify(self, key):
        for session in self.watchers.get(key, ()):
            session.stale = True
        if key in self.waiters:
            self.ready.append(key)

    def serve_waiters(self):
        while self.ready:
            key = self.ready.popleft()
            for waiter in list(self.waiters.get(key, ())):
                reply = self._run(waiter.conn.session, waiter.block.attempt, None)
                if reply is not None and not isinstance(reply, ReplyError):
                    waiter.finish(reply)

    def unwatch(self, session):
        for key in session.watched:
            self.watchers[key].discard(session)
            if not self.watchers[key]:
                del self.watchers[key]
        session.watched.clear()
        session.stale = False

    def propagate(self, args):
        """Send one write to the log and to the replicas."""
        if self.loading:
            return
        if self.transaction is not None:
            self.transaction.append(args)
            return
        data = encode_command(args)
        if self.log:
            self.log.append(data)
        if not self.repl.master:
            self.feed_replicas(data)

    def feed_replicas(self, data):
        self.repl.offset += len(data)
        for replica in self.repl.replicas:
            replica.send(data)

    def forget(self, conn):
        self.connections.discard(conn)
        self.unwatch(conn.session)
        for channel in list(conn.session.channels):
            self.unsubscribe(conn, channel)
        if conn in self.repl.replicas:
            self.repl.replicas.remove(conn)

    def unsubscribe(self, conn, channel):
        conn.session.channels.discard(channel)
        members = self.channels.get(channel)
        if members:
            members.discard(conn)
            if not members:
                del self.channels[channel]

    # --- starting and stopping --------------------------------------------

    def load(self):
        self.loading = self.keys.follow_writer = True
        try:
            if self.config.appendonly:
                self.log = aof.AppendLog(self.config)
                self.log.load(self)
            elif self.config.rdb_path.exists():
                rdb.load(self.config.rdb_path.read_bytes(), self)
        finally:
            self.loading = self.keys.follow_writer = False

    async def serve(self):
        self.load()
        loop = asyncio.get_running_loop()
        listener = await loop.create_server(
            lambda: Connection(self), self.config.bind, self.config.port)
        tasks = [asyncio.create_task(self._housekeeping())]
        if self.repl.master:
            tasks.append(asyncio.create_task(replication.follow(self)))
        print(f"Ready on {self.config.bind}:{self.config.port}", flush=True)
        try:
            async with listener:
                await listener.serve_forever()
        finally:
            for task in tasks:
                task.cancel()
            if self.log:
                self.log.close()

    async def _housekeeping(self):
        ticks = 0
        while True:
            await asyncio.sleep(0.1)
            ticks += 1
            if not self.repl.master:
                self.keys.sweep()
                self.serve_waiters()
            if self.log and ticks % 10 == 0:
                self.log.sync_if_due()
