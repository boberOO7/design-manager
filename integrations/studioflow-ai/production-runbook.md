# Контрольований production-реліз StudioFlow AI

## Стан на 29 листопада 2026

**Перший production-реліз розгортає код із вимкненим MCP.** Перед змінами потрібно підтвердити Vercel environment, відновлення backup і пакет міграцій. Read-only пілот має окремий допуск після перевірки делегованого Auth. Прапорець дій, cron доставки digest і клієнтські автоматизації залишаються вимкненими.

Коміт `9e94278` уже розгорнуто з вимкненим MCP. Hosted і локальна історії на момент цього релізу містили 407 однакових міграцій. Перший реліз і [read-only пілот Codex](#read-only-пілот-codex) описані для історії. Для чинного релізу див. [доступ адміністраторів](#перехід-зі-списку-пілоту-на-доступ-адміністраторів).

| Межа | Зібрані докази |
| --- | --- |
| Vercel | `https://studio-flow.space/login` → 200, Vercel, HTTPS з HSTS. MCP і два discovery endpoint → 404. Останній успішний GitHub Production record має SHA `a763712beccd` та deployment `design-manager-a1ii65faw-studio-flow2.vercel.app`. Прямий URL цього деплою теж відповідає 200 на /login. Vercel Management API без доступу до проєкту повернув 403. Значення змінних, налаштування проєкту й активний alias слід звірити в dashboard. |
| Supabase | `znzarmgdhddwuxzgvchq` має назву `studioflow-development` і є production ref за чинною конфігурацією StudioFlow. Статус ACTIVE_HEALTHY, PostgreSQL 17.6, `pg_cron` 1.6.4 і `pgcrypto` 1.3. Перевірені `cron.schedule`, `cron.alter_job`, `get_personal_task_ids()`, базові таблиці і RLS на `project_activity`. AI-таблиці та AI cron jobs ще відсутні. Auth Site URL — `https://studio-flow.space`, TTL JWT — 3600 с. Management API підтвердив ES256 `in_use` (kid `e7f1dec0…`) і HS256 `previously_used`. Supabase-generated private signing key не експортується. Поточний issuer і всі ключі зберігаються під керуванням Supabase. |
| Відновлення | Management API повернув порожній список backups і вимкнений PITR. Власний зашифрований архів `20261129T135932Z` відновлено в ізольованому PostgreSQL 17.6. Усі 194 перевірені лічильники збіглися зі snapshot. В архіві є SQL-схема й дані, окремо збережено ролі та grants без паролів. |
| Міграції | Усі 391 hosted version/name збігаються з локальними, остання `20261125140402`. `supabase db push --linked --dry-run` підтвердив 16 pending migrations без seed або custom roles. Усі 16 застосовано під роллю `postgres` до ізольованої копії production. Кінцева версія `20261129162400`, 407 записів. Історію застосованих міграцій збережено. Перевірки на відновлених даних пройшли. На live БД залишається ризик блокувань від конкурентних запитів. |
| Staging | Supabase Branches порожній, інші доступні проєкти неактивні. У GitHub немає середовища Staging. Історичний Preview record сам по собі не підтверджує окрему БД або Auth. Vercel Git у репозиторії автоматично деплоїть лише main. Якщо власник підтвердить наявну ізольовану пару Vercel і Supabase, використати її першою зі своїм HTTPS origin і ключем. За поточними даними використати staged Vercel deployment і малий пілот у production. |
| Незалежне рев’ю | Локально перевірені одноразовий OAuth-код з PKCE, exact callback, issuer/resource, ротація та відкликання. Opaque credentials прив’язані до користувача і студії. Внутрішній JWT живе 90 с, повторно перевіряється через Auth, а читання виконується в RLS-контексті користувача. RPC для OAuth metadata доступні service role, а RPC налаштувань і згоди перевіряють поточного користувача. Цей запис описує попередній реліз. Для делегованих дій виконайте перевірки нижче. Старий Vercel deployment URL блокує перевірка канонічного Host. |
| `list_project_changes` | Автоматизацію залишити вимкненою. `created_at` використовує час початку транзакції. У локальній копії структури таблиці запит до першого вікна, replay і запит після просування курсора повернули 0 записів. Після пізнього коміту ручний запит того самого першого вікна повернув 1 запис. OFFSET на живій вибірці також може повторити межовий запис. Інструмент для ручного огляду завжди повертає `complete: false` і `dataGaps`, також для останньої або порожньої сторінки. `hasMore` описує поточну вибірку. Activity view залишається доступним. Для автоматизації потрібен механізм, який підтверджує повноту за порядком комітів, і перевірка пізнього коміту та конкурентної пагінації. |

Докази Phase 0–6 і їхні команди збережено у [звіті реалізації](../../docs/integrations/studioflow-ai-plan.md). Джерела hosted стану — [GitHub Production deployments](https://api.github.com/repos/boberOO7/design-manager/deployments?environment=Production), [публічний Supabase JWKS](https://znzarmgdhddwuxzgvchq.supabase.co/auth/v1/.well-known/jwks.json), Supabase Management inventory, read-only SQL і HTTP-запити до канонічного домену.

## 1. Погодження і read-only preflight

1. Погодити точний release SHA, включно з локальними виправленнями, і 4 успадковані міграції. На момент перевірки remote main має SHA `a763712beccd`, а кандидат міститься у локальному main. Feature-гілка збережена. Публікація в main запустить автоматичний production deployment за поточною конфігурацією. Для контрольованої промоції спочатку використати CLI deployment з цього exact SHA.
2. У Vercel `studio-flow2/design-manager` зафіксувати current production deployment і зберегти його immutable URL для rollback. Перевірити Production environment за іменами змінних, build command, project access і канонічний домен. У Supabase підтвердити точку відновлення та перевірити звичайний сеанс у браузері до міграцій.
3. Звірити ref та список міграцій. Команди нижче припускають наявну авторизацію CLI і checkout, прив’язаний до цільових проєктів.

```sh
git status --short --branch
git rev-parse --verify HEAD
git ls-remote --heads origin main
vercel inspect https://studio-flow.space --scope studio-flow2

test "$(cat supabase/.temp/project-ref)" = znzarmgdhddwuxzgvchq &&
  pnpm exec supabase migration list --linked &&
  pnpm exec supabase db push --linked --dry-run
```

Очікуваний план починається з `20261127120000_task_work_timeline`, `20261127120100_task_plan_slot_calendar_timezone`, `20261127123000_work_log_lunch_breaks`, `20261128001500_studio_workday_guide` і продовжується всіма AI-файлами від `20261129130000` до `20261129162400`. Зупинитися при відмінності в ref, SHA, версіях, очікуваних об'єктах або незатверджених змінах.

Для Vercel використовувати чистий worktree погодженого коміту, щоб у завантаження потрапили лише файли релізу. Встановити `studioflow_release_sha` в погоджений SHA і виконати локальну прив’язку до існуючого проєкту. За відсутності CLI звірити ці самі відомості в dashboard. [Vercel link](https://vercel.com/docs/cli/link), [Vercel env](https://vercel.com/docs/cli/env).

```sh
mkdir -p tmp
studioflow_release_checkout="$(mktemp -d "$PWD/tmp/studioflow-release.XXXXXX")"
git worktree add --detach "$studioflow_release_checkout" "${studioflow_release_sha:?Set the approved SHA}"
vercel link --cwd "$studioflow_release_checkout" --project design-manager --scope studio-flow2
vercel env list --environment production --cwd "$studioflow_release_checkout" --scope studio-flow2
```

Команди Supabase CLI для hosted БД використовують наявний підключений проєкт. Перед запуском перевірити ref і використовувати погоджені облікові дані в середовищі. Без них CLI може створити або оновити пароль короткоживучої managed login role. Дозвіл на цей механізм під час підготовки стосувався лише backup. [Supabase CLI login roles](https://supabase.com/kb/troubleshooting/permission-denied-when-deleting-the-cli_login_postgres-role-808bae).

### Точка відновлення

Перед DDL перевірити checksum зашифрованого архіву й запис ізольованого відновлення. Зафіксувати час знімка і допустиму втрату записів після нього. За можливості зробити свіжий знімок відразу перед міграціями в коротке вікно зупинки записів. Повний restore — аварійне відновлення до часу знімка. Зберігати архів і матеріал розшифрування в окремих приватних каталогах поза Git і шляхами для тимчасових артефактів. [Supabase backup and restore](https://supabase.com/docs/guides/platform/migrating-within-supabase/backup-restore).

```sh
(cd "${studioflow_backup_dir:?Set the protected backup directory}" && sha256sum -c SHA256SUMS)
```

Репетиція відновлення працює в окремій БД PostgreSQL 17 без мережі, без підключення застосунку і з вимкненими cron та pg_net. Спочатку підготувати вбудовані ролі Supabase та відсутні role identities з окремого архіву ролей. Виконати `pg_restore --exit-on-error --single-transaction` у порожню БД. Звірити migration history, лічильники таблиць, дані Work Log, RLS і cron. Вміст Storage objects, Supabase Auth/API configuration, паролі DB-ролей та розшифрування Vault потребують окремої процедури відновлення сервісів. Логічний архів охоплює SQL-метадані Storage, а секрети Vault залишаються зашифрованими ключем проєкту. [Supabase database backups](https://supabase.com/docs/guides/platform/backups).

## 2. Vercel environment і рішення щодо ES256

| Змінна Vercel Production | Перший реліз |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | `https://znzarmgdhddwuxzgvchq.supabase.co` |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Чинний publishable key цього проєкту. |
| `SUPABASE_SECRET_KEY` | Чинний server-only secret цього проєкту. |
| `STUDIOFLOW_AI_ORIGIN` | Відсутня або порожня. |
| `STUDIOFLOW_AI_ACTIONS_ENABLED` | `false`. |
| `STUDIOFLOW_AI_SUPABASE_SIGNING_JWK`, `STUDIOFLOW_AI_LOCAL_JWT_SECRET` | Відсутні. |
| `STUDIOFLOW_AI_OAUTH_CLIENTS`, `STUDIOFLOW_AI_DCR_REDIRECT_URIS` | Порожні до пілоту. |

**Рішення для production.** Підпис Supabase Auth лишається у Supabase. Імпорт приватного P-256 ключа створив би новий матеріал довіри, а його копія у Vercel дозволяла б випускати JWT із довільним користувачем і роллю для всього проєкту. Standby key видно у JWKS, а задокументоване прийняття його підписів починається після ротації. Custom OIDC теж додає довіреного issuer для Data API, Storage і Realtime, тому потребує окремого обмеження claims і RLS. [Supabase JWT Signing Keys](https://supabase.com/docs/guides/auth/signing-keys), [Custom OIDC provider](https://supabase.com/docs/guides/auth/third-party/custom-oidc).

Кандидат пілоту використовує Supabase-issued ES256 і конфіденційний внутрішній OAuth-клієнт. Production signing keys лишаються у Supabase. Змінні внутрішнього підписанта першого релізу можна залишити порожніми. [Supabase OAuth 2.1](https://supabase.com/docs/guides/auth/oauth-server), [OAuth token security і RLS](https://supabase.com/docs/guides/auth/oauth-server/token-security).

## 3. DDL і контрольований Vercel deployment

Після дозволу на віддалені зміни та фіксації backup виконати весь узгоджений пакет міграцій поспіль. Перша міграція digest створює активний cron job, а фінальна переводить job у `active=false`. Початковий стан tenant access і персональних підписок вимкнений. Перевірити кінцевий стан перед розгортанням застосунку.

```sh
test "$(cat supabase/.temp/project-ref)" = znzarmgdhddwuxzgvchq &&
  pnpm exec supabase db push --linked
pnpm exec supabase migration list --linked
```

У SQL Editor виконати read-only перевірку.

```sql
select max(version) from supabase_migrations.schema_migrations;
select jobname, active from cron.job
where jobname in ('studioflow-ai-daily-digest', 'studioflow-ai-prune-expired')
order by jobname;
select count(*) filter (where enabled) as enabled_studios,
       count(*) filter (where write_enabled) as write_enabled_studios
from public.ai_integration_settings;
select count(*) filter (where enabled) as digest_opt_ins
from public.ai_integration_daily_digest_preferences;
```

Очікується остання версія `20261129162400`, digest `false`, prune `true` і всі три лічильники 0 для нового оточення. Якщо DDL зупинився, перевірити історію і конкретну помилку перед продовженням. У разі lock timeout або неочікуваної помилки сумісності відкласти промоцію.

Звірити налаштування з таблицею, запустити staged production build і перевірити його стан. Канонічний Host gate має повертати 404 для AI endpoint на прямому deployment URL. Для повного OAuth smoke спочатку потрібен канонічний домен. Під час першої промоції MCP origin порожній, tenant access та дії вимкнені, digest job неактивний.

```sh
vercel deploy --prod --skip-domain --cwd "$studioflow_release_checkout" \
  --scope studio-flow2 --meta "studioflowReleaseSHA=$studioflow_release_sha"
vercel inspect "$studioflow_candidate_url" --wait --scope studio-flow2
curl -sS -o /dev/null -w '%{http_code}\n' "$studioflow_candidate_url/api/mcp"
vercel promote "$studioflow_candidate_url" --scope studio-flow2
```

У `studioflow_candidate_url` записати URL, повернутий командою deploy. На Ready deployment спочатку перевірити /login та стан build. Після промоції звірити live alias та production SHA. [Vercel staged deployment](https://vercel.com/docs/cli/deploy), [промоція](https://vercel.com/docs/cli/promote).

## 4. Smoke першого релізу

```sh
STUDIOFLOW_SMOKE_ORIGIN=https://studio-flow.space node --input-type=module <<'JS'
import assert from 'node:assert/strict';
const origin = process.env.STUDIOFLOW_SMOKE_ORIGIN;
const expected = new Map([
  ['/login', 200],
  ['/.well-known/oauth-authorization-server', 404],
  ['/.well-known/oauth-protected-resource/api/mcp', 404],
  ['/api/mcp', 404],
  ['/oauth/authorize', 404],
]);
for (const [path, status] of expected) {
  const response = await fetch(origin + path, { redirect: 'error' });
  assert.equal(response.status, status, path);
}
console.log('Login and disabled AI endpoints passed.');
JS
```

Перевірити чинний StudioFlow login і refresh, Work Log, збереження обіду, планування слота календаря та workday guide. Перевірити неактивний AI digest у `cron.job` і відсутність активних студій. Якщо очікувані статуси або звичайна авторизація не збігаються, виконати rollback.

## Перехід зі списку пілоту на доступ адміністраторів

Міграція `20261201014000_mcp_administrator_availability` переносить чинний
UUID конфіденційного OAuth-клієнта в `private.ai_integration_native_clients`
і прибирає персональний список. Для чинного середовища застосувати міграцію
перед розгортанням застосунку. Значення клієнта, секрет і ключ шифрування
лишаються чинними. Попередня версія застосунку під час переходу використовує
сумісний RPC, який перевіряє нове правило доступу.

У новому середовищі після застосування міграцій зареєструвати UUID
налаштованого конфіденційного клієнта в SQL Editor.

```sql
insert into private.ai_integration_native_clients(native_client_id)
values ('<NATIVE_CLIENT_UUID>'::uuid)
on conflict do nothing;
```

Після розгортання адміністратор із чинним грантом перевіряє звичайний виклик
MCP. Інший активний адміністратор тієї ж увімкненої студії проходить власну
OAuth-згоду й перевіряє доступ. Працівник і адміністратор вимкненої студії
мають отримати відмову. Для контролю двох увімкнених студій звірити дані
кожної окремо. Пониження ролі припиняє поточний MCP-доступ. Для відкликання
конкретного OAuth-гранту використати **Відкликати** у налаштуваннях інтеграцій.

## Read-only пілот Codex

Історична процедура першого ввімкнення в production.

Починати після незалежного рев’ю, проходження локальних перевірок і окремого дозволу на hosted зміни. Зафіксувати release SHA, поточний deployment для rollback, перевірений backup, UUID однієї студії та UUID її погоджених учасників. Версія managed Auth може відрізнятися від локальної. Повторити перевірку реальних токенів для Auth, Data API, Storage та RPC у hosted середовищі до відкриття пілоту учасникам.

1. Звірити hosted міграції, відсутність існуючого Custom Access Token Hook і чужого PostgREST `db_pre_request`, включно з конфігурацією рівня БД. Якщо один із механізмів уже зайнято, зупинитися й погодити сумісну конфігурацію. В Auth OAuth Server перевірити відсутність інших клієнтів. Цей сервер резервується для внутрішнього клієнта StudioFlow.
2. Виконати dry run. Очікувана єдина нова міграція — `20261129201500_ai_integration_delegated_auth`. Після окремого дозволу застосувати її і підтвердити її наявність у hosted історії. Перевірити звичайний вхід і основні сторінки з вимкненим MCP. Міграція додає ізольовану роль та викликає попередню перевірку PostgREST також на звичайних запитах. Для звичайних сесій функція повертається без зміни ролі або claims.

```sh
test "$(cat supabase/.temp/project-ref)" = znzarmgdhddwuxzgvchq
pnpm exec supabase migration list --linked
pnpm exec supabase db push --linked --dry-run
pnpm exec supabase db push --linked
pnpm exec supabase migration list --linked
```

3. У Supabase Auth Hooks увімкнути `private.ai_integration_oauth_token_hook` як Custom Access Token Hook. Повторити звичайний вхід. Увімкнути Supabase OAuth 2.1 Server із Site URL `https://studio-flow.space`, Authorization Path `/oauth/supabase-consent` і вимкненою нативною динамічною реєстрацією. Створити один конфіденційний OAuth-клієнт із точним redirect URI `https://studio-flow.space/oauth/supabase-return`, методами `authorization_code`, `refresh_token` і `client_secret_basic`. Зареєстровані шляхи використовує сервер під час існуючої згоди StudioFlow. Користувач погоджує кожен зовнішній клієнт окремо на `/oauth/authorize`. [Налаштування OAuth Server](https://supabase.com/docs/guides/auth/oauth-server/getting-started), [Custom Access Token Hook](https://supabase.com/docs/guides/auth/auth-hooks/custom-access-token-hook).

4. Для першого пілоту в SQL Editor було задано UUID конфіденційного клієнта, студії та учасника перевірки.

```sql
insert into private.ai_integration_pilot (studio_id, native_client_id, user_ids)
values ('<PILOT_STUDIO_UUID>'::uuid, '<NATIVE_CLIENT_UUID>'::uuid, array['<PILOT_USER_UUID>'::uuid]);
```

5. У Vercel Production зберегти `STUDIOFLOW_AI_SUPABASE_OAUTH_CLIENT_ID` і конфіденційні `STUDIOFLOW_AI_SUPABASE_OAUTH_CLIENT_SECRET` та `STUDIOFLOW_AI_DELEGATION_KEY`. `STUDIOFLOW_AI_DELEGATION_KEY` — 32 випадкові байти в Base64URL без доповнення. Вона шифрує внутрішні токени й використовується для короткочасного HMAC запитів. Відсутність або втрата ключа вимагає повторної згоди. `STUDIOFLOW_AI_ORIGIN=https://studio-flow.space` додати лише перед погодженою промоцією. `STUDIOFLOW_AI_ACTIONS_ENABLED` лишити порожньою або `false`. Signing keys та наявні Supabase змінні лишаються під поточним керуванням.

```sh
vercel env add STUDIOFLOW_AI_SUPABASE_OAUTH_CLIENT_ID production --scope studio-flow2
vercel env add STUDIOFLOW_AI_SUPABASE_OAUTH_CLIENT_SECRET production --sensitive --scope studio-flow2
vercel env add STUDIOFLOW_AI_DELEGATION_KEY production --sensitive --scope studio-flow2
vercel env add STUDIOFLOW_AI_ORIGIN production --scope studio-flow2
```

6. З чистого checkout погодженого SHA виконати staged deployment. Після `READY` перевірити `/login`, попередні основні сторінки та `404` для AI routes на прямому deployment URL. Після погодження промоції та smoke опублікувати SHA у GitHub main. Якщо Git integration створить наступний deployment, перевірити SHA й канонічний alias повторно.

```sh
vercel deploy --prod --skip-domain --cwd "$studioflow_release_checkout" \
  --scope studio-flow2 --meta "studioflowReleaseSHA=$studioflow_release_sha"
vercel inspect "$studioflow_candidate_url" --wait --scope studio-flow2
vercel promote "$studioflow_candidate_url" --scope studio-flow2
git push origin "$studioflow_release_sha":refs/heads/main
vercel inspect https://studio-flow.space --scope studio-flow2
```

7. Перевірити discovery та challenge на канонічному домені зі студією, ще вимкненою в Settings.

```sh
STUDIOFLOW_SMOKE_ORIGIN=https://studio-flow.space node --input-type=module <<'JS'
import assert from 'node:assert/strict';
const origin = process.env.STUDIOFLOW_SMOKE_ORIGIN;
async function metadata(path) {
  const response = await fetch(origin + '/.well-known/' + path, { redirect: 'error' });
  assert.equal(response.status, 200, path);
  const data = await response.json();
  assert.deepEqual(data.scopes_supported, ['studioflow:read']);
  return data;
}
const authorization = await metadata('oauth-authorization-server');
assert.equal(authorization.issuer, origin);
assert.equal(authorization.authorization_response_iss_parameter_supported, true);
assert(authorization.code_challenge_methods_supported.includes('S256'));
const resource = await metadata('oauth-protected-resource/api/mcp');
assert.equal(resource.resource, origin + '/api/mcp');
assert.deepEqual(resource.authorization_servers, [origin]);
const challenge = await fetch(resource.resource, { redirect: 'error' });
assert.equal(challenge.status, 401);
assert.match(challenge.headers.get('www-authenticate') ?? '', /scope="studioflow:read"/);
console.log('OAuth discovery and the read-only MCP challenge passed.');
JS
```

8. Увімкнути читання тільки для пілотної студії за [процедурою доступу](#доступ-студії). Погоджений користувач проходить OAuth у Codex і перевіряє `list_projects`, `list_my_tasks`, посилання на записи та збіг із StudioFlow. Звірити доступ другого адміністратора й відмову працівнику. Після refresh і відкликання перевірити, що старий доступ закритий. Дайджести, mutation tools і автоматизації `list_project_changes` залишити вимкненими.

Використати [стандартне підключення Codex](setup.md#codex-desktop-app) через
**Settings → MCP servers**. Після згоди перевірити виклик інструмента в новій
розмові та після перезапуску застосунку. Повторити перевірку після закінчення
строку дії access token і після відкликання у StudioFlow.

Зовнішній клієнт отримує opaque credentials. GoTrue підписує внутрішній JWT зі спеціальним `sub`, який не має Auth account, і окремим signed actor ID. Внутрішні токени зберігаються зашифрованими. Data API приймає тільки GET/HEAD у read-only транзакції на дозволених маршрутах із короткочасним HMAC і живим зв’язком між сесією, грантом, активним адміністратором і довіреним OAuth-клієнтом. Браузерний Auth зберігає звичайний `sub` і `auth.getUser()`. Після оновлення managed Auth або PostgREST перевірити ці межі на фактично виданих токенах. [GoTrue v2.193.0](https://github.com/supabase/auth/blob/v2.193.0/internal/api/auth.go), [PostgREST transaction access mode](https://docs.postgrest.org/en/stable/references/transactions.html).

### Доступ студії

Стан інтеграцій і запису для студії налаштовує оператор через чинні RPC.
Звірити, що активний адміністратор належить до потрібної студії.
У SQL Editor використати його UUID як контекст виклику.

```sql
begin;
select set_config('request.jwt.claim.sub', '<UUID адміністратора студії>', true);
select public.ai_integration_set_settings(true, false);
commit;
```

Цей виклик відкриває читання. Для повного вимкнення викликати
`ai_integration_set_settings(false, false)` у тому ж контексті.
Для ввімкнення чи вимкнення лише запису викликати
`ai_integration_set_write_enabled(true)` або `ai_integration_set_write_enabled(false)`.
У **Settings → AI integrations** кожен активний адміністратор підключає своїх клієнтів і відкликає окремі дозволи.

## 5. Вимкнення і rollback

1. Вимкнути доступ для кожної активованої студії за [процедурою доступу](#доступ-студії). Це негайно відкликає гранти й токени та скасовує pending action intents. Для однієї особи використати **Revoke** на рядку її підключення. Запити, які вже пройшли перевірку доступу, можуть завершитись. Наступна перевірка має відхилити відкликаний bearer.
2. Зняти `STUDIOFLOW_AI_ORIGIN`, залишити `STUDIOFLOW_AI_ACTIONS_ENABLED=false` і розгорнути конфігурацію або повернути попередній відомий добрий deployment. AI endpoint на канонічному домені мають повернути 404. Поки tenant доступ вимкнений, попередні OAuth креденшіали лишаються відкликаними. Видалити або поставити на паузу клієнтські schedules. Якщо delivery job був активований після пілоту, виконати погоджене вимкнення в SQL Editor.
3. Для повного вимкнення інтеграції вимкнути Supabase OAuth Server або видалити виділений конфіденційний клієнт перед відключенням Auth Hook. Відкликання в StudioFlow закриває окремий грант і видаляє зашифровані токени. Supabase може зберігати внутрішній запис сесії до закінчення або відкликання в Auth. Сесія, створена до збою видачі коду StudioFlow, також не має активного гранту. Глобальне відкликання на рівні внутрішнього OAuth-клієнта застосовувати лише для повного вимкнення.

```sql
select cron.alter_job(jobid, active := false)
from cron.job where jobname = 'studioflow-ai-daily-digest';
```

```sh
vercel rollback "$studioflow_previous_deployment_url" --scope studio-flow2
vercel inspect https://studio-flow.space --scope studio-flow2
```

Перевірити логін, Work Log і календар на live alias. Якщо звичайний Data API регресував через новий `db_pre_request`, після вимкнення native OAuth відключити саме встановлений StudioFlow hook і забрати SET membership ролі через окрему погоджену forward migration. Вже застосовані міграції та історію залишити в БД. [Vercel rollback](https://vercel.com/docs/cli/rollback).

## 6. Перехід на делеговані дії

Історична процедура першого релізу делегованих дій.

1. Почати з вимкненим `STUDIOFLOW_AI_ACTIONS_ENABLED`. Перед міграцією
   вимкнути запис для пілотної студії та дочекатися завершення
   поточних викликів. Зафіксувати реліз, резервну копію і стан черги.
2. Застосувати погоджені міграції в порядку версій перед розгортанням
   застосунку. Міграція `20261201010000` закриває старі незавершені наміри без
   проведених записів. Історія та квитанції завершених дій зберігаються.
   Перевірити звичайний вхід і читання зі старими OAuth-підключеннями.
3. Після окремого дозволу ввімкнути прапорець і дії тільки для погодженої
   пілотної студії. Видати новий грант через OAuth. Спочатку перевірити
   звичайні зміни, далі дії з прев’ю в чаті. Фінансові записи вимагають
   також окремої згоди на фінансовий запис і фінансове читання.
4. У безпечному тестовому середовищі перевірити скасування, повтор із тим
   самим ключем, підміну параметрів, прострочення, відкликання між
   підготовкою й виконанням, а також доступ зі старим або недостатнім грантом.
   Перевірити, що ні зовнішній MCP-токен, ні внутрішній нативний токен без
   серверного доказу не дають прямого доступу до Data API, RPC чи Storage.
   Звірити квитанції й аудит за `grant_id` та `intent_id`.
5. Окремо перевірити доступні цільові клієнти через погоджений HTTPS. У
   звіті розрізнити OAuth, виклик інструмента, кнопки MCP App, продовження
   діалогу та відкриття PDF. Результат симулятора не є перевіркою графічного
   клієнта.

Для відкату спочатку вимкнути дії в студії та `STUDIOFLOW_AI_ACTIONS_ENABLED`.
Залишити міграції й аудит у БД. Повернення попереднього застосунку виконувати
з вимкненими діями. Старі наміри не відновлюються. Для відкликання доступу
конкретного клієнта відкликати його OAuth-грант у AI Integrations. Відновлення
старого браузерного режиму потребувало б окремої погодженої міграції вперед.

Digest має окремий погоджений крок. Перевірити, хто вже зберіг персональний opt-in, і дозволити доставку тільки після готовності цієї групи. Запуск без персонального opt-in і чинного read grant не створює повідомлення.

```sql
select cron.alter_job(jobid, active := true)
from cron.job where jobname = 'studioflow-ai-daily-digest';
```

Перевірити доставку після 09:00 за Europe/Kyiv, відсутність дубля та скасування для одного учасника. Автоматизація project changes лишається на паузі до виправлення проблеми курсора.

## Coverage 3.0. Поетапне ввімкнення

Історична процедура першого релізу Coverage 3.0.

1. Погодити SHA, список міграцій, резервну копію й обмежений hosted smoke. До цього кроку залишити `STUDIOFLOW_AI_COVERAGE_V3_ENABLED` і `STUDIOFLOW_AI_ACTIONS_ENABLED` вимкненими, а digest і автоматизацію project changes призупиненими.
2. За погодженим релізом застосувати залежні міграції в хронологічному порядку перед застосунком. Залишити 3.0 вимкненим. Перевірити OAuth discovery, наявний каталог 2.0, звичайний вхід, Work Log і календар на поточному пілоті.
3. Увімкнути `STUDIOFLOW_AI_COVERAGE_V3_ENABLED=true` для перевірки читання на погодженому пілоті. Старий грант має читати звичайні робочі дані без доступу до CRM, Finance чи конфіденційних записів. Для кожної чутливої області видати новий грант із відповідною явно погодженою областю OAuth. Перевірити працівника, адміністратора, відкликаний грант і відсутність даних іншої студії.
4. Окремо погодити дії, увімкнути `STUDIOFLOW_AI_ACTIONS_ENABLED=true` та дозволити запис для пілотної студії. Кожне підключення підтверджує `studioflow:write`, а фінансовий запис також потребує `studioflow:finance:read` та `studioflow:finance:write`. Перед розширенням пілоту виконати погоджені сценарії з [матриці покриття](../../docs/integrations/studioflow-mcp-read-coverage.md), звірити результати зі StudioFlow й перевірити повтор і відкликання.

Для відкату лише 3.0 спочатку вимкнути дії в студії, щоб припинити делегований запис, потім вимкнути `STUDIOFLOW_AI_COVERAGE_V3_ENABLED`. Перевірити каталог 2.0 і звичайний StudioFlow. Для відкликання виданих дозволів відкликати відповідні підключення в AI Integrations. Застосовані міграції залишити в історії. Якщо регресує загальний доступ, використати кроки повного відкату вище. Digest і автоматизації мають окремі рішення про активацію.

## Локальна валідація фінальних змін

Для тесту делегованого Auth використати локальний Supabase з міграцією `20261129201500`, увімкнути `auth.oauth_server` з `authorization_url_path = "/oauth/supabase-consent"` і `auth.hook.custom_access_token` з URI `pg-functions://postgres/private/ai_integration_oauth_token_hook`. `auth.site_url` має збігатися з loopback-адресою застосунку. Створити тимчасовий конфіденційний клієнт із callback `/oauth/supabase-return` і передати застосунку локальні значення змінних з кроку 5. Тест реєструє тимчасовий нативний клієнт і прибирає його, свої студії, акаунти, OAuth-підключення та Storage фікстуру після прогону.

```sh
STUDIOFLOW_AI_TEST_ORIGIN=http://127.0.0.1:3837 \
STUDIOFLOW_AI_TEST_NATIVE_CLIENT_ID="$STUDIOFLOW_AI_SUPABASE_OAUTH_CLIENT_ID" \
STUDIOFLOW_AI_TEST_DELEGATION_KEY="$STUDIOFLOW_AI_DELEGATION_KEY" \
STUDIOFLOW_AI_TEST_ACTIONS=1 \
STUDIOFLOW_AI_TEST_COVERAGE_V3=1 \
STUDIOFLOW_AI_TEST_CODEX=1 \
STUDIOFLOW_AI_TEST_CLAUDE=1 \
pnpm exec playwright test -c tests/ai-integration.config.ts
```

Запустити локальний застосунок із `STUDIOFLOW_AI_ACTIONS_ENABLED=true` та
`STUDIOFLOW_AI_COVERAGE_V3_ENABLED=true` для цих сценаріїв. Для MCP Onboarding
застосувати міграцію `20261130100000`. Перевірка Codex використовує свіжий
профіль і App Server. Перевірка Claude Code використовує встановлений CLI та команду `script`. ChatGPT OAuth тестує callback і видачу гранту локально. Для перевірки графічного Codex Desktop, Claude Connectors та ChatGPT Plugins потрібні відповідні клієнти й дозволене HTTPS-середовище.

Локальний кандидат делегованого запису пройшов два сценарії з реальними
OAuth-токенами локального Supabase, 115 перевірок pgTAP, 62 перевірки Vitest,
TypeScript і шість сценаріїв MCP App у симуляторі Chromium. Codex App Server
створив задачу після нової OAuth-згоди. Claude Code пройшов підключення та
відкликання, а для ChatGPT перевірено фіксований OAuth callback. Перевірки
графічних hosted клієнтів, відображення PDF і Voice входять до окремого
погодженого smoke. [Докази покриття](../../docs/integrations/studioflow-mcp-read-coverage.md#delegated-release-evidence)

Перевірки першого релізу наведені нижче як історія базового кандидата.

- На локальному production build пройшли всі шість сценаріїв Playwright. OAuth використовував реально видані токени Supabase Auth v2.193.0 для адміністратора і працівника. Підтверджено прямі відмови на Auth, Data API, finance view, SECURITY DEFINER RPC, приватний Storage object і Work Log API з підставленою сесією. Звичайний Realtime клієнт отримав тестове сповіщення, делегований не отримав. Перевірено всі read tools, звичайний вхід і Work Log, відкликання, native refresh, зміну ролі й штатне видалення учасника через `remove_studio_member`. Відновлення учасника не відновило старий грант. Codex CLI 0.172.0 завершив OAuth і виконав `list_projects` через власний App Server. У тому самому білді з порожнім `STUDIOFLOW_AI_ORIGIN` логін повернув `200`, а MCP і OAuth routes — `404`.
- `pnpm build` пройшов компіляцію, TypeScript і статичну генерацію. Спочатку стандартна збірка зупинилася на compile в обмеженому оточенні. Повтор із доступом до loopback пройшов.
- Вузький Vitest перевірив 20 випадків Proxy, OAuth і MCP transport. Окремо перевірено 66 випадків календаря після виправлення типу тестової фікстури.
- `pnpm exec supabase migration up --local` застосував лише `20261129162400`. `pnpm exec supabase test db supabase/tests/ai_integration_daily_digest.test.sql --local` пройшов 34 перевірки. Поточний локальний digest job paused, prune job active.
- HTTP smoke з production збірки підтвердив два discovery 200, MCP 401 із challenge, 404 на сторонньому хості й при вимкненому origin та звичайний логін 200. Тестовий сервер зупинено.
- ES256 probe перевірив підпис, заголовок, claims і прив’язку до студії у викликах реального app-коду з тимчасовим ключем у пам’яті й підставленими відповідями Auth та Data API. Прийняття підпису hosted Supabase лишається окремим smoke.
- Codex CLI 0.172.0 і Claude Code 2.1.283 локально пройшли discovery, callback і передачу `resource` та PKCE verifier до token endpoint. Probe навмисно не видавав токен. Точні команди та hosted acceptance наведені в [інструкціях підключення](setup.md).

## Потрібна участь власника

- Погодити release SHA локального main і контрольоване вікно для однієї нової міграції, конфігурації Auth та Vercel deployment.
- Вказати одну студію й погоджених учасників, включно з акаунтом для першого hosted smoke.
