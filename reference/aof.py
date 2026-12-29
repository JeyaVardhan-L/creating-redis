"""The append-only file: every write, in order, replayed at startup.

Redis splits the log. A manifest names one base file (a snapshot) and the
incremental files that hold the commands since then.
"""
import os
from pathlib import Path

from . import rdb
from .protocol import parse_command


class AppendLog:
    def __init__(self, config):
        self.dir = Path(config.dir) / config.appenddirname
        self.name = config.appendfilename
        self.policy = config.appendfsync
        self.manifest = self.dir / f"{self.name}.manifest"
        self.file = None
        self.unsynced = False
        self.sequence = 0

    def load(self, server):
        self.dir.mkdir(parents=True, exist_ok=True)
        if not self.manifest.exists():
            self.restart(rdb.dump(server.keys))
            return
        entries = self._read_manifest()
        self.sequence = max(int(e["seq"]) for e in entries)
        logs = [e["file"] for e in entries if e["type"] == "i"]
        for entry in entries:
            if entry["type"] == "b":
                self._load_base(self.dir / entry["file"], server)
        for i, name in enumerate(logs):
            self._replay(self.dir / name, server, is_last=i == len(logs) - 1)
        if logs:
            self.file = open(self.dir / logs[-1], "ab", buffering=0)
        else:
            self.restart(rdb.dump(server.keys))

    def _read_manifest(self):
        entries = []
        for line in self.manifest.read_text().splitlines():
            words = line.split()
            if words and not words[0].startswith("#"):
                entry = dict(zip(words[::2], words[1::2]))
                if Path(entry["file"]).name != entry["file"]:
                    raise SystemExit("The manifest must name files, not paths")
                entries.append(entry)
        return entries

    def _load_base(self, path, server):
        data = path.read_bytes()
        if data.startswith(b"REDIS"):
            rdb.load(data, server)
        else:
            self._replay(path, server, is_last=False)

    def _replay(self, path, server, is_last):
        from .server import Session
        data, session = path.read_bytes(), Session(internal=True)
        pos = good = 0
        while (parsed := parse_command(data, pos)) is not None:
            args, pos = parsed
            if args:
                server.dispatch(session, args)
            if session.queue is None:   # never stop halfway through a transaction
                good = pos
        if good == len(data):
            return
        if not is_last:
            raise SystemExit(f"{path} is damaged")
        # A crash can cut the last write short. Drop that piece and carry on.
        print(f"Dropping {len(data) - good} incomplete bytes from {path}", flush=True)
        os.truncate(path, good)

    def restart(self, snapshot):
        """Begin a new base and an empty log. The manifest swap is the commit."""
        old = self._read_manifest() if self.manifest.exists() else []
        if self.file:
            self.file.close()
        self.sequence += 1
        base = f"{self.name}.{self.sequence}.base.rdb"
        incr = f"{self.name}.{self.sequence}.incr.aof"
        rdb.save(self.dir / base, snapshot)
        self.file = open(self.dir / incr, "wb", buffering=0)
        rdb.save(self.manifest, (f"file {base} seq {self.sequence} type b\n"
                                 f"file {incr} seq {self.sequence} type i\n").encode())
        for entry in old:
            (self.dir / entry["file"]).unlink(missing_ok=True)

    def append(self, data):
        self.file.write(data)
        self.unsynced = True
        if self.policy == "always":
            self.sync()

    def sync(self):
        if self.unsynced:
            os.fsync(self.file.fileno())
            self.unsynced = False

    def sync_if_due(self):
        if self.policy == "everysec":
            self.sync()

    def close(self):
        self.sync()
        self.file.close()
