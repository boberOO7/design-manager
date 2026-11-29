# Контрольований production-реліз StudioFlow AI

## Стан на 29 листопада 2026

**Перший production-реліз розгортає код із вимкненим MCP.** Перед змінами потрібно підтвердити Vercel environment, відновлення backup і пакет міграцій. Read-only пілот має окремий допуск після перевірки делегованого Auth. Прапорець дій, cron доставки digest і клієнтські автоматизації залишаються вимкненими.

| Межа | Зібрані докази |
| --- | --- |
| Vercel | `https://studio-flow.space/login` → 200, Vercel, HTTPS з HSTS. MCP і два discovery endpoint → 404. Останній успішний GitHub Production record має SHA `a763712beccd` та deployment `design-manager-a1ii65faw-studio-flow2.vercel.app`. Прямий URL цього деплою теж відповідає 200 на /login. Vercel Management API без доступу до проєкту повернув 403. Значення змінних, налаштування проєкту й активний alias слід звірити в dashboard. |
| Supabase | `znzarmgdhddwuxzgvchq` має назву `studioflow-development` і є production ref за чинною конфігурацією StudioFlow. Статус ACTIVE_HEALTHY, PostgreSQL 17.6, `pg_cron` 1.6.4 і `pgcrypto` 1.3. Перевірені `cron.schedule`, `cron.alter_job`, `get_personal_task_ids()`, базові таблиці і RLS на `project_activity`. AI-таблиці та AI cron jobs ще відсутні. Auth Site URL — `https://studio-flow.space`, TTL JWT — 3600 с. Management API підтвердив ES256 `in_use` (kid `e7f1dec0…`) і HS256 `previously_used`. Supabase-generated private signing key не експортується. Поточний issuer і всі ключі зберігаються під керуванням Supabase. |
| Відновлення | Management API повернув порожній список backups і вимкнений PITR. Власний зашифрований архів `20261129T135932Z` відновлено в ізольованому PostgreSQL 17.6. Усі 194 перевірені лічильники збіглися зі snapshot. В архіві є SQL-схема й дані, окремо збережено ролі та grants без паролів. |
| Міграції | Усі 391 hosted version/name збігаються з локальними, остання `20261125140402`. `supabase db push --linked --dry-run` підтвердив 16 pending migrations без seed або custom roles. Усі 16 застосовано під роллю `postgres` до ізольованої копії production. Кінцева версія `20261129162400`, 407 записів. Історію застосованих міграцій збережено. Перевірки на відновлених даних пройшли. На live БД залишається ризик блокувань від конкурентних запитів. |
| Staging | Supabase Branches порожній, інші доступні проєкти неактивні. У GitHub немає середовища Staging. Історичний Preview record сам по собі не підтверджує окрему БД або Auth. Vercel Git у репозиторії автоматично деплоїть лише main. Якщо власник підтвердить наявну ізольовану пару Vercel і Supabase, використати її першою зі своїм HTTPS origin і ключем. За поточними даними використати staged Vercel deployment і малий пілот у production. |
| Незалежне рев’ю | Локально перевірені одноразовий OAuth-код з PKCE, exact callback, issuer/resource, ротація та відкликання. Opaque credentials прив’язані до користувача і студії. Внутрішній JWT живе 90 с, повторно перевіряється через Auth, а читання виконується в RLS-контексті користувача. RPC для OAuth metadata доступні service role, а RPC налаштувань і згоди перевіряють поточного користувача. Після підтвердження дії SQL перевіряє грант, роль, payload та одноразовий запис у транзакції. Старий Vercel deployment URL блокує перевірка канонічного Host. |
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

