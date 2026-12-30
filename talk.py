"""Talk to a server by typing commands.

    python talk.py                 connects to port 6379
    python talk.py --port 7000

Put quotes around a value with spaces: SET greeting "hello there"
Leave with Ctrl+C.
"""
import argparse
import shlex
import socket


def read(stream):
    line = stream.readline()
    if not line:
        raise ConnectionError
    kind, rest = line[:1], line[1:-2]
    if kind == b"$":
        return None if rest == b"-1" else stream.read(int(rest) + 2)[:-2]
    if kind == b"*":
        return None if rest == b"-1" else [read(stream) for _ in range(int(rest))]
    return {b"+": rest.decode(), b"-": ValueError(rest.decode())}.get(kind) or int(rest)


def show(value, indent=""):
    if value is None:
        return "(nothing)"
    if isinstance(value, ValueError):
        return f"(error) {value}"
    if isinstance(value, int):
        return f"(number) {value}"
    if isinstance(value, bytes):
        return '"' + value.decode("utf-8", "backslashreplace") + '"'
    if isinstance(value, list):
        lines = [f"{i}) {show(v, indent + '   ')}" for i, v in enumerate(value, 1)]
        return ("\n" + indent).join(lines) or "(empty list)"
    return value


def main():
    parser = argparse.ArgumentParser(description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--port", type=int, default=6379)
    port = parser.parse_args().port
    try:
        connection = socket.create_connection(("127.0.0.1", port))
    except OSError:
        raise SystemExit(f"No server is listening on port {port}. Start yours first.")
    stream = connection.makefile("rb")
    try:
        while True:
            try:
                words = [w.encode() for w in shlex.split(input(f"{port}> "))]
            except ValueError as error:
                print(error)
                continue
            if not words:
                continue
            connection.sendall(b"*%d\r\n" % len(words) + b"".join(
                b"$%d\r\n%s\r\n" % (len(w), w) for w in words))
            print(show(read(stream)))
            while words[0].upper() == b"SUBSCRIBE":      # keep listening
                print(show(read(stream)))
    except (KeyboardInterrupt, EOFError):
        print()
    except ConnectionError:
        print("The server closed the connection.")


if __name__ == "__main__":
    main()
