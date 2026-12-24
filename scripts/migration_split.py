"""Split a migration the way Supabase CLI 2.72.7 does.

pkg/parser SplitAndTrim walks the file with a small state machine. A semicolon
ends a statement only outside quotes, dollar quotes, comments, parentheses, and
BEGIN ATOMIC bodies. The stored statement has its trailing semicolons and
surrounding whitespace removed. Empty pieces are dropped. Comments and
whitespace inside a statement stay.

This is that splitter, not "the whole file as one element".
"""

from __future__ import annotations

_ATOMIC = "ATOMIC"
_END = "END"


class _Ready:
    def next(self, char: str, data: str) -> object | None:
        if char == "$":
            return _Tag(len(data) - 1)
        if char in ("'", '"'):
            return _Quote(char)
        if char == "-":
            return _Comment()
        if char == "/":
            return _Block()
        if char == "\\":
            return _Escape()
        if char == ";":
            return None
        if char == "(":
            return _Atomic(_Ready(), ")")
        if char in ("c", "C") and data[-len(_ATOMIC):].lower() == _ATOMIC.lower():
            return _Atomic(_Ready(), _END)
        return self


class _Comment:
    def next(self, char: str, data: str) -> object:
        if char == "-":
            return _Dollar("\n")
        return _Ready().next(char, data)


class _Block:
    def __init__(self) -> None:
        self.depth = 0

    def next(self, char: str, data: str) -> object:
        window = data[-2:]
        if window == "/*":
            self.depth += 1
            return self
        if self.depth == 0:
            return _Ready().next(char, data)
        if window == "*/":
            self.depth -= 1
            if self.depth == 0:
                return _Ready()
        return self


class _Quote:
    def __init__(self, delimiter: str) -> None:
        self.delimiter = delimiter
        self.escape = False

    def next(self, char: str, data: str) -> object:
        if self.escape:
            if char == self.delimiter:
                self.escape = False
                return self
            return _Ready().next(char, data)
        if char == self.delimiter:
            self.escape = True
        return self


class _Dollar:
    def __init__(self, delimiter: str) -> None:
        self.delimiter = delimiter

    def next(self, char: str, data: str) -> object:
        if data[-len(self.delimiter):] == self.delimiter:
            return _Ready()
        return self


class _Tag:
    def __init__(self, offset: int) -> None:
        self.offset = offset

    def next(self, char: str, data: str) -> object:
        if char == "$":
            return _Dollar(data[self.offset:])
        if char.isalnum() or char == "_":
            return self
        return _Ready().next(char, data)


class _Escape:
    def next(self, char: str, data: str) -> object:
        return _Ready()


class _Atomic:
    def __init__(self, prev: object, delimiter: str) -> None:
        self.prev = prev
        self.delimiter = delimiter

    def next(self, char: str, data: str) -> object:
        current = self.prev.next(char, data)  # type: ignore[attr-defined]
        if current is not None:
            self.prev = current
        if isinstance(self.prev, _Ready):
            window = data[-len(self.delimiter):]
            if window.lower() == self.delimiter.lower():
                return _Ready()
        return self


def split_sql(sql: str) -> list[str]:
    """CLI Split: keep the semicolon and surrounding whitespace."""
    state: object = _Ready()
    start = 0
    tokens: list[str] = []
    for index, char in enumerate(sql):
        state = state.next(char, sql[: index + 1])  # type: ignore[attr-defined]
        if state is None:
            tokens.append(sql[start : index + 1])
            start = index + 1
            state = _Ready()
    if start < len(sql):
        tokens.append(sql[start:])
    return tokens


def split_and_trim(sql: str) -> list[str]:
    """CLI SplitAndTrim: the statements array stored in schema_migrations."""
    statements: list[str] = []
    for token in split_sql(sql):
        trimmed = token.rstrip(";").strip()
        if trimmed:
            statements.append(trimmed)
    return statements


def self_test() -> None:
    """The CLI 2.72.7 parser cases, plus the trimmed form the ledger stores."""
    def check_split(parts: list[str]) -> None:
        got = split_sql("".join(parts))
        if got != parts:
            raise SystemExit(f"split mismatch: {got!r} != {parts!r}")

    check_split(["END;", "-- comment"])
    check_split(["SELECT --; 1"])
    check_split(["- ;", "END"])
    check_split(["-- /* \n;", " */ END"])
    check_split(["SELECT /* ; */ 1;"])
    check_split(["SELECT /*; /*;*/ ;*/ 1"])
    check_split(["/ * ;", " */ END"])
    check_split([";", "END;", ";"])
    check_split(["BEGIN ;", " END"])
    check_split(["\\;;", "\\;"])
    check_split(["$tag$ any ; string$tag$"])
    check_split(['$$"Dane\'s horse"$$'])
    check_split(['SELECT "$";', " $$"])
    check_split(["SELECT ';' 1"])
    check_split(["SELECT ';'';' 1"])
    check_split(["SELECT '\\';", " 1'"])
    check_split(['CREATE POLICY "cats;dogs" on cats_dogs;', " END"])
    check_split(['CREATE POLICY "cat\'s and dog\'s" on cats_dogs;', " END"])
    check_split(['CREATE POLICY "pet""name" on pets;', " END"])
    check_split([
        'CREATE RULE notify_me AS ON UPDATE TO mytable DO (NOTIFY mytable; SELECT "1");',
        "SELECT 1",
    ])
    check_split(["CREATE RULE notify_me AS ON UPDATE TO mytable DO (-- )\nSELECT ')';\n-- )\n)\n"])
    body = (
        "CREATE FUNCTION add(a integer, b integer) RETURNS integer\n"
        "LANGUAGE SQL\nIMMUTABLE STRICT PARALLEL SAFE\nRETURNS NULL ON NULL INPUT\n"
        "BEGIN ATOMIC\n SELECT 'add';\n SELECT a + b;\nEND;"
    )
    check_split([body])
    check_split(["begin atomic; select 'end'; end"])
    check_split(["CREATE FUNCTION test() BEGIN\nATOMIC-- END;\n-- END;\nEND\n;"])
    trimmed = split_and_trim("create table t(); drop table t; alter table t drop column c")
    if trimmed != ["create table t()", "drop table t", "alter table t drop column c"]:
        raise SystemExit(f"trim mismatch: {trimmed!r}")
    dollar = split_and_trim("create function f() returns void language plpgsql as $$\nbegin\n  perform 1;\nend;\n$$;")
    if len(dollar) != 1 or "perform 1;" not in dollar[0]:
        raise SystemExit(f"dollar body was split: {dollar!r}")
    print("split ok")
