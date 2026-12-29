from ..protocol import NULL_ARRAY, OK, ReplyError
from .registry import command


@command("MULTI", 1)
def multi(server, session, args):
    if session.queue is not None:
        raise ReplyError("ERR MULTI calls can not be nested")
    session.queue, session.broken = [], False
    return OK


@command("EXEC", 1)
def exec_(server, session, args):
    if session.queue is None:
        raise ReplyError("ERR EXEC without MULTI")
    for key in list(session.watched):
        server.keys.get(key)      # a watched key that has expired counts as changed
    queue, broken, stale = session.queue, session.broken, session.stale
    session.queue = None
    server.unwatch(session)
    if broken:
        raise ReplyError("EXECABORT Transaction discarded because of previous errors.")
    if stale:
        return NULL_ARRAY
    return server.run_transaction(session, queue)


@command("DISCARD", 1)
def discard(server, session, args):
    if session.queue is None:
        raise ReplyError("ERR DISCARD without MULTI")
    session.queue = None
    server.unwatch(session)
    return OK


@command("WATCH", -2)
def watch(server, session, args):
    if session.queue is not None:
        raise ReplyError("ERR WATCH inside MULTI is not allowed")
    for key in args:
        server.keys.get(key)      # clear out a dead value before we start watching
        server.watchers.setdefault(key, set()).add(session)
        session.watched.add(key)
    return OK


@command("UNWATCH", 1)
def unwatch(server, session, args):
    server.unwatch(session)
    return OK
