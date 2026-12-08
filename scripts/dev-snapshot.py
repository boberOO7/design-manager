#!/usr/bin/env python3
"""Read a linked production dump, sanitize it, and restore it only to local Supabase."""

import hashlib
import tempfile
from contextlib import nullcontext
import json
import os
import re
import secrets
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CACHE = ROOT / ".local/prod-snapshot"
MANIFEST = CACHE / "current.json"
ADMIN_EMAIL = "admin@studioflow.local"
EMPLOYEE_EMAIL = "employee@studioflow.local"
EXCLUDED = (
    "google_calendar_server_credentials",
    "google_calendar_connections",
    "google_calendar_event_mappings",
    "google_calendar_reconciliation_jobs",
    # Session-bound capabilities and their queue cannot outlive excluded auth.sessions.
    "web_push_subscriptions",
    "web_push_deliveries",
    # Production OAuth capabilities and the workflows that rely on those grants.
    "ai_integration_authorization_codes",
    "ai_integration_tokens",
    "ai_integration_grants",
    "ai_integration_action_intents",
    "ai_integration_daily_digest_preferences",
    "finance_currencies",  # Seeded by a migration during every local reset.
)
COPY = re.compile(r'^COPY "public"\."([a-z_]+)" \((.+)\) FROM stdin;$')
UUID = re.compile(r"^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$", re.I)
SECRET_FIELD = re.compile(
    r"password|passphrase|secret|token|credential|authorization|api[_-]?key|"
    r"private[_-]?key|signing[_-]?key|access[_-]?key|webhook|smtp|database[_-]?url|"
    r"connection[_-]?string",
    re.I,
)
SECRET_VALUE = re.compile(
    r"-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----[\s\S]*?-----END (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|"
    r"\b(?:sb_secret_|sk-|gh[pousr]_|AIza|ya29\.)[A-Za-z0-9_-]{20,}\b|"
    r"\beyJ[A-Za-z0-9_-]{20,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]+\b|"
    r"\bBearer\s+[A-Za-z0-9._~-]{20,}\b|"
    r"([?&](?:access_token|refresh_token|api_key|client_secret|webhook_secret|password|token)=)[^&\s]+",
    re.I,
)


def command(args, *, capture=True, env=None):
    result = subprocess.run(args, cwd=ROOT, text=True, capture_output=capture, env=env)
    if result.returncode:
        detail = (result.stderr or result.stdout or "unknown error").strip()[-1200:]
        raise RuntimeError(f"{' '.join(args[:3])} failed: {detail}")
    return result.stdout


def read_only_source():
    """Require an existing read-only role on the currently linked project."""
    linked = ROOT / "supabase/.temp/linked-project.json"
    if not linked.exists():
        raise RuntimeError("Supabase project is not linked")
    ref = json.loads(linked.read_text())["ref"]
    url = os.environ.get("STUDIOFLOW_PROD_READONLY_DB_URL", "")
    parsed = urllib.parse.urlsplit(url)
    if (parsed.scheme not in ("postgres", "postgresql") or not parsed.username or
            not parsed.password or not parsed.hostname or parsed.port != 5432 or
            parsed.path != "/postgres"):
        raise RuntimeError("Set STUDIOFLOW_PROD_READONLY_DB_URL to the linked project's session/direct Postgres URL for an existing read-only role")
    if parsed.hostname != f"db.{ref}.supabase.co" and not parsed.username.endswith("." + ref):
        raise RuntimeError("Read-only database URL does not match the linked Supabase project")
    if parsed.hostname in ("localhost", "127.0.0.1"):
        raise RuntimeError("Production read-only database URL must be remote")
    values = {
        "PGHOST": parsed.hostname,
        "PGPORT": str(parsed.port),
        "PGUSER": urllib.parse.unquote(parsed.username),
        "PGDATABASE": parsed.path.lstrip("/"),
        "PGSSLMODE": "require",
        "PGOPTIONS": "-c default_transaction_read_only=on",
    }
    password = urllib.parse.unquote(parsed.password)
    if any("\n" in value or "\r" in value for value in (*values.values(), password)):
        raise RuntimeError("Invalid database URL")
    return values, password


