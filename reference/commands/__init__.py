"""Importing a module here adds its commands to COMMANDS."""
from .registry import COMMANDS
from . import (admin, bits, geo, lists, pubsub, replicas, sortedsets,  # noqa: F401
               streams, strings, transactions)
