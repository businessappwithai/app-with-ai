#!/usr/bin/env bash
# The database a ready-to-run zip's README asks for, on a GitHub runner of any system: PostgreSQL with
# pgvector on localhost:5432, database `app`, user `postgres`, password `change-me`. For CI only: it
# sets a published password.
#
# On Linux it is the README's own Docker command. The Mac and Windows runners have no Docker, so there
# it is conda-forge's pgvector and the PostgreSQL it was built for, unpacked into a temporary folder.
set -euo pipefail

export PGPASSWORD=change-me
system="$(uname -s)-$(uname -m)"
if [ "${system%%-*}" = Linux ]; then
  docker run -d --name app-db -p 5432:5432 -e POSTGRES_PASSWORD=change-me -e POSTGRES_DB=app pgvector/pgvector:pg18
  psql=(docker exec app-db psql -U postgres -h 127.0.0.1)
else
  work="$(mktemp -d)"
  case "$system" in
    Darwin-arm64) platform=osx-arm64 mamba=bin/micromamba programs=bin ;;
    Darwin-*) platform=osx-64 mamba=bin/micromamba programs=bin ;;
    MINGW* | MSYS*) platform=win-64 mamba=Library/bin/micromamba.exe programs=Library/bin work="$(cygpath -m "$work")" ;;
    *) echo "no database for $system" >&2; exit 1 ;;
  esac
  (cd "$work" && curl -fsSL "https://conda.anaconda.org/conda-forge/$platform/micromamba-2.10.0-1.tar.bz2" -o mamba.tar.bz2 &&
    tar -xjf mamba.tar.bz2 "$mamba")
  MAMBA_ROOT_PREFIX="$work/root" "$work/$mamba" create -y -q -p "$work/env" -c conda-forge --override-channels \
    postgresql pgvector=0.8.6
  echo change-me > "$work/password"
  # Windows finds a program's libraries on the PATH.
  [ "$platform" != win-64 ] || export PATH="$(cygpath -u "$work")/env/$programs:$(cygpath -u "$work")/env:$PATH"
  "$work/env/$programs/initdb" -D "$work/data" -U postgres -E UTF8 --auth-host=scram-sha-256 --pwfile="$work/password" > /dev/null
  "$work/env/$programs/pg_ctl" -D "$work/data" -l "$work/log" -w start > /dev/null
  psql=("$work/env/$programs/psql" -U postgres -h 127.0.0.1)
fi

for _ in $(seq 60); do "${psql[@]}" -d postgres -c 'select 1' >/dev/null 2>&1 && break; sleep 1; done
"${psql[@]}" -d postgres -tAc "select 1 from pg_database where datname = 'app'" | grep -q 1 ||
  "${psql[@]}" -d postgres -c 'create database app'
"${psql[@]}" -d app -tAc "select version(), (select default_version from pg_available_extensions where name = 'vector')"