def remote_pg(values, password, args, output=None):
    docker = ["docker", "exec", "-i"]
    for key, value in values.items():
        docker += ["-e", f"{key}={value}"]
    docker += ["supabase_db_design-manager", "sh", "-c",
               'IFS= read -r PGPASSWORD; export PGPASSWORD; exec "$@"', "sh", *args]
    result = subprocess.run(docker, cwd=ROOT, input=password + "\n", text=True,
                            stdout=output or subprocess.PIPE, stderr=subprocess.PIPE)
    if result.returncode:
        raise RuntimeError(f"Read-only production query failed: {result.stderr.strip()[-1200:]}")
    return result.stdout


def remote_dump(raw):
    values, password = read_only_source()
    permission_sql = """SELECT current_setting('transaction_read_only'),
      NOT (r.rolsuper OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication
        OR has_database_privilege(current_user,current_database(),'CREATE')
        OR has_schema_privilege(current_user,'public','CREATE')
        OR EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
                   WHERE n.nspname='public' AND c.relkind IN ('r','p')
                     AND has_table_privilege(current_user,c.oid,'INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER')))
      FROM pg_roles r WHERE r.rolname=current_user"""
    result = remote_pg(values, password, ["psql", "-XAt", "-F", "|", "-c", permission_sql]).strip()
    if result != "on|t":
        raise RuntimeError("Remote database role is not read-only; refusing to dump")
    args = ["pg_dump", "--data-only", "--quote-all-identifiers", "--no-owner", "--no-privileges", "--schema=public"]
    args += ["--exclude-table=public." + table for table in EXCLUDED]
    remote_pg(values, password, args, raw)
    raw.seek(0)


def local_status():
    try:
        output = command(["pnpm", "exec", "supabase", "status", "--output", "json"])
        status = json.loads(output[output.index("{"):])
        db_url, api_url, anon_key = status["DB_URL"], status["API_URL"], status["ANON_KEY"]
        if not re.match(r"^postgres(?:ql)?://[^@]+@(?:127\.0\.0\.1|localhost):\d+/", db_url):
            raise ValueError("Supabase DB URL is not local")
        if urllib.parse.urlparse(api_url).hostname not in ("127.0.0.1", "localhost"):
            raise ValueError("Supabase API URL is not local")
        command(["psql", db_url, "-XAt", "-c", "SELECT 1"])
        return db_url, api_url, anon_key
    except (KeyError, ValueError, RuntimeError) as error:
        raise RuntimeError(f"Local Supabase is unavailable: {error}") from error


def columns(db_url):
    sql = "SELECT table_name, column_name, data_type FROM information_schema.columns WHERE table_schema='public' ORDER BY table_name, ordinal_position"
    rows = command(["psql", db_url, "-XAt", "-F", "\t", "-c", sql])
    return {(table, column): kind for table, column, kind in (line.split("\t") for line in rows.splitlines())}


def unescape(value):
    if value == r"\N":
        return None
    return re.sub(r"\\([0-7]{3}|.)", lambda m: chr(int(m[1], 8)) if len(m[1]) == 3 and m[1][0] in "01234567" else {
        "n": "\n", "r": "\r", "t": "\t", "b": "\b", "f": "\f", "v": "\v", "\\": "\\",
    }.get(m[1], m[1]), value)


def escape(value):
    if value is None:
        return r"\N"
    return str(value).replace("\\", r"\\").replace("\t", r"\t").replace("\n", r"\n").replace("\r", r"\r")


def copy_blocks(path):
    table = None
    fields = []
    with (path.open(encoding="utf-8") if isinstance(path, Path) else nullcontext(path)) as source:
        source.seek(0)
        for line in source:
            if table is None:
                match = COPY.match(line.rstrip("\n"))
                if match:
                    table = match[1]
                    fields = [name.strip('"') for name in match[2].split(", ")]
                yield table, fields, line, False
            elif line == "\\.\n":
                yield table, fields, line, False
                table = None
            else:
                yield table, fields, line, True
    if table is not None:
        raise RuntimeError("Incomplete COPY block in production dump")