Пріоритетний шлях для майбутнього пілоту — Supabase-issued токени окремої делегованої сесії зі звичайним ES256 ключем. Перевірити модель конфіденційного StudioFlow OAuth-клієнта у Supabase Auth, за якої StudioFlow зберігає opaque MCP credentials для зовнішніх клієнтів. Внутрішній OAuth `client_id` є ознакою клієнта, а Supabase OAuth scopes керують OIDC identity. Перед пілотом потрібен аудит кожної межі запису включно з прямим Data API, Storage і RPC, щоб RLS та grants дозволяли лише погоджені reads для цієї сесії. Перевірити відмову прямого write, tenant binding, ротацію й відкликання делегованої сесії та звичайний браузерний логін. Варіант використовує наявного issuer і потребує окремої реалізації та рев’ю перед пілотом. [Supabase OAuth 2.1](https://supabase.com/docs/guides/auth/oauth-server), [OAuth token security і RLS](https://supabase.com/docs/guides/auth/oauth-server/token-security).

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

### Окремий read-only пілот

Починати після незалежного рев’ю і hosted smoke безпечного делегованого Auth. Після окремого дозволу встановити `STUDIOFLOW_AI_ORIGIN=https://studio-flow.space`. Дії та digest залишити вимкненими.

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

1. Після налаштування origin перевірити `401` з `WWW-Authenticate` для запиту без токена. На прямому deployment URL очікується `404` або відмова захисту Vercel. У звичайному StudioFlow перевірити логін, refresh та читання чинного Work Log і календаря.
2. Підтвердити production env і стан `write_enabled=false`. Домовитися про конкретних учасників пілоту. Перемикач StudioFlow відкриває згоду всім активним членам студії. Обмежити доступ до конфігурації конектора у workspace і використовувати StudioFlow-акаунт із найменшими достатніми правами. Якщо потрібна жорстка StudioFlow ізоляція підмножини, використовувати наявну ізольовану студію або відкласти відкриття.
3. Увімкнути **Settings → AI integrations → Tenant access** тільки для пілотної студії. Для кожного наміченого клієнта пройти [підключення](setup.md), перевірити `list_projects` і `list_my_tasks`, deep link, видимість учасника й адміністратора та відсутність mutation tools. Перевірити недоступний проєкт і чужу студію, використовуючи лише погоджені тестові записи. Перевірити, що читання використовує підтвердженого користувача Auth і дотримується RLS у Data API. Перевірити refresh після 10-хвилинного access TTL, відкликання з Settings і відмову в читанні та refresh після відкликання. Вести запис результатів окремо для Codex, Claude та ChatGPT. MCP Apps перевіряти на хості, де потрібен рендеринг.
4. Перевірити, що digest job `active=false`, Vercel cron не отримав AI задач і в клієнтах відсутні автоматизації. Якщо Auth почав відхиляти дійсні сеанси, контроль доступу не збігається, або smoke конектора не проходить, вимкнути tenant і повернутися до gate. Продовжувати пілот лише для клієнтів із пройденими перевірками.

## 5. Вимкнення і rollback

1. Вимкнути **Tenant access** у StudioFlow для кожної активованої студії. Це негайно відкликає гранти й токени та скасовує pending action intents. Для однієї особи використати **Revoke** на рядку її підключення. Запити, які вже пройшли перевірку доступу, можуть завершитись. Наступна перевірка має відхилити відкликаний bearer.
2. Зняти `STUDIOFLOW_AI_ORIGIN`, залишити `STUDIOFLOW_AI_ACTIONS_ENABLED=false` і розгорнути конфігурацію або повернути попередній відомий добрий deployment. AI endpoint на канонічному домені мають повернути 404. Поки tenant доступ вимкнений, попередні OAuth креденшіали лишаються відкликаними. Видалити або поставити на паузу клієнтські schedules. Якщо delivery job був активований після пілоту, виконати погоджене вимкнення в SQL Editor.

```sql
select cron.alter_job(jobid, active := false)
from cron.job where jobname = 'studioflow-ai-daily-digest';
```

```sh
vercel rollback "$studioflow_previous_deployment_url" --scope studio-flow2
vercel inspect https://studio-flow.space --scope studio-flow2
```

Перевірити логін, Work Log і календар на live alias. Вже застосовані міграції та історію залишити в БД. Якщо DDL потребує відкату, підготувати нову цільову міграцію. [Vercel rollback](https://vercel.com/docs/cli/rollback).

## 6. Окреме ввімкнення дій і digest

Після успішного read-only пілоту погодити активацію дій. Змінити `STUDIOFLOW_AI_ACTIONS_ENABLED=true`, розгорнути та окремо ввімкнути studio write opt-in. Видавати новий `studioflow:write` грант лише через явну згоду. На погоджених записах перевірити, що кожна дія чекає підтвердження у StudioFlow, неправильне схвалення відхиляється, повторний idempotency key не змінює дані вдруге, а відкликання блокує незавершені дії. У ChatGPT адміністратор оновлює каталог інструментів, якщо workspace зберіг snapshot.

Digest має окремий погоджений крок. Перевірити, хто вже зберіг персональний opt-in, і дозволити доставку тільки після готовності цієї групи. Запуск без персонального opt-in і чинного read grant не створює повідомлення.

```sql
select cron.alter_job(jobid, active := true)
from cron.job where jobname = 'studioflow-ai-daily-digest';
```

Перевірити доставку після 09:00 за Europe/Kyiv, відсутність дубля та скасування для одного учасника. Автоматизація project changes лишається на паузі до виправлення проблеми курсора.

## Локальна валідація фінальних змін

- `pnpm build` пройшов компіляцію, TypeScript і статичну генерацію. Спочатку стандартна збірка зупинилася на compile в обмеженому оточенні. Повтор із доступом до loopback пройшов.
- Вузький Vitest перевірив 20 випадків Proxy, OAuth і MCP transport. Окремо перевірено 66 випадків календаря після виправлення типу тестової фікстури.
- `pnpm exec supabase migration up --local` застосував лише `20261129162400`. `pnpm exec supabase test db supabase/tests/ai_integration_daily_digest.test.sql --local` пройшов 34 перевірки. Поточний локальний digest job paused, prune job active.
- HTTP smoke з production збірки підтвердив два discovery 200, MCP 401 із challenge, 404 на сторонньому хості й при вимкненому origin та звичайний логін 200. Тестовий сервер зупинено.
- ES256 probe перевірив підпис, заголовок, claims і прив’язку до студії у викликах реального app-коду з тимчасовим ключем у пам’яті й підставленими відповідями Auth та Data API. Прийняття підпису hosted Supabase лишається окремим smoke.
- Codex CLI 0.172.0 і Claude Code 2.1.283 локально пройшли discovery, callback і передачу `resource` та PKCE verifier до token endpoint. Probe навмисно не видавав токен. Точні команди та hosted acceptance наведені в [інструкціях підключення](setup.md).

## Потрібна участь власника

- Погодити release SHA локального main, усі 16 міграцій та одне вікно для DDL і Vercel deployment з вимкненим MCP. Для попередньої перевірки достатньо доступу до read-only Vercel view або підтвердження project, SHA, alias, build command і наявності потрібних environment names.
- Після окремого допуску пілоту вказати студію та учасників OAuth. Погодити дії й digest після read-only перевірок.
