"""Command line options, spelled the way Redis spells them."""
import argparse
from pathlib import Path


def parse(argv=None):
    p = argparse.ArgumentParser(prog="python -m reference", allow_abbrev=False)
    p.add_argument("--bind", default="127.0.0.1")
    p.add_argument("--port", type=int, default=6379)
    p.add_argument("--dir", default=".")
    p.add_argument("--dbfilename", default="dump.rdb")
    p.add_argument("--appendonly", choices=["yes", "no"], default="no")
    p.add_argument("--appenddirname", default="appendonlydir")
    p.add_argument("--appendfilename", default="appendonly.aof")
    p.add_argument("--appendfsync", choices=["always", "everysec", "no"], default="everysec")
    p.add_argument("--replicaof", metavar='"HOST PORT"')
    p.add_argument("--requirepass")
    p.add_argument("--masterauth")
    return Config(p.parse_args(argv))


class Config:
    def __init__(self, options):
        self.__dict__.update(vars(options))
        self.dir = str(Path(options.dir).resolve())
        self.appendonly = options.appendonly == "yes"
        if options.replicaof:
            host, port = options.replicaof.split()
            self.replicaof = (host, int(port))

    @property
    def rdb_path(self):
        return Path(self.dir) / self.dbfilename

    def visible(self):
        """What CONFIG GET may show. Passwords are left out on purpose."""
        return {
            "bind": self.bind, "port": str(self.port), "dir": self.dir,
            "dbfilename": self.dbfilename,
            "appendonly": "yes" if self.appendonly else "no",
            "appenddirname": self.appenddirname, "appendfilename": self.appendfilename,
            "appendfsync": self.appendfsync,
        }