def identities(path):
    profiles = {}
    memberships = []
    projects = {}
    project_members = set()
    tasks = []
    for table, fields, line, is_row in copy_blocks(path):
        if not is_row or table not in ("profiles", "studio_members", "projects", "project_members", "tasks"):
            continue
        values = line.rstrip("\n").split("\t")
        if len(values) != len(fields):
            raise RuntimeError(f"Malformed {table} COPY row")
        row = dict(zip(fields, (unescape(value) for value in values)))
        if table == "profiles":
            if not row["id"] or not UUID.fullmatch(row["id"]):
                raise RuntimeError("Invalid production profile identifier")
            profiles[row["id"]] = row
        elif table == "studio_members" and row["is_active"] == "t":
            memberships.append(row)
        elif table == "projects":
            projects[row["id"]] = row
        elif table == "project_members" and row["is_active"] == "t":
            project_members.add((row["project_id"], row["user_id"]))
        elif table == "tasks" and row["status"] not in ("completed", "cancelled"):
            tasks.append(row)
    active_profiles = {user_id for user_id, row in profiles.items() if row["is_active"] == "t"}
    admin_id = next((member["user_id"] for member in sorted(memberships, key=lambda member: (member["studio_id"], member["user_id"]))
                     if member["system_role"] == "admin" and member["user_id"] in active_profiles
                     and profiles[member["user_id"]]["system_role"] == "admin"), None)
    if not admin_id:
        raise RuntimeError("Production dump has no active studio administrator to use for local login")
    counts = {}
    for task in tasks:
        user_id = task["assignee_id"]
        project = projects.get(task["project_id"])
        if (user_id and project and project["status"] in ("planned", "active")
                and project["archived_at"] is None
                and (task["project_id"], user_id) in project_members):
            key = (project["studio_id"], user_id)
            counts[key] = counts.get(key, 0) + 1
    employees = [(counts.get((member["studio_id"], member["user_id"]), 0), member["user_id"])
                 for member in memberships if member["system_role"] == "employee"
                 and member["user_id"] in active_profiles
                 and profiles[member["user_id"]]["system_role"] == "employee"]
    employee_count, employee_id = min(employees, key=lambda item: (-item[0], item[1])) if employees else (0, None)
    if not employee_id or employee_count == 0:
        raise RuntimeError("Production dump has no active employee with assigned active tasks")
    return admin_id, employee_id, employee_count


def redact_secret_values(value):
    return SECRET_VALUE.sub("[redacted credential]", value)


def scrub_json(value):
    if isinstance(value, dict):
        return {key: None if SECRET_FIELD.search(key) else scrub_json(item) for key, item in value.items()}
    if isinstance(value, list):
        return [scrub_json(item) for item in value]
    return redact_secret_values(value) if isinstance(value, str) else value


def sanitize(raw, target, schema):
    seen = set()
    target.touch(mode=0o600)
    os.chmod(target, 0o600)
    with target.open("w", encoding="utf-8") as output:
        output.write("SET session_replication_role = replica;\n")
        for table, fields, line, is_row in copy_blocks(raw):
            if table in EXCLUDED:
                raise RuntimeError(f"Excluded table {table} was included in the dump")
            if table and not is_row:
                seen.add(table)
            if not is_row:
                if line.startswith(("\\restrict ", "\\unrestrict ")):
                    output.write("-- " + line)
                elif line.startswith("\\") and line != "\\.\n":
                    raise RuntimeError("Unexpected pg_dump command outside COPY data")
                else:
                    output.write(line)
                continue
            values = line.rstrip("\n").split("\t")
            if len(values) != len(fields):
                raise RuntimeError(f"Malformed COPY row in {table}")
            cleaned = []
            for field, raw_value in zip(fields, values):
                kind = schema.get((table, field))
                if kind is None:
                    raise RuntimeError(f"Unknown remote column {table}.{field}; review sanitization before importing")
                if raw_value == r"\N":
                    cleaned.append(raw_value)
                elif table == "profiles" and field == "avatar_url":
                    cleaned.append(r"\N")
                elif table == "project_feedback" and field == "token":
                    # Keep required link tokens valid without retaining production capabilities.
                    cleaned.append(secrets.token_hex(32))
                elif SECRET_FIELD.search(field):
                    cleaned.append(r"\N")
                elif kind in ("json", "jsonb"):
                    original = json.loads(unescape(raw_value))
                    safe = scrub_json(original)
                    cleaned.append(raw_value if safe == original else escape(json.dumps(safe, ensure_ascii=False, separators=(",", ":"))))
                elif kind in ("text", "character varying", "character"):
                    original = unescape(raw_value)
                    safe = redact_secret_values(original)
                    cleaned.append(raw_value if safe == original else escape(safe))
                else:
                    cleaned.append(raw_value)
            output.write("\t".join(cleaned) + "\n")
    if "profiles" not in seen or "studio_members" not in seen:
        raise RuntimeError("Production dump is missing profiles or studio_members")
    data = target.read_text(encoding="utf-8")
    if SECRET_VALUE.search(data):
        raise RuntimeError("Sanitized snapshot still contains recognizable credential material")
    if any(name in data for name in EXCLUDED):
        raise RuntimeError("Sanitized snapshot mentions an excluded integration table")
    return hashlib.sha256(data.encode()).hexdigest()


