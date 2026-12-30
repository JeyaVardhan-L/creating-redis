"""Your server starts here. Chapter 1 tells you what to build first.

The checker always passes --port and --dir. Later chapters add more options.
"""
import argparse


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=6379)
    parser.add_argument("--dir", default=".")
    options, _ = parser.parse_known_args()
    print(f"TODO: listen on 127.0.0.1:{options.port}")


if __name__ == "__main__":
    main()
