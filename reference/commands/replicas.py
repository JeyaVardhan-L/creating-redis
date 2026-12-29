"""The master's side of replication."""
from .. import rdb
from ..protocol import NO_REPLY, OK, Raw, ReplyError, encode_command
from .registry import command, integer

ACKS = object()      # a key no client can name; WAIT blocks on it


@command("REPLCONF", -3, no_multi=True)
def replconf(server, session, args):
    option = args[0].lower()
    if option == b"ack":
        session.conn.acked = integer(args[1])
        if ACKS in server.waiters:
            server.ready.append(ACKS)
        return NO_REPLY
    if option == b"listening-port":
        session.conn.replica_port = integer(args[1])
    return OK


@command("PSYNC", 3, no_multi=True)
def psync(server, session, args):
    if server.repl.master:
        raise ReplyError("ERR replicas of replicas are not supported")
    # Take the snapshot first: it may drop expired keys, which moves the offset.
    snapshot = rdb.dump(server.keys)
    header = f"+FULLRESYNC {server.repl.id} {server.repl.offset}\r\n${len(snapshot)}\r\n"
    if session.conn not in server.repl.replicas:
        server.repl.replicas.append(session.conn)
    return Raw(header.encode() + snapshot)


@command("WAIT", 3)
def wait(server, session, args):
    from ..server import Block
    if server.repl.master:
        raise ReplyError("ERR WAIT cannot be used with replica instances.")
    needed, timeout = integer(args[0]), integer(args[1])
    if timeout < 0:
        raise ReplyError("ERR timeout is negative")
    target = session.write_offset

    def count():
        return sum(r.acked >= target for r in server.repl.replicas)

    def attempt():
        return count() if count() >= needed else None

    if attempt() is not None or server.transaction is not None:
        return count()
    server.feed_replicas(encode_command([b"REPLCONF", b"GETACK", b"*"]))
    return Block([ACKS], attempt, timeout / 1000 or None, count)


@command("INFO", -1)
def info(server, session, args):
    repl, sections = server.repl, {}
    sections["server"] = {"redis_version": "7.2.0", "redis_mode": "standalone",
                          "tcp_port": server.config.port}
    sections["clients"] = {"connected_clients": len(server.connections)}
    if repl.master:
        lines = {"role": "slave", "master_host": repl.master[0],
                 "master_port": repl.master[1],
                 "master_link_status": "up" if repl.link_up else "down",
                 "slave_repl_offset": repl.offset}
    else:
        lines = {"role": "master", "connected_slaves": len(repl.replicas)}
        for i, r in enumerate(repl.replicas):
            host = r.transport.get_extra_info("peername")[0]
            lines[f"slave{i}"] = f"ip={host},port={r.replica_port},state=online,offset={r.acked}"
    sections["replication"] = lines | {"master_replid": repl.id,
                                       "master_repl_offset": repl.offset}
    wanted = [a.decode("latin-1").lower() for a in args]
    if not wanted or set(wanted) & {"all", "default", "everything"}:
        wanted = list(sections)
    return "\r\n".join(
        f"# {name.capitalize()}\r\n" + "".join(f"{k}:{v}\r\n" for k, v in lines.items())
        for name, lines in sections.items() if name in wanted)