def auth_sql(snapshot, admin_id, employee_id, password):
    rows = []
    for table, fields, line, is_row in copy_blocks(snapshot):
        if not is_row or table != "profiles":
            continue
        values = dict(zip(fields, (unescape(value) for value in line.rstrip("\n").split("\t"))))
        user_id = values["id"]
        email = ADMIN_EMAIL if user_id == admin_id else EMPLOYEE_EMAIL if user_id == employee_id else None
        email_sql = f"'{email}'" if email else "NULL"
        hashed = f"extensions.crypt('{password}', extensions.gen_salt('bf'))" if email else "NULL"
        confirmed = "now()" if email else "NULL"
        app_meta = "'{\"provider\":\"email\",\"providers\":[\"email\"]}'::jsonb" if email else "'{}'::jsonb"
        rows.append(
            f"('00000000-0000-0000-0000-000000000000','{user_id}',"
            f"'authenticated','authenticated',{email_sql},{hashed},{confirmed},"
            f"'','','','','','','','',{app_meta},'{{}}'::jsonb,now(),now())"
        )
    return (
        "INSERT INTO auth.users (instance_id,id,aud,role,email,encrypted_password,email_confirmed_at,"
        "confirmation_token,recovery_token,email_change_token_new,email_change_token_current,"
        "email_change,phone_change,phone_change_token,reauthentication_token,"
        "raw_app_meta_data,raw_user_meta_data,created_at,updated_at) VALUES\n"
        + ",\n".join(rows) + ";\n"
        + "INSERT INTO auth.identities (provider_id,user_id,identity_data,provider,created_at,updated_at) "
        + f"SELECT id::text,id,jsonb_build_object('sub',id::text,'email',email,'email_verified',false,'phone_verified',false),'email',now(),now() FROM auth.users WHERE id IN ('{admin_id}','{employee_id}');\n"
    )


VERIFY_SQL = """
DO $$
DECLARE fk record; required text; matches text; broken boolean;
BEGIN
  FOR fk IN SELECT oid, conname, conrelid, confrelid FROM pg_constraint
            WHERE contype='f' AND connamespace IN ('public'::regnamespace, 'auth'::regnamespace) LOOP
    SELECT string_agg(format('c.%I IS NOT NULL', child.attname), ' AND ' ORDER BY key.ord),
           string_agg(format('p.%I = c.%I', parent.attname, child.attname), ' AND ' ORDER BY key.ord)
      INTO required, matches
    FROM pg_constraint constraint_row
    CROSS JOIN LATERAL unnest(constraint_row.conkey, constraint_row.confkey) WITH ORDINALITY key(child_no,parent_no,ord)
    JOIN pg_attribute child ON child.attrelid=fk.conrelid AND child.attnum=key.child_no
    JOIN pg_attribute parent ON parent.attrelid=fk.confrelid AND parent.attnum=key.parent_no
    WHERE constraint_row.oid=fk.oid;
    EXECUTE format('SELECT EXISTS (SELECT 1 FROM %s c WHERE %s AND NOT EXISTS (SELECT 1 FROM %s p WHERE %s))',
                   fk.conrelid::regclass, required, fk.confrelid::regclass, matches) INTO broken;
    IF broken THEN RAISE EXCEPTION 'Snapshot violates foreign key %', fk.conname; END IF;
  END LOOP;
END $$;
"""


