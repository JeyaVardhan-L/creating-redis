import fnmatch

from .. import rdb
from ..protocol import NULL_ARRAY, OK, ReplyError, Simple
from .registry import SYNTAX, command


@command("ECHO", 2)
def echo(server, session, args):
    return args[0]


@command("QUIT", 1)
def quit_(server, session, args):
    return OK


@command("COMMAND", -1)
def command_(server, session, args):
    return []        # redis-cli asks for this when it starts


@command("CONFIG", -3)
def config(server, session, args):
    if args[0].upper() != b"GET":
        raise ReplyError("ERR only CONFIG GET is supported")
    patterns = [a.decode("latin-1").lower() for a in args[1:]]
    return [text for name, value in server.config.visible().items()
            if any(fnmatch.fnmatchcase(name, p) for p in patterns)
            for text in (name, value)]


@command("SAVE", 1, no_multi=True)
def save(server, session, args):
    rdb.save(server.config.rdb_path, rdb.dump(server.keys))
    return OK


@command("BGREWRITEAOF", 1, no_multi=True)
def rewrite_log(server, session, args):
    if not server.log:
        raise ReplyError("ERR the append-only file is turned off")
    server.log.restart(rdb.dump(server.keys))
    return Simple("Background append only file rewriting started")


@command("AUTH", -2)
def auth(server, session, args):
    if len(args) > 2:
        raise ReplyError(SYNTAX)
    if len(args) == 1 and server.users.by_name["default"].nopass:
        raise ReplyError("ERR AUTH <password> called without any password configured for "
                         "the default user. Are you sure your configuration is correct?")
    name = args[0].decode("utf-8", "replace") if len(args) == 2 else "default"
    if not server.users.login(name, args[-1]):
        raise ReplyError("WRONGPASS invalid username-password pair or user is disabled.")
    session.user = name
    return OK


@command("ACL", -2, no_multi=True)
def acl(server, session, args):
    action, *rest = args
    action = action.upper()
    names = [a.decode("utf-8", "replace") for a in rest[:1]]
    if action == b"WHOAMI" and not rest:
        return session.user
    if action == b"USERS" and not rest:
        return sorted(server.users.by_name)
    if action == b"GETUSER" and len(rest) == 1:
        user = server.users.by_name.get(names[0])
        return user.describe() if user else NULL_ARRAY
    if action == b"SETUSER" and rest:
        server.users.set(names[0], rest[1:])
        return OK
    raise ReplyError(f"ERR unknown subcommand or wrong number of arguments for "
                     f"'{args[0][:32].decode('utf-8', 'replace')}'")
