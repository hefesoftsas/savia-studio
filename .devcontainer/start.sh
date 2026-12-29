#!/bin/sh
set -eu

# Reconcile dependencies on every start, including after switching branches.
bun install --frozen-lockfile
exec bun run dev