def local_auth_user(request):
    for attempt in range(11):
        try:
            with urllib.request.urlopen(request, timeout=15) as response:
                return json.load(response)["user"]
        except urllib.error.HTTPError as error:
            if error.code != 502 or attempt == 10:
                raise
            if attempt == 0:
                # A local reset can restart Auth at a different IP while Kong caches the old one.
                command(["docker", "exec", "supabase_kong_design-manager", "kong", "reload"])
            time.sleep(1)


def restore(db_url, api_url, anon_key, snapshot, admin_id, employee_id, password):
    auth_file = CACHE / ".auth-restore.sql"
    verify_file = CACHE / ".verify-restore.sql"
    try:
        auth_file.write_text(auth_sql(snapshot, admin_id, employee_id, password), encoding="utf-8")
        verify_file.write_text(VERIFY_SQL, encoding="utf-8")
        os.chmod(auth_file, 0o600)
        command(["pnpm", "exec", "supabase", "db", "reset", "--local", "--no-seed", "--yes"])
        command(["psql", db_url, "-X", "-v", "ON_ERROR_STOP=1", "-1", "-f", str(auth_file), "-f", str(snapshot), "-f", str(verify_file)])
        for email, user_id, role in ((ADMIN_EMAIL, admin_id, "admin"), (EMPLOYEE_EMAIL, employee_id, "employee")):
            payload = json.dumps({"email": email, "password": password}).encode()
            request = urllib.request.Request(api_url + "/auth/v1/token?grant_type=password", data=payload,
                                             headers={"apikey": anon_key, "Content-Type": "application/json"})
            user = local_auth_user(request)
            if user["id"] != user_id:
                raise RuntimeError(f"Local Auth signed {email} in as the wrong profile")
            check = command(["psql", db_url, "-XAt", "-c", f"SELECT count(*) FROM public.studio_members WHERE user_id='{user_id}' AND system_role='{role}' AND is_active"])
            if check.strip() != "1":
                raise RuntimeError(f"Local {role} account has no matching active membership")
    finally:
        auth_file.unlink(missing_ok=True)
        verify_file.unlink(missing_ok=True)


def print_personas(password, employee_count):
    print(f"Local dev personas (shared password: {password}):")
    print(f"  {ADMIN_EMAIL} — admin")
    print(f"  {EMPLOYEE_EMAIL} — employee ({employee_count} assigned active tasks)")


def refresh():
    db_url, api_url, anon_key = local_status()
    schema = columns(db_url)
    CACHE.mkdir(parents=True, exist_ok=True, mode=0o700)
    os.chmod(CACHE, 0o700)
    name = f"snapshot-{secrets.token_hex(8)}.sql"
    sanitized = CACHE / name
    try:
        # An unnamed file disappears even if the process is interrupted.
        with tempfile.TemporaryFile(mode="w+t", encoding="utf-8", dir=CACHE) as raw:
            remote_dump(raw)
            admin_id, employee_id, employee_count = identities(raw)
            digest = sanitize(raw, sanitized, schema)
        os.chmod(sanitized, 0o600)
        password = secrets.token_urlsafe(18)
        restore(db_url, api_url, anon_key, sanitized, admin_id, employee_id, password)
        previous = json.loads(MANIFEST.read_text()) if MANIFEST.exists() else None
        staged = CACHE / ".current.json.tmp"
        staged.write_text(json.dumps({"file": name, "sha256": digest, "password": password}) + "\n")
        os.chmod(staged, 0o600)
        staged.replace(MANIFEST)
        if previous:
            (CACHE / previous["file"]).unlink(missing_ok=True)
        print("Sanitized snapshot saved.")
        print_personas(password, employee_count)
    except Exception:
        sanitized.unlink(missing_ok=True)
        raise


