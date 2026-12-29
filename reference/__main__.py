import asyncio

from .config import parse
from .server import Server

try:
    asyncio.run(Server(parse()).serve())
except KeyboardInterrupt:
    pass
