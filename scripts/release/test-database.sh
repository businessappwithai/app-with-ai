#!/usr/bin/env bash
# The database a ready-to-run zip's README asks for, on a GitHub runner of any system: PostgreSQL with
# pgvector on localhost:5432, database `app`, user `postgres`, password `change-me`. For CI only: it
# installs software and sets a published password.
set -euo pipefail

case "$(uname -s)" in
  Linux)
    # The command in the README, word for word.
    docker run -d --name app-db -p 5432:5432 -e POSTGRES_PASSWORD=change-me -e POSTGRES_DB=app pgvector/pgvector:pg18
    psql=(docker exec app-db psql -U postgres -h 127.0.0.1)
    ;;
  Darwin)
    export HOMEBREW_NO_AUTO_UPDATE=1 HOMEBREW_NO_INSTALL_CLEANUP=1
    brew install --quiet postgresql@18 pgvector
    prefix="$(brew --prefix postgresql@18)"
    data="$(mktemp -d)/data"
    "$prefix/bin/initdb" -D "$data" -U postgres --auth-host=scram-sha-256 --pwfile=<(echo change-me) >/dev/null
    "$prefix/bin/pg_ctl" -D "$data" -l "$data.log" -w start
    psql=("$prefix/bin/psql" -U postgres -h 127.0.0.1)
    ;;
  MINGW* | MSYS*)
    pgroot="$(cygpath -u "${PGROOT:?the runner names its PostgreSQL in PGROOT}")"
    source="$(mktemp -d)"
    git clone -q --depth 1 --branch v0.8.1 https://github.com/pgvector/pgvector.git "$source/pgvector"
    studio="$("/c/Program Files (x86)/Microsoft Visual Studio/Installer/vswhere.exe" -latest -property installationPath)"
    printf '@call "%s\\VC\\Auxiliary\\Build\\vcvars64.bat"\r\n@nmake /NOLOGO /F Makefile.win\r\n@if errorlevel 1 exit /b 1\r\n@nmake /NOLOGO /F Makefile.win install\r\n' \
      "$studio" > "$source/pgvector/make.cmd"
    (cd "$source/pgvector" && PGROOT="$(cygpath -w "$pgroot")" cmd //c make.cmd > make.log 2>&1) || { tail -n 30 "$source/pgvector/make.log"; exit 1; }
    data="$source/data"
    echo change-me > "$source/password"
    "$pgroot/bin/initdb" -D "$(cygpath -w "$data")" -U postgres -E UTF8 --auth-host=scram-sha-256 --pwfile="$(cygpath -w "$source/password")" >/dev/null
    "$pgroot/bin/pg_ctl" -D "$(cygpath -w "$data")" -l "$(cygpath -w "$source/log")" -w start > /dev/null
    psql=("$pgroot/bin/psql" -U postgres -h 127.0.0.1)
    ;;
esac

export PGPASSWORD=change-me
for _ in $(seq 60); do "${psql[@]}" -d postgres -c 'select 1' >/dev/null 2>&1 && break; sleep 1; done
"${psql[@]}" -d postgres -tAc "select 1 from pg_database where datname = 'app'" | grep -q 1 ||
  "${psql[@]}" -d postgres -c 'create database app'
"${psql[@]}" -d app -tAc "select version(), (select default_version from pg_available_extensions where name = 'vector')"