def reset():
    db_url, api_url, anon_key = local_status()
    if not MANIFEST.exists():
        raise RuntimeError("No cached sanitized snapshot; run pnpm dev:refresh-prod first")
    saved = json.loads(MANIFEST.read_text())
    snapshot = CACHE / saved["file"]
    if not snapshot.is_file() or hashlib.sha256(snapshot.read_bytes()).hexdigest() != saved["sha256"]:
        raise RuntimeError("Cached snapshot is missing or changed; refresh it before resetting")
    admin_id, employee_id, employee_count = identities(snapshot)
    restore(db_url, api_url, anon_key, snapshot, admin_id, employee_id, saved["password"])
    print("Restored cached snapshot.")
    print_personas(saved["password"], employee_count)


def self_test():
    assert unescape(escape("a\tb\nc\\d")) == "a\tb\nc\\d"
    assert redact_secret_values("Bearer " + "a" * 24) == "[redacted credential]"
    assert scrub_json({"display": "Visible", "nested": {"client_secret": "secret"}}) == {"display": "Visible", "nested": {"client_secret": None}}
    admin_id = "11111111-1111-4111-8111-111111111111"
    member_id = "22222222-2222-4222-8222-222222222222"
    studio_id = "33333333-3333-4333-8333-333333333333"
    other_id = "44444444-4444-4444-8444-444444444444"
    rows = [
        ("profiles", {"id": admin_id, "full_name": "Olena Коваль", "email": "olena@example.com", "job_title": "Lead Architect", "avatar_url": "https://production.example/storage/avatar.jpg", "system_role": "admin", "is_active": "t"}),
        ("profiles", {"id": member_id, "full_name": "Ivan Petrenko", "email": "ivan@example.com", "job_title": "Designer", "avatar_url": "user/avatar.jpg", "system_role": "employee", "is_active": "t"}),
        ("profiles", {"id": other_id, "full_name": "Other Employee", "email": "other@example.com", "job_title": "Designer", "avatar_url": None, "system_role": "employee", "is_active": "t"}),
        ("studio_members", {"studio_id": studio_id, "user_id": admin_id, "system_role": "admin", "is_active": "t"}),
        ("studio_members", {"studio_id": studio_id, "user_id": member_id, "system_role": "employee", "is_active": "t"}),
        ("studio_members", {"studio_id": studio_id, "user_id": other_id, "system_role": "employee", "is_active": "t"}),
        ("project_members", {"project_id": studio_id, "user_id": member_id, "is_active": "t"}),
        ("project_members", {"project_id": studio_id, "user_id": other_id, "is_active": "t"}),
        ("projects", {"id": studio_id, "name": "Kyiv family apartment", "description": "Warm oak and stone", "client_name": "Family K", "studio_id": studio_id, "status": "active", "archived_at": None}),
        ("tasks", {"id": studio_id, "title": "Kitchen lighting plan", "description": "Pendant over island\nTrack by window", "status": "in_progress", "project_id": studio_id, "assignee_id": member_id}),
        ("tasks", {"id": other_id, "title": "Finish lighting plan", "status": "todo", "project_id": studio_id, "assignee_id": member_id}),
        ("tasks", {"id": admin_id, "title": "Review samples", "status": "todo", "project_id": studio_id, "assignee_id": other_id}),
        ("tasks", {"id": "55555555-5555-4555-8555-555555555555", "title": "Old sample task", "status": "completed", "project_id": studio_id, "assignee_id": other_id}),
        ("tasks", {"id": "66666666-6666-4666-8666-666666666666", "title": "Cancelled sample task", "status": "cancelled", "project_id": studio_id, "assignee_id": other_id}),
        ("office_assignments", {"id": studio_id, "title": "Prepare samples", "description": "Bring oak and stone"}),
        ("equipment", {"id": studio_id, "display_name": "Rendering workstation", "serial_number": "ABC-123"}),
        ("finance_accounts", {"id": studio_id, "name": "Operating account", "opening_balance": "12500.00"}),
        ("crm_candidates", {"id": studio_id, "full_name": "Nadia Applicant", "email": "nadia@example.com", "phone": "+380501234567"}),
        ("calendar_events", {"id": studio_id, "meeting_url": "https://meet.example.com/design-review"}),
        ("project_feedback", {"id": studio_id, "project_id": studio_id, "token": "a" * 64, "revoked_at": None}),
        ("project_feedback", {"id": other_id, "project_id": studio_id, "token": "b" * 64, "revoked_at": "2026-11-06 12:37:51+00"}),
        ("notifications", {"id": studio_id, "metadata": json.dumps({"leadName": "Family K", "contactEmail": "client@example.com", "access_token": "ya29." + "a" * 24})}),
    ]
    schema = {(table, field): "jsonb" if field == "metadata" else "text" for table, row in rows for field in row}
    with tempfile.TemporaryDirectory() as directory:
        raw, safe = Path(directory) / "raw.sql", Path(directory) / "safe.sql"
        with raw.open("w") as output:
            for table, row in rows:
                output.write(f'COPY "public"."{table}" (' + ", ".join(f'"{field}"' for field in row) + ") FROM stdin;\n")
                output.write("\t".join(escape(value) for value in row.values()) + "\n\\.\n")
        assert identities(raw) == (admin_id, member_id, 2)
        sanitize(raw, safe, schema)
        preserved = {}
        for table, fields, line, is_row in copy_blocks(safe):
            if is_row:
                preserved.setdefault(table, []).append(dict(zip(fields, (unescape(value) for value in line.rstrip("\n").split("\t")))))
        for table, row in rows:
            if table in ("notifications", "profiles", "project_feedback"):
                continue
            assert row in preserved[table], f"Ordinary {table} data changed"
        feedback_rows = preserved["project_feedback"]
        local_tokens = [row["token"] for row in feedback_rows]
        production_tokens = {row["token"] for table, row in rows if table == "project_feedback"}
        assert all(token is not None and re.fullmatch(r"[a-f0-9]{64}", token) for token in local_tokens)
        assert len(set(local_tokens)) == len(feedback_rows)
        assert not production_tokens.intersection(local_tokens)
        assert all(token not in safe.read_text() for token in production_tokens)
        assert [{key: value for key, value in row.items() if key != "token"} for row in feedback_rows] == [
            {key: value for key, value in row.items() if key != "token"}
            for table, row in rows if table == "project_feedback"
        ]
        assert all(row["avatar_url"] is None for row in preserved["profiles"])
        assert [row["id"] for row in preserved["profiles"]] == [admin_id, member_id, other_id]
        metadata = json.loads(preserved["notifications"][0]["metadata"])
        assert metadata == {"leadName": "Family K", "contactEmail": "client@example.com", "access_token": None}
        auth = auth_sql(safe, admin_id, member_id, "local-test-password")
        assert all(email not in auth for email in ("olena@example.com", "ivan@example.com", "other@example.com"))
        assert auth.count("extensions.crypt(") == 2 and auth.count("INSERT INTO auth.identities") == 1
        assert ADMIN_EMAIL in auth and EMPLOYEE_EMAIL in auth
        assert f"'{other_id}','authenticated','authenticated',NULL,NULL,NULL" in auth
        ordinary_data = raw.read_text()
        for table, field in (("google_calendar_server_credentials", "encrypted_refresh_token"),
                             ("web_push_subscriptions", "session_id"),
                             ("web_push_deliveries", "subscription_id"),
                             ("ai_integration_authorization_codes", "code_hash"),
                             ("ai_integration_tokens", "token_hash"),
                             ("ai_integration_grants", "id"),
                             ("ai_integration_action_intents", "grant_id"),
                             ("ai_integration_daily_digest_preferences", "grant_id")):
            raw.write_text(ordinary_data + f'COPY "public"."{table}" ("{field}") FROM stdin;\n{studio_id}\n\\.\n')
            try:
                sanitize(raw, safe, {**schema, (table, field): "text"})
            except RuntimeError as error:
                assert f"Excluded table {table}" in str(error)
            else:
                raise AssertionError(f"Excluded table {table} was imported")
    print("Sanitizer checks passed")


if __name__ == "__main__":
    try:
        if sys.argv[1:] == ["refresh"]:
            refresh()
        elif sys.argv[1:] == ["reset"]:
            reset()
        elif sys.argv[1:] == ["self-test"]:
            self_test()
        else:
            raise RuntimeError("Usage: dev-snapshot.py refresh|reset|self-test")
    except (RuntimeError, ValueError, OSError, urllib.error.URLError) as error:
        print(f"Snapshot workflow failed: {error}", file=sys.stderr)
        sys.exit(1)
