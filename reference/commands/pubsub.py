from ..protocol import ManyReplies, Simple, encode
from .registry import command


@command("SUBSCRIBE", -2, no_multi=True)
def subscribe(server, session, args):
    replies = ManyReplies()
    for channel in args:
        session.channels.add(channel)
        server.channels.setdefault(channel, set()).add(session.conn)
        replies.append(["subscribe", channel, len(session.channels)])
    return replies


@command("UNSUBSCRIBE", -1, no_multi=True)
def unsubscribe(server, session, args):
    replies = ManyReplies()
    for channel in args or sorted(session.channels) or [None]:
        if channel is not None:
            server.unsubscribe(session.conn, channel)
        replies.append(["unsubscribe", channel, len(session.channels)])
    return replies


@command("PUBLISH", 3)
def publish(server, session, args):
    channel, message = args
    members = list(server.channels.get(channel, ()))
    data = encode(["message", channel, message])
    for conn in members:
        conn.send(data)
    return len(members)


@command("PING", -1)
def ping(server, session, args):
    if session.channels:
        return ["pong", args[0] if args else ""]
    return args[0] if args else Simple("PONG")
