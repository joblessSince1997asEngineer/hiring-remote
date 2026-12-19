#!/usr/bin/env node
/**
 * End-to-end test of the mobile API (/api/mobile/v1) against a LOCAL copy of
 * the website, a throwaway local PostgreSQL database and the fake services in
 * fake-services.mjs. Nothing here may ever point at production: the script
 * refuses to run unless the website and the database are on this machine.
 *
 * It signs up its own users (unique per run), so it can be run again on the
 * same test database. The only direct database write is promoting the first
 * super admin, because no endpoint can create one.
 *
 * Environment:
 *   DATABASE_URL   the local test database the website copy uses (required)
 *   API_BASE       default http://127.0.0.1:3111
 *   FAKE_STORAGE   default http://127.0.0.1:4020
 *   FAKE_RESEND    default http://127.0.0.1:4030
 *
 * Usage (from the repository root): node tests/mobile-api/run-e2e.mjs
 * See tests/mobile-api/README.md for the full setup.
 */
import { randomInt } from 'node:crypto'
import pg from 'pg'

// ── Safety: local only ──────────────────────────────────────────────────────
const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]'])
const API = (process.env.API_BASE || 'http://127.0.0.1:3111').replace(/\/+$/, '')
const STORAGE = (process.env.FAKE_STORAGE || 'http://127.0.0.1:4020').replace(/\/+$/, '')
const RESEND = (process.env.FAKE_RESEND || 'http://127.0.0.1:4030').replace(/\/+$/, '')
const DB_URL = process.env.DATABASE_URL || ''

function refuse(message) {
  console.error(`Refusing to run: ${message}`)
  process.exit(2)
}
for (const [name, value] of [['API_BASE', API], ['FAKE_STORAGE', STORAGE], ['FAKE_RESEND', RESEND]]) {
  if (!LOCAL_HOSTS.has(new URL(value).hostname)) refuse(`${name} (${value}) is not on this machine.`)
}
if (!DB_URL) refuse('DATABASE_URL is not set (use the local test database).')
if (!LOCAL_HOSTS.has(new URL(DB_URL).hostname)) refuse('DATABASE_URL does not point at a local database.')

const V1 = `${API}/api/mobile/v1`

// ── Tiny test harness ───────────────────────────────────────────────────────
const results = []
const section = title => console.log(`\n${title}`)

async function step(name, fn) {
  try {
    await fn()
    results.push({ name, ok: true })
    console.log(`  ✓ ${name}`)
  } catch (err) {
    results.push({ name, ok: false, err })
    console.log(`  ✗ ${name}\n      ${String(err?.message || err).split('\n').join('\n      ')}`)
  }
}

function check(condition, message) {
  if (!condition) throw new Error(message)
}

function expect(res, status, code) {
  if (res.status !== status || (code && res.error?.code !== code)) {
    const got = res.error ? JSON.stringify(res.error) : res.text.slice(0, 300)
    throw new Error(`${res.method} ${res.path}: expected ${status}${code ? ` ${code}` : ''}, got ${res.status} ${got}`)
  }
  return res
}

const hasId = (list, id) =>
  Array.isArray(list) && list.some(x => x && (x.id === id || x.userId === id || x.jobId === id || x.job?.id === id))

// Every request comes from a different made-up IP, so the per-IP rate limits
// only trigger where a test wants them to.
const ipBase = `10.${randomInt(0, 256)}`
let ipCounter = 0
const nextIp = () => {
  ipCounter += 1
  return `${ipBase}.${(ipCounter >> 8) & 255}.${ipCounter & 255}`
}

async function call(method, path, { token, json, form, ip, headers = {}, redirect = 'follow' } = {}) {
  const url = path.startsWith('http') ? path : `${V1}${path}`
  const h = { 'x-forwarded-for': ip ?? nextIp(), ...headers }
  if (token) h.authorization = `Bearer ${token}`
  let body
  if (json !== undefined) {
    h['content-type'] = 'application/json'
    body = typeof json === 'string' ? json : JSON.stringify(json)
  } else if (form) {
    body = form
  }
  const res = await fetch(url, { method, headers: h, body, redirect })
  const text = await res.text()
  let parsed = null
  try {
    parsed = JSON.parse(text)
  } catch {
    // not JSON (calendar files, HTML pages)
  }
  return {
    method,
    path,
    status: res.status,
    headers: res.headers,
    text,
    data: parsed?.data,
    meta: parsed?.meta,
    error: parsed?.error,
  }
}

const fileForm = (bytes, type, name) => {
  const form = new FormData()
  form.append('file', new Blob([bytes], { type }), name)
  return form
}

async function emailsTo(address) {
  const all = await (await fetch(`${RESEND}/__debug/emails`)).json()
  const wanted = address.toLowerCase()
  return all.filter(e => [].concat(e.to).some(t => String(t).toLowerCase() === wanted))
}

async function storedFiles() {
  return (await (await fetch(`${STORAGE}/__debug/files`)).json()).map(f => f.key)
}

const storageKeyFromUrl = url => {
  const m = /\/storage\/v1\/object\/(?:sign|public)\/(.+)$/.exec(decodeURIComponent(new URL(url).pathname))
  return m ? m[1] : null
}

// ── Test data ───────────────────────────────────────────────────────────────
const RUN = Date.now().toString(36)
const PASSWORD = `Str0ng-pass-${RUN}`
const PDF = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n')
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64'
)
const VIDEO = Buffer.from('1A45DFA3'.repeat(64), 'hex') // a few bytes that start like a WebM file
const inDays = days => new Date(Date.now() + days * 86_400_000).toISOString()

const applicationAnswers = (name, email) => ({
  fullName: name,
  email,
  phone: '+92 300 1234567',
  city: 'Lahore',
  university: 'University of the Punjab',
  degree: 'BS Computer Science',
  semester: '2025',
  linkedin: 'https://www.linkedin.com/in/example',
  preferredDept: 'Frontend Development',
  remoteWork: 'Yes',
  experience: 'Two years of React Native work.',
  declarationConfirm: true,
})

const jobBody = (ownerId, extra = {}) => ({
  ownerId,
  title: `React Native Engineer ${RUN}`,
  company: 'Acme Test Co',
  category: 'Engineering',
  seniority: 'senior',
  type: 'Full-time',
  remoteType: 'remote',
  location: 'Worldwide',
  currency: 'USD',
  salaryPeriod: 'month',
  salaryMin: 3000,
  salaryMax: 5000,
  description: 'Build and ship our mobile app.',
  responsibilities: 'Own the app end to end.',
  requirements: 'React Native, TypeScript.',
  skills: ['React Native', 'TypeScript'],
  ...extra,
})

const hiringRequestBody = (extra = {}) => ({
  companyName: `Globex ${RUN}`,
  companyWebsite: 'https://globex.example',
  companySize: '11-50',
  contactName: 'Hank Scorpio',
  contactEmail: `hank.${RUN}@globex.example`,
  roleTitle: `Backend Developer ${RUN}`,
  seniority: 'mid',
  remoteType: 'remote',
  location: 'Remote (EU hours)',
  techStack: ['Node.js', 'PostgreSQL'],
  budgetMin: 2000,
  budgetMax: 3500,
  currency: 'USD',
  budgetPeriod: 'month',
  urgency: 'asap',
  workingHours: '9am to 5pm CET',
  requirements: 'Strong SQL.',
  declarationConfirm: true,
  ...extra,
})

const users = {}
const ids = {}

async function register(key, role = 'candidate', fullName) {
  const email = role === 'recruiter' ? `${key}.${RUN}@${key}-corp.example` : `${key}.${RUN}@example.com`
  const res = expect(await call('POST', '/auth/register', { json: { email, password: PASSWORD, role, fullName } }), 201)
  users[key] = {
    email,
    password: PASSWORD,
    id: res.data.user.id,
    token: res.data.tokens.accessToken,
    refresh: res.data.tokens.refreshToken,
  }
  return users[key]
}

const login = (email, password, ip) => call('POST', '/auth/login', { json: { email, password }, ip })

// ── Scenario ────────────────────────────────────────────────────────────────
const db = new pg.Client({ connectionString: DB_URL })

async function main() {
  console.log(`Mobile API end-to-end test — ${V1} (run ${RUN})`)
  await db.connect()

  section('Public endpoints and the error format')
  await step('GET /health and ?deep=1 (database reachable); standard headers', async () => {
    const res = expect(await call('GET', '/health'), 200)
    check(res.data.status === 'ok', 'status should be ok')
    check(res.headers.get('x-api-version') === '1', 'X-API-Version header missing')
    check(res.headers.get('cache-control') === 'no-store', 'Cache-Control should be no-store')
    const deep = expect(await call('GET', '/health?deep=1'), 200)
    check(deep.data.database === 'ok', 'database should be ok')
  })
  await step('GET /config has the option lists the app needs', async () => {
    const res = expect(await call('GET', '/config'), 200)
    check(res.data.interviews.timeZones.length === 7, 'expected the 7 website time zones')
    check(res.data.applications.form.fields.some(f => f.key === 'fullName'), 'application form missing')
    check(res.data.jobs.statuses.includes('closed'), 'job statuses missing')
  })
  await step('GET /content and GET /website-team', async () => {
    const res = expect(await call('GET', '/content?prefix=about.'), 200)
    check(typeof res.data.content['about.title'] === 'string', 'about.title missing')
    check(Object.keys(res.data.content).every(k => k.startsWith('about.')), 'prefix filter not applied')
    check(Array.isArray(expect(await call('GET', '/website-team'), 200).data), 'team should be a list')
  })
  await step('bad JSON → 400 BAD_REQUEST; no token → 401 UNAUTHENTICATED; bad token → 401 INVALID_TOKEN', async () => {
    expect(await call('POST', '/auth/login', { json: '{not json' }), 400, 'BAD_REQUEST')
    expect(await call('GET', '/me'), 401, 'UNAUTHENTICATED')
    expect(await call('GET', '/me', { token: 'abc.def.ghi' }), 401, 'INVALID_TOKEN')
  })

  section('Sign-up, login and tokens')
  await step('register the first super admin and promote it in the local test database', async () => {
    const sa = await register('superadmin')
    await db.query(`UPDATE "User" SET role = 'super_admin' WHERE id = $1`, [sa.id])
    await db.query(
      `INSERT INTO "Roles" (user_id, role) VALUES ($1, 'super_admin')
       ON CONFLICT (user_id) DO UPDATE SET role = 'super_admin'`,
      [sa.id]
    )
    const me = expect(await call('GET', '/me', { token: sa.token }), 200)
    check(me.data.user.role === 'super_admin', `role is ${me.data.user.role}`)
  })
  await step('register an admin, two companies and three candidates', async () => {
    await register('admin')
    await register('company1', 'recruiter')
    await register('company2', 'recruiter')
    await register('cand1', 'candidate', `Ayesha Khan ${RUN}`)
    await register('cand2', 'candidate', `Bilal Ahmed ${RUN}`)
    await register('cand3', 'candidate', `Sara Ali ${RUN}`)
  })
  await step('super admin makes an admin (POST /super-admin/set-role)', async () => {
    const { superadmin, admin } = users
    const res = expect(await call('POST', '/super-admin/set-role', { token: superadmin.token, json: { email: admin.email, role: 'admin' } }), 200)
    check(res.data.role === 'admin', 'role should be admin')
    const me = expect(await call('GET', '/me', { token: admin.token }), 200)
    check(me.data.user.role === 'admin' && me.data.user.canScheduleInterviews === true, 'admin token should now act as admin')
  })
  await step('sign-up validation: free email for a company, duplicate email, weak password', async () => {
    const free = await call('POST', '/auth/register', { json: { email: `x.${RUN}@gmail.com`, password: PASSWORD, role: 'recruiter' } })
    expect(free, 422, 'VALIDATION_ERROR')
    check(free.error.details.fields.email, 'expected an email field error')
    expect(await call('POST', '/auth/register', { json: { email: users.cand1.email.toUpperCase(), password: PASSWORD } }), 409, 'CONFLICT')
    const weak = await call('POST', '/auth/register', { json: { email: `weak.${RUN}@example.com`, password: 'short' } })
    expect(weak, 422, 'VALIDATION_ERROR')
    check(weak.error.details.fields.password, 'expected a password field error')
  })
  await step('login: wrong password → 401 INVALID_CREDENTIALS; email in any casing works', async () => {
    expect(await login(users.cand1.email, 'wrong-password'), 401, 'INVALID_CREDENTIALS')
    const res = expect(await login(users.cand1.email.toUpperCase(), PASSWORD), 200)
    check(res.data.user.id === users.cand1.id, 'logged into the wrong account')
    check(res.data.tokens.tokenType === 'Bearer' && res.data.tokens.expiresIn > 0, 'token fields missing')
  })
  await step('refresh gives new tokens; an access token is not accepted as a refresh token', async () => {
    const { cand1 } = users
    const res = expect(await call('POST', '/auth/refresh', { json: { refreshToken: cand1.refresh } }), 200)
    check(res.data.tokens.accessToken && res.data.tokens.refreshToken, 'tokens missing')
    cand1.token = res.data.tokens.accessToken
    cand1.refresh = res.data.tokens.refreshToken
    expect(await call('POST', '/auth/refresh', { json: { refreshToken: cand1.token } }), 401, 'INVALID_TOKEN')
    expect(await call('GET', '/me', { token: cand1.refresh }), 401, 'INVALID_TOKEN')
  })
  await step('tampered token → 401 INVALID_TOKEN', async () => {
    const t = users.cand1.token
    const tampered = `${t.slice(0, -4)}${t.slice(-4) === 'AAAA' ? 'BBBB' : 'AAAA'}`
    expect(await call('GET', '/me', { token: tampered }), 401, 'INVALID_TOKEN')
  })
  await step('roles are enforced (candidate → admin endpoint, company → candidate endpoint: 403)', async () => {
    expect(await call('GET', '/admin/dashboard', { token: users.cand1.token }), 403, 'FORBIDDEN')
    expect(await call('GET', '/candidate/profile', { token: users.company1.token }), 403, 'FORBIDDEN')
    expect(await call('GET', '/company/dashboard', { token: users.admin.token }), 403, 'FORBIDDEN')
  })
  await step('GET /me returns the right extras per role', async () => {
    const cand = expect(await call('GET', '/me', { token: users.cand1.token }), 200)
    check(cand.data.profile?.fullName === `Ayesha Khan ${RUN}`, 'candidate profile missing')
    const comp = expect(await call('GET', '/me', { token: users.company1.token }), 200)
    check(comp.data.user.role === 'recruiter' && comp.data.user.roleLabel === 'Company', 'company role label')
    check(comp.data.profile === null, 'company should have no candidate profile')
  })
  await step("the website's own login (/api/login) accepts an account made through the API", async () => {
    const res = await fetch(`${API}/api/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': nextIp() },
      body: JSON.stringify({ email: users.cand1.email, password: PASSWORD }),
    })
    check(res.status === 200, `website login returned ${res.status}: ${(await res.text()).slice(0, 200)}`)
    check((res.headers.get('set-cookie') || '').includes('userId='), 'website session cookie not set')
  })

  section('Passwords')
  await step('forgot-password gives the same answer for unknown and known emails', async () => {
    const unknown = expect(await call('POST', '/auth/forgot-password', { json: { email: `nobody.${RUN}@example.com` } }), 200)
    const known = expect(await call('POST', '/auth/forgot-password', { json: { email: users.cand2.email } }), 200)
    check(unknown.data.message === known.data.message, 'responses differ')
    check((await emailsTo(`nobody.${RUN}@example.com`)).length === 0, 'an email was sent to an unknown address')
  })
  await step('reset-password: wrong code → 422; emailed code → new session and old tokens stop working', async () => {
    const { cand2 } = users
    const mails = await emailsTo(cand2.email)
    const code = /(?:^|>)\s*(\d{6})\s*(?:<|$)/m.exec(mails.at(-1)?.html || '')?.[1]
    check(code, 'reset code email not found')
    const wrong = await call('POST', '/auth/reset-password', {
      json: { email: cand2.email, code: code === '000000' ? '111111' : '000000', newPassword: `${PASSWORD}-2` },
    })
    expect(wrong, 422, 'VALIDATION_ERROR')
    check(wrong.error.details.fields.code, 'expected a code field error')
    const ok = expect(
      await call('POST', '/auth/reset-password', { json: { email: cand2.email, code, newPassword: `${PASSWORD}-2` } }),
      200
    )
    expect(await call('GET', '/me', { token: cand2.token }), 401, 'INVALID_TOKEN')
    cand2.token = ok.data.tokens.accessToken
    cand2.password = `${PASSWORD}-2`
    expect(await login(cand2.email, cand2.password), 200)
    expect(await call('POST', '/auth/reset-password', { json: { email: cand2.email, code, newPassword: `${PASSWORD}-3` } }), 422)
  })
  await step('change-password: wrong current → 422; success signs out other devices', async () => {
    const { cand2 } = users
    const other = expect(await login(cand2.email, cand2.password), 200).data.tokens.accessToken
    const wrong = await call('POST', '/auth/change-password', {
      token: cand2.token,
      json: { currentPassword: 'not-my-password', newPassword: `${PASSWORD}-4` },
    })
    expect(wrong, 422, 'VALIDATION_ERROR')
    check(wrong.error.details.fields.currentPassword, 'expected a currentPassword field error')
    const res = expect(
      await call('POST', '/auth/change-password', {
        token: cand2.token,
        json: { currentPassword: cand2.password, newPassword: `${PASSWORD}-4` },
      }),
      200
    )
    expect(await call('GET', '/me', { token: other }), 401, 'INVALID_TOKEN')
    cand2.token = res.data.tokens.accessToken
    cand2.password = `${PASSWORD}-4`
    expect(await call('GET', '/me', { token: cand2.token }), 200)
  })
  await step('logout-all: wrong password → 422; success → earlier tokens 401, new token works', async () => {
    const { cand2 } = users
    expect(await call('POST', '/auth/logout-all', { token: cand2.token, json: { password: 'nope-nope' } }), 422)
    const res = expect(await call('POST', '/auth/logout-all', { token: cand2.token, json: { password: cand2.password } }), 200)
    expect(await call('GET', '/me', { token: cand2.token }), 401, 'INVALID_TOKEN')
    cand2.token = res.data.tokens.accessToken
    expect(await call('GET', '/me', { token: cand2.token }), 200)
    expect(await call('POST', '/auth/logout', { token: cand2.token }), 200)
  })

  section('Admin: jobs and screening questions')
  await step('GET /admin/companies lists both companies', async () => {
    const res = expect(await call('GET', `/admin/companies?q=${RUN}&pageSize=100`, { token: users.admin.token }), 200)
    check(hasId(res.data, users.company1.id) && hasId(res.data, users.company2.id), 'companies missing')
  })
  await step('POST /admin/jobs validation: missing fields → 422; owner must be a company → 422', async () => {
    const missing = await call('POST', '/admin/jobs', { token: users.admin.token, json: { title: 'x' } })
    expect(missing, 422, 'VALIDATION_ERROR')
    const notCompany = await call('POST', '/admin/jobs', { token: users.admin.token, json: jobBody(users.cand1.id) })
    expect(notCompany, 422, 'VALIDATION_ERROR')
    check(notCompany.error.details.fields.ownerId, 'expected an ownerId field error')
  })
  await step('POST /admin/jobs creates jobs (one per company, one past its deadline, one to close)', async () => {
    const t = users.admin.token
    ids.job1 = expect(await call('POST', '/admin/jobs', { token: t, json: jobBody(users.company1.id) }), 201).data.id
    ids.job2 = expect(
      await call('POST', '/admin/jobs', {
        token: t,
        json: jobBody(users.company2.id, { title: `Data Analyst ${RUN}`, type: 'Contract', salaryMin: 1000, salaryMax: 2000, skills: ['SQL'] }),
      }),
      201
    ).data.id
    ids.job3 = expect(
      await call('POST', '/admin/jobs', {
        token: t,
        json: jobBody(users.company1.id, { title: `Expired Role ${RUN}`, applicationDeadline: '2020-01-01' }),
      }),
      201
    ).data.id
    ids.job4 = expect(
      await call('POST', '/admin/jobs', { token: t, json: jobBody(users.company1.id, { title: `Closing Role ${RUN}` }) }),
      201
    ).data.id
  })
  await step('PUT screening questions, GET them back, PATCH the job', async () => {
    const t = users.admin.token
    const bad = await call('PUT', `/admin/jobs/${ids.job1}/screening-questions`, { token: t, json: { questions: [{ question: 'Hi', timeLimit: 5 }] } })
    expect(bad, 422, 'VALIDATION_ERROR')
    const res = expect(
      await call('PUT', `/admin/jobs/${ids.job1}/screening-questions`, {
        token: t,
        json: {
          questions: [
            { question: 'Introduce yourself and your last project.', timeLimit: 60 },
            { question: 'How do you debug a slow React Native screen?', timeLimit: 90 },
          ],
        },
      }),
      200
    )
    check(res.data.length === 2, 'expected 2 questions')
    ids.questions = res.data.map(q => q.id)
    const got = expect(await call('GET', `/admin/jobs/${ids.job1}/screening-questions`, { token: t }), 200)
    check(got.data.map(q => q.id).join() === ids.questions.join(), 'questions out of order')
    const patched = expect(await call('PATCH', `/admin/jobs/${ids.job1}`, { token: t, json: { salaryMax: 6000 } }), 200)
    check(patched.data.salary.max === 6000, 'salary not updated')
    expect(await call('PATCH', `/admin/jobs/${ids.job1}`, { token: t, json: {} }), 422)
  })

  section('Public job board')
  await step('GET /jobs: keyword, type filter (bad type → 422) and salary sort', async () => {
    const all = expect(await call('GET', `/jobs?q=${RUN}&pageSize=50`), 200)
    check(hasId(all.data, ids.job1) && hasId(all.data, ids.job2), 'jobs missing from keyword search')
    check(all.meta.total >= 3 && all.meta.page === 1, 'pagination meta missing')
    const contract = expect(await call('GET', `/jobs?q=${RUN}&type=Contract`), 200)
    check(contract.data.length === 1 && contract.data[0].id === ids.job2, 'type filter wrong')
    expect(await call('GET', '/jobs?type=Bogus'), 422, 'VALIDATION_ERROR')
    const sorted = expect(await call('GET', `/jobs?q=${RUN}&sort=salary-desc`), 200)
    const maxes = sorted.data.map(j => j.salary.max ?? 0)
    check(maxes.every((m, i) => i === 0 || maxes[i - 1] >= m), `not sorted: ${maxes}`)
  })
  await step('GET /jobs/{id}: signed out, as a candidate, as a company; unknown id → 404', async () => {
    const out = expect(await call('GET', `/jobs/${ids.job1}`), 200)
    check(out.data.isOpen === true && out.data.canApply === true, 'signed-out view')
    const cand = expect(await call('GET', `/jobs/${ids.job1}`, { token: users.cand1.token }), 200)
    check(cand.data.canApply === true && cand.data.isSaved === false && cand.data.hasApplied === false, 'candidate flags')
    const comp = expect(await call('GET', `/jobs/${ids.job1}`, { token: users.company2.token }), 200)
    check(comp.data.canApply === false, 'companies cannot apply')
    const expired = expect(await call('GET', `/jobs/${ids.job3}`), 200)
    check(expired.data.deadlinePassed === true && expired.data.isOpen === false, 'deadline flags')
    expect(await call('GET', '/jobs/clxxxxxxxxxxxxxxxxxxxxxxx'), 404, 'NOT_FOUND')
    expect(await call('GET', '/jobs', { token: 'not-a-token' }), 401, 'INVALID_TOKEN')
  })

  section('Candidate: profile, CV, avatar, saved jobs')
  await step('GET and PATCH the profile; bad values → 422', async () => {
    const t = users.cand1.token
    const res = expect(
      await call('PATCH', '/candidate/profile', {
        token: t,
        json: { primarySkill: 'React Native', yearsExp: 4, expectedSalary: 3500, timezone: 'Asia/Karachi', city: 'Lahore', country: 'Pakistan', linkedinUrl: 'https://www.linkedin.com/in/example' },
      }),
      200
    )
    check(res.data.primarySkill === 'React Native' && res.data.timezone === 'Asia/Karachi', 'profile not saved')
    const bad = await call('PATCH', '/candidate/profile', { token: t, json: { timezone: 'Mars/Olympus', yearsExp: -1, linkedinUrl: 'not a url' } })
    expect(bad, 422, 'VALIDATION_ERROR')
    check(bad.error.details.fields.timezone && bad.error.details.fields.yearsExp && bad.error.details.fields.linkedinUrl, 'field errors')
    check(expect(await call('GET', '/candidate/profile', { token: t }), 200).data.city === 'Lahore', 'GET profile')
  })
  await step('CV: JSON body, an image, or a fake PDF → 415; over 4 MB → 413; a real PDF → 201; GET returns a link that serves it', async () => {
    const t = users.cand1.token
    expect(await call('POST', '/candidate/cv', { token: t, json: {} }), 415, 'UNSUPPORTED_MEDIA_TYPE')
    expect(await call('POST', '/candidate/cv', { token: t, form: fileForm(PNG, 'image/png', 'photo.png') }), 415, 'UNSUPPORTED_MEDIA_TYPE')
    expect(await call('POST', '/candidate/cv', { token: t, form: fileForm(PNG, 'application/pdf', 'fake.pdf') }), 415, 'UNSUPPORTED_MEDIA_TYPE')
    expect(await call('POST', '/candidate/cv', { token: t, form: new FormData() }), 422, 'VALIDATION_ERROR')
    const tooBig = Buffer.concat([Buffer.from(PDF), Buffer.alloc(4 * 1024 * 1024)])
    expect(await call('POST', '/candidate/cv', { token: t, form: fileForm(tooBig, 'application/pdf', 'big.pdf') }), 413, 'PAYLOAD_TOO_LARGE')
    const up = expect(await call('POST', '/candidate/cv', { token: t, form: fileForm(PDF, 'application/pdf', 'ayesha-cv.pdf') }), 201)
    check(/ayesha-cv\.pdf$/.test(up.data.fileName), `fileName ${up.data.fileName}`)
    const got = expect(await call('GET', '/candidate/cv', { token: t }), 200)
    const file = await fetch(got.data.url)
    check(file.status === 200 && (await file.text()).startsWith('%PDF-'), 'signed CV link does not serve the file')
    ids.cvKey = storageKeyFromUrl(got.data.url)
    check(ids.cvKey?.startsWith('candidate_cvs/'), `unexpected CV key ${ids.cvKey}`)
  })
  await step('avatar upload sets profile.avatarUrl (public image)', async () => {
    const res = expect(await call('POST', '/candidate/avatar', { token: users.cand1.token, form: fileForm(PNG, 'image/png', 'me.png') }), 201)
    check(res.data.avatarUrl, 'avatarUrl missing')
    check((await fetch(res.data.avatarUrl)).status === 200, 'avatar URL does not serve the image')
  })
  await step('saved jobs: save, list, unsave, save again', async () => {
    const t = users.cand1.token
    check(expect(await call('PUT', `/candidate/saved-jobs/${ids.job1}`, { token: t }), 200).data.isSaved === true, 'save')
    check(hasId(expect(await call('GET', '/candidate/saved-jobs', { token: t }), 200).data, ids.job1), 'list')
    check(expect(await call('DELETE', `/candidate/saved-jobs/${ids.job1}`, { token: t }), 200).data.isSaved === false, 'unsave')
    expect(await call('PUT', `/candidate/saved-jobs/${ids.job1}`, { token: t }), 200)
    check(expect(await call('GET', `/jobs/${ids.job1}`, { token: t }), 200).data.isSaved === true, 'isSaved flag')
  })

  section('Applying')
  await step('apply with missing answers → 422 listing the fields', async () => {
    const res = await call('POST', `/jobs/${ids.job1}/apply`, { token: users.cand1.token, json: { answers: { fullName: 'A' } } })
    expect(res, 422, 'VALIDATION_ERROR')
    const f = res.error.details.fields
    check(f.email && f.phone && f.university && f.declarationConfirm, `fields: ${Object.keys(f)}`)
  })
  await step('apply → 201 with the profile CV attached; applying again → 409 with applicationId', async () => {
    const { cand1 } = users
    const res = expect(
      await call('POST', `/jobs/${ids.job1}/apply`, {
        token: cand1.token,
        json: { answers: applicationAnswers(`Ayesha Khan ${RUN}`, cand1.email), coverLetter: 'I would love to join.' },
      }),
      201
    )
    check(res.data.hasCv === true && res.data.status === 'pending', 'application state')
    ids.app1 = res.data.id
    const again = await call('POST', `/jobs/${ids.job1}/apply`, {
      token: cand1.token,
      json: { answers: applicationAnswers(`Ayesha Khan ${RUN}`, cand1.email) },
    })
    expect(again, 409, 'CONFLICT')
    check(again.error.details.applicationId === ids.app1, 'applicationId missing')
  })
  await step('past the deadline → 409 INVALID_STATE', async () => {
    const res = await call('POST', `/jobs/${ids.job3}/apply`, {
      token: users.cand1.token,
      json: { answers: applicationAnswers('Ayesha', users.cand1.email) },
    })
    expect(res, 409, 'INVALID_STATE')
  })
  await step('a closed job is hidden and cannot be applied to; reopening brings it back', async () => {
    const t = users.admin.token
    check(expect(await call('PATCH', `/admin/jobs/${ids.job4}`, { token: t, json: { status: 'closed' } }), 200).data.status === 'closed', 'close')
    expect(await call('GET', `/jobs/${ids.job4}`), 404, 'NOT_FOUND')
    expect(await call('POST', `/jobs/${ids.job4}/apply`, { token: users.cand1.token, json: { answers: applicationAnswers('A', users.cand1.email) } }), 404, 'NOT_FOUND')
    check(!hasId(expect(await call('GET', `/jobs?q=${RUN}&pageSize=50`), 200).data, ids.job4), 'closed job still listed')
    check(hasId(expect(await call('GET', '/admin/jobs?status=closed&pageSize=100', { token: t }), 200).data, ids.job4), 'admin list')
    expect(await call('PATCH', `/admin/jobs/${ids.job4}`, { token: t, json: { status: 'published' } }), 200)
    expect(await call('GET', `/jobs/${ids.job4}`), 200)
  })
  await step('a second candidate applies (no CV on the profile)', async () => {
    const res = expect(
      await call('POST', `/jobs/${ids.job1}/apply`, {
        token: users.cand2.token,
        json: { answers: applicationAnswers(`Bilal Ahmed ${RUN}`, users.cand2.email) },
      }),
      201
    )
    check(res.data.hasCv === false, 'should have no CV')
    ids.app2 = res.data.id
  })
  await step("candidate application list and detail; another candidate's application → 404", async () => {
    const list = expect(await call('GET', '/candidate/applications', { token: users.cand1.token }), 200)
    check(hasId(list.data, ids.app1), 'list')
    const one = expect(await call('GET', `/candidate/applications/${ids.app1}`, { token: users.cand1.token }), 200)
    check(one.data.cvUrl && one.data.answers.fullName === `Ayesha Khan ${RUN}`, 'detail')
    expect(await call('GET', `/candidate/applications/${ids.app1}`, { token: users.cand2.token }), 404, 'NOT_FOUND')
    expect(await call('GET', '/candidate/applications?status=bogus', { token: users.cand1.token }), 422)
    const dash = expect(await call('GET', '/candidate/dashboard', { token: users.cand1.token }), 200)
    check(dash.data && typeof dash.data === 'object', 'dashboard')
  })
  await step('the company was notified and emailed about the new application', async () => {
    const notes = expect(await call('GET', '/notifications', { token: users.company1.token }), 200)
    check(notes.data.length > 0 && notes.meta.unreadCount > 0, 'no notification for the company')
  })

  section('Video screening')
  await step('admin invites the candidate; inviting again → 409', async () => {
    const res = expect(await call('POST', `/admin/applications/${ids.app1}/screening/invite`, { token: users.admin.token }), 200)
    check(res.data.screening.status === 'pending', 'screening should be pending')
    expect(await call('POST', `/admin/applications/${ids.app1}/screening/invite`, { token: users.admin.token }), 409, 'INVALID_STATE')
  })
  await step('candidate gets the questions, an upload URL per question, and uploads the videos', async () => {
    const t = users.cand1.token
    const view = expect(await call('GET', `/candidate/applications/${ids.app1}/screening`, { token: t }), 200)
    check(view.data.questions.length === 2 && view.data.actionRequired === true, 'questions')
    expect(await call('POST', `/candidate/applications/${ids.app1}/screening/upload-url`, { token: t, json: { questionId: ids.questions[0], fileExtension: 'exe' } }), 422)
    ids.videoPaths = []
    for (const q of view.data.questions) {
      const up = expect(
        await call('POST', `/candidate/applications/${ids.app1}/screening/upload-url`, { token: t, json: { questionId: q.id, fileExtension: 'webm' } }),
        200
      )
      check(up.data.method === 'PUT' && up.data.uploadUrl, 'upload instructions')
      const put = await fetch(up.data.uploadUrl, { method: 'PUT', headers: up.data.headers, body: VIDEO })
      check(put.ok, `video upload failed: ${put.status}`)
      ids.videoPaths.push({ questionId: q.id, path: up.data.path, durationSeconds: 42, tabSwitches: 0 })
    }
  })
  await step('submit: one answer missing → 422; all answers → submitted', async () => {
    const t = users.cand1.token
    expect(await call('POST', `/candidate/applications/${ids.app1}/screening/submit`, { token: t, json: { responses: ids.videoPaths.slice(0, 1) } }), 422)
    const res = expect(await call('POST', `/candidate/applications/${ids.app1}/screening/submit`, { token: t, json: { responses: ids.videoPaths } }), 200)
    check(res.data.status === 'submitted', `status ${res.data.status}`)
  })
  await step('admin watches the videos (signed links), finds it under submitted, approves it', async () => {
    const t = users.admin.token
    const view = expect(await call('GET', `/admin/applications/${ids.app1}/screening`, { token: t }), 200)
    check(view.data.answers.every(a => a.response?.videoUrl), 'video links missing')
    check((await fetch(view.data.answers[0].response.videoUrl)).status === 200, 'video link does not serve the file')
    check(hasId(expect(await call('GET', '/admin/screenings?status=submitted', { token: t }), 200).data, ids.app1), 'queue')
    const review = expect(await call('POST', `/admin/applications/${ids.app1}/screening/review`, { token: t, json: { decision: 'approved', notes: 'Clear answers.' } }), 200)
    check(review.data.screening.status === 'approved', 'review not saved')
  })
  await step('questions are locked once a candidate has answered → 409', async () => {
    const res = await call('PUT', `/admin/jobs/${ids.job1}/screening-questions`, {
      token: users.admin.token,
      json: { questions: [{ question: 'A brand new question?', timeLimit: 60 }] },
    })
    expect(res, 409, 'INVALID_STATE')
  })

  section('Company: applications and interviews')
  await step("a company sees its own applications only (other company → 404)", async () => {
    check(hasId(expect(await call('GET', '/company/applications', { token: users.company1.token }), 200).data, ids.app1), 'own list')
    check(!hasId(expect(await call('GET', '/company/applications', { token: users.company2.token }), 200).data, ids.app1), 'leak')
    expect(await call('GET', `/company/applications/${ids.app1}`, { token: users.company2.token }), 404, 'NOT_FOUND')
    const one = expect(await call('GET', `/company/applications/${ids.app1}`, { token: users.company1.token }), 200)
    check(one.data.actions?.canRequestInterview === true, 'actions missing')
    check(expect(await call('GET', `/company/applications/${ids.app1}/cv`, { token: users.company1.token }), 200).data.url, 'cv link')
    expect(await call('GET', '/company/jobs', { token: users.company1.token }), 200)
  })
  await step('request an interview; asking twice → 409', async () => {
    const t = users.company1.token
    const res = expect(await call('POST', `/company/applications/${ids.app1}/request-interview`, { token: t, json: { attend: true } }), 200)
    ids.int1 = res.data.interviewId
    check(ids.int1 && res.data.application.interview.status === 'pending', 'interview not created')
    expect(await call('POST', `/company/applications/${ids.app1}/request-interview`, { token: t, json: {} }), 409, 'INVALID_STATE')
  })
  await step('scheduling needs permission (403) until an admin allows it', async () => {
    const body = { scheduledAt: inDays(3), timeZone: 'EST', videoLink: 'https://meet.google.com/abc-defg-hij', interviewerIds: [users.company1.id] }
    expect(await call('POST', `/company/interviews/${ids.int1}/schedule`, { token: users.company1.token, json: body }), 403, 'FORBIDDEN')
    const res = expect(await call('PATCH', `/admin/users/${users.company1.id}`, { token: users.admin.token, json: { allowRecruiterSchedule: true } }), 200)
    check(res.data.allowRecruiterSchedule === true || res.data.canScheduleInterviews === true, JSON.stringify(res.data))
    check(expect(await call('GET', '/me', { token: users.company1.token }), 200).data.user.canScheduleInterviews === true, '/me flag')
  })
  await step('panel members and schedule validation (past time, unknown zone, nobody on the panel → 422)', async () => {
    const t = users.company1.token
    const panel = expect(await call('GET', '/company/team-members', { token: t }), 200)
    check(hasId(panel.data, users.admin.id) && hasId(panel.data, users.company1.id), 'panel list')
    check(!hasId(panel.data, users.company2.id), 'another company is offered as a panel member')
    const base = { scheduledAt: inDays(3), timeZone: 'EST', videoLink: 'https://meet.google.com/abc-defg-hij', interviewerIds: [users.company1.id] }
    expect(await call('POST', `/company/interviews/${ids.int1}/schedule`, { token: t, json: { ...base, scheduledAt: inDays(-1) } }), 422)
    expect(await call('POST', `/company/interviews/${ids.int1}/schedule`, { token: t, json: { ...base, timeZone: 'Nowhere/Zone' } }), 422)
    expect(await call('POST', `/company/interviews/${ids.int1}/schedule`, { token: t, json: { ...base, interviewerIds: [] } }), 422)
    expect(await call('POST', `/company/interviews/${ids.int1}/schedule`, { token: t, json: { ...base, interviewerIds: [users.cand2.id] } }), 422)
  })
  await step('schedule in EST with a panel; the exact time is kept', async () => {
    ids.int1At = new Date(Date.parse(inDays(3)) - (Date.parse(inDays(3)) % 60000)).toISOString()
    const res = expect(
      await call('POST', `/company/interviews/${ids.int1}/schedule`, {
        token: users.company1.token,
        json: {
          scheduledAt: ids.int1At,
          timeZone: 'EST',
          videoLink: 'https://meet.google.com/abc-defg-hij',
          interviewerIds: [users.company1.id, users.admin.id],
          notesForPanel: 'Panel only: focus on architecture.',
          notesForCandidate: 'Please join 5 minutes early.',
        },
      }),
      200
    )
    check(res.data.status === 'scheduled' && res.data.scheduledAt === ids.int1At && res.data.timeZone === 'EST', JSON.stringify(res.data))
    check(res.data.permissions.canMarkComplete === true, 'company on the panel should be able to complete')
  })
  await step('candidate sees the interview (without the panel notes) and can download the calendar file', async () => {
    const t = users.cand1.token
    const list = expect(await call('GET', '/candidate/interviews?upcoming=true', { token: t }), 200)
    check(hasId(list.data, ids.int1), 'upcoming list')
    const one = expect(await call('GET', `/candidate/interviews/${ids.int1}`, { token: t }), 200)
    check(!JSON.stringify(one.data).includes('Panel only'), 'panel notes leaked to the candidate')
    check(one.data.notesForCandidate === 'Please join 5 minutes early.', 'candidate notes missing')
    const ics = await call('GET', `/candidate/interviews/${ids.int1}/calendar.ics`, { token: t })
    check(ics.status === 200 && ics.headers.get('content-type')?.includes('text/calendar'), `ics ${ics.status}`)
    check(ics.text.includes('BEGIN:VCALENDAR') && ics.text.includes('DTSTART'), 'ics content')
    check(!ics.text.includes('Panel only'), 'panel notes in the candidate calendar file')
    const mails = await emailsTo(users.cand1.email)
    check(mails.some(m => /interview/i.test(m.subject)), 'no interview email to the candidate')
  })
  await step('company calendar file and upcoming list', async () => {
    const t = users.company1.token
    const ics = await call('GET', `/company/interviews/${ids.int1}/calendar.ics`, { token: t })
    check(ics.status === 200 && ics.text.includes('BEGIN:VCALENDAR'), `ics ${ics.status}`)
    check(hasId(expect(await call('GET', '/company/interviews?upcoming=true', { token: t }), 200).data, ids.int1), 'upcoming')
    check(hasId(expect(await call('GET', '/company/interviews?mine=true', { token: t }), 200).data, ids.int1), 'mine')
  })
  await step('request hire before the interview is complete → 409; complete it; request hire', async () => {
    const t = users.company1.token
    expect(await call('POST', `/company/applications/${ids.app1}/request-hire`, { token: t, json: { planType: 'percentage' } }), 409, 'INVALID_STATE')
    const done = expect(await call('POST', `/company/interviews/${ids.int1}/complete`, { token: t }), 200)
    check(done.data.status === 'completed', 'interview not completed')
    expect(await call('POST', `/company/interviews/${ids.int1}/complete`, { token: t }), 409, 'INVALID_STATE')
    const hire = expect(
      await call('POST', `/company/applications/${ids.app1}/request-hire`, { token: t, json: { planType: 'percentage', notes: 'Ready to hire.' } }),
      200
    )
    check(hire.data.status === 'hire_pending', `status ${hire.data.status}`)
  })

  section('Subscriptions, invoices and payment')
  await step('admin gives the company a Growth subscription (25% off); a second one → 409', async () => {
    const t = users.admin.token
    const res = expect(await call('POST', '/admin/subscriptions', { token: t, json: { userId: users.company1.id, tier: 'growth' } }), 201)
    ids.sub1 = res.data.id
    expect(await call('POST', '/admin/subscriptions', { token: t, json: { userId: users.company1.id, tier: 'starter' } }), 409, 'CONFLICT')
    expect(await call('POST', '/admin/subscriptions', { token: t, json: { userId: users.cand1.id, tier: 'starter' } }), 422)
    const mine = expect(await call('GET', '/company/subscription', { token: users.company1.token }), 200)
    check(mine.data.subscription?.tier === 'growth', 'company does not see its subscription')
  })
  await step('admin approves the hire → invoice with the discount; approving again → 409', async () => {
    const t = users.admin.token
    check(hasId(expect(await call('GET', '/admin/hire-requests', { token: t }), 200).data, ids.app1), 'hire request queue')
    const res = expect(await call('POST', `/admin/applications/${ids.app1}/approve-hire`, { token: t, json: { baseAmount: 4000 } }), 201)
    check(res.data.invoice.amount === 3000 && res.data.invoice.discountPercent === 25, JSON.stringify(res.data.invoice))
    check(res.data.application.status === 'awaiting_payment', `status ${res.data.application.status}`)
    ids.inv1 = res.data.invoice.id
    expect(await call('POST', `/admin/applications/${ids.app1}/approve-hire`, { token: t, json: { baseAmount: 4000 } }), 409, 'INVALID_STATE')
  })
  await step('company sees the invoice with payment instructions and reports a bank transfer', async () => {
    const t = users.company1.token
    const list = expect(await call('GET', '/company/invoices', { token: t }), 200)
    check(hasId(list.data, ids.inv1) && list.meta.summary, 'invoice list / summary')
    const one = expect(await call('GET', `/company/invoices/${ids.inv1}`, { token: t }), 200)
    check(one.data.paymentInstructions, 'payment instructions missing')
    expect(await call('GET', `/company/invoices/${ids.inv1}`, { token: users.company2.token }), 404, 'NOT_FOUND')
    const sent = expect(
      await call('POST', `/company/invoices/${ids.inv1}/payment-sent`, { token: t, json: { paymentMethod: 'bank_transfer', paymentReference: 'TX-123' } }),
      200
    )
    check(sent.data.paymentReportedAt && sent.data.status === 'pending', 'payment report not saved')
  })
  await step('PayPal: create order → payer approves → return page captures → invoice paid, candidate hired', async () => {
    const t = users.company1.token
    const order = expect(await call('POST', `/company/invoices/${ids.inv1}/paypal/order`, { token: t }), 201)
    check(order.data.approveUrl && order.data.orderId && order.data.amount === 3000, JSON.stringify(order.data))
    ids.order1 = order.data.orderId
    // What the payer's browser does: approve at PayPal, get sent back to our return page.
    const approve = await fetch(order.data.approveUrl, { redirect: 'manual' })
    check(approve.status === 302, `approve returned ${approve.status}`)
    const back = approve.headers.get('location')
    check(back.startsWith(`${V1}/paypal/return`), `PayPal sent the payer to ${back}`)
    const page = await call('GET', back)
    check(page.status === 200 && page.headers.get('content-type')?.includes('text/html'), `return page ${page.status}`)
    check(page.text.includes('remotehirring://paypal') && page.text.includes('result=paid'), 'return page does not send the payer back to the app')
    const inv = expect(await call('GET', `/company/invoices/${ids.inv1}`, { token: t }), 200)
    check(inv.data.status === 'paid' && inv.data.paymentMethod === 'paypal', JSON.stringify(inv.data))
    const app = expect(await call('GET', `/company/applications/${ids.app1}`, { token: t }), 200)
    check(app.data.status === 'hired', `application status ${app.data.status}`)
  })
  await step('capturing again → alreadyPaid; a new order for a paid invoice → 409; cancel page renders', async () => {
    const t = users.company1.token
    const again = expect(await call('POST', `/company/invoices/${ids.inv1}/paypal/capture`, { token: t, json: { orderId: ids.order1 } }), 200)
    check(again.data.alreadyPaid === true, 'alreadyPaid should be true')
    expect(await call('POST', `/company/invoices/${ids.inv1}/paypal/order`, { token: t }), 409, 'INVALID_STATE')
    const cancel = await call('GET', `/paypal/cancel?token=${ids.order1}`)
    check(cancel.status === 200 && cancel.text.includes('result=cancelled'), 'cancel page')
  })

  section('Second hire: declined, then approved and marked paid by an admin')
  await step('admin requests, schedules (Asia/Karachi) and completes an interview', async () => {
    const t = users.admin.token
    const req = expect(await call('POST', `/admin/applications/${ids.app2}/request-interview`, { token: t, json: {} }), 200)
    ids.int2 = req.data.interviewId
    const sch = expect(
      await call('POST', `/admin/interviews/${ids.int2}/schedule`, {
        token: t,
        json: { scheduledAt: inDays(1), timeZone: 'Asia/Karachi', videoLink: 'https://zoom.us/j/123456789', interviewerIds: [users.admin.id] },
      }),
      200
    )
    check(sch.data.status === 'scheduled' && sch.data.requestedBy === 'admin', JSON.stringify(sch.data))
    expect(await call('POST', `/admin/interviews/${ids.int2}/complete`, { token: t }), 200)
    check(hasId(expect(await call('GET', '/admin/interviews?status=completed', { token: t }), 200).data, ids.int2), 'admin list')
  })
  await step('company asks for a flat-fee hire; admin declines with a reason (short reason → 422)', async () => {
    const hire = expect(await call('POST', `/company/applications/${ids.app2}/request-hire`, { token: users.company1.token, json: { planType: 'flat' } }), 200)
    check(hire.data.status === 'hire_pending', 'hire_pending')
    expect(await call('POST', `/admin/applications/${ids.app2}/decline-hire`, { token: users.admin.token, json: { reason: 'no' } }), 422)
    const res = expect(
      await call('POST', `/admin/applications/${ids.app2}/decline-hire`, { token: users.admin.token, json: { reason: 'Budget is not approved yet.' } }),
      200
    )
    check(res.data.status !== 'hire_pending', 'still hire_pending')
  })
  await step('company asks again; admin approves (flat, 25% off) and marks the invoice paid by bank transfer', async () => {
    expect(await call('POST', `/company/applications/${ids.app2}/request-hire`, { token: users.company1.token, json: { planType: 'flat' } }), 200)
    const res = expect(await call('POST', `/admin/applications/${ids.app2}/approve-hire`, { token: users.admin.token, json: { baseAmount: 2000 } }), 201)
    check(res.data.invoice.planType === 'flat' && res.data.invoice.amount === 1500, JSON.stringify(res.data.invoice))
    ids.inv2 = res.data.invoice.id
    expect(await call('POST', `/admin/invoices/${ids.inv2}/mark-paid`, { token: users.admin.token, json: { paymentMethod: 'cash' } }), 422)
    const paid = expect(
      await call('POST', `/admin/invoices/${ids.inv2}/mark-paid`, { token: users.admin.token, json: { paymentMethod: 'bank_transfer', paymentReference: 'BANK-1' } }),
      200
    )
    check(paid.data.status === 'paid', 'not paid')
    const app = expect(await call('GET', `/admin/applications/${ids.app2}`, { token: users.admin.token }), 200)
    check(app.data.status === 'hired', `application status ${app.data.status}`)
    const list = expect(await call('GET', '/admin/invoices', { token: users.admin.token }), 200)
    check(hasId(list.data, ids.inv2) && list.meta.summary, 'admin invoice list')
  })

  section('Admin: candidates, assignment, cancel and reject')
  await step('candidate search, detail and CV', async () => {
    const t = users.admin.token
    const list = expect(await call('GET', `/admin/candidates?q=${encodeURIComponent(`Ayesha Khan ${RUN}`)}`, { token: t }), 200)
    check(hasId(list.data, users.cand1.id), 'candidate search')
    expect(await call('GET', `/admin/candidates/${users.cand1.id}`, { token: t }), 200)
    check(expect(await call('GET', `/admin/candidates/${users.cand1.id}/cv`, { token: t }), 200).data.url, 'cv link')
    expect(await call('GET', `/admin/candidates/${users.company1.id}`, { token: t }), 404, 'NOT_FOUND')
  })
  await step('assign a candidate to a job → 201; again → 200 with created: false', async () => {
    const t = users.admin.token
    const res = expect(await call('POST', `/admin/candidates/${users.cand3.id}/assign`, { token: t, json: { jobId: ids.job1 } }), 201)
    check(res.data.created === true, 'created flag')
    ids.app3 = res.data.application.id
    const again = expect(await call('POST', `/admin/candidates/${users.cand3.id}/assign`, { token: t, json: { jobId: ids.job1 } }), 200)
    check(again.data.created === false && again.data.application.id === ids.app3, 'second assign')
  })
  await step('company requests an interview, cancels it, and asking again re-opens it', async () => {
    const t = users.company1.token
    ids.int3 = expect(await call('POST', `/company/applications/${ids.app3}/request-interview`, { token: t, json: {} }), 200).data.interviewId
    expect(await call('POST', `/company/interviews/${ids.int3}/cancel`, { token: users.company2.token }), 404, 'NOT_FOUND')
    check(expect(await call('POST', `/company/interviews/${ids.int3}/cancel`, { token: t }), 200).data.status === 'cancelled', 'cancel')
    expect(await call('POST', `/company/interviews/${ids.int3}/cancel`, { token: t }), 409, 'INVALID_STATE')
    const reopen = expect(await call('POST', `/company/applications/${ids.app3}/request-interview`, { token: t, json: {} }), 200)
    check(reopen.data.interviewId === ids.int3 && reopen.data.application.interview.status === 'pending', 're-open')
  })
  await step('reject: short reason → 422; reject → rejected; again → 409; candidate sees it', async () => {
    const t = users.company1.token
    expect(await call('POST', `/company/applications/${ids.app3}/reject`, { token: t, json: { reason: 'short' } }), 422)
    const res = expect(await call('POST', `/company/applications/${ids.app3}/reject`, { token: t, json: { reason: 'Not the right fit for this role.' } }), 200)
    check(res.data.status === 'rejected', 'status')
    expect(await call('POST', `/company/applications/${ids.app3}/reject`, { token: t, json: { reason: 'Not the right fit for this role.' } }), 409, 'INVALID_STATE')
    const mine = expect(await call('GET', `/candidate/applications/${ids.app3}`, { token: users.cand3.token }), 200)
    check(mine.data.status === 'rejected', 'candidate view')
  })

  section('Admin: users, roles, dashboards')
  await step('list users by role', async () => {
    const res = expect(await call('GET', `/admin/users?role=recruiter&q=${RUN}`, { token: users.admin.token }), 200)
    check(hasId(res.data, users.company1.id) && !hasId(res.data, users.cand1.id), 'role filter')
  })
  await step('suspend a candidate: token → 403 ACCOUNT_SUSPENDED, login refused; restore', async () => {
    const t = users.admin.token
    expect(await call('PATCH', `/admin/users/${users.cand2.id}`, { token: t, json: { role: 'suspended' } }), 200)
    expect(await call('GET', '/me', { token: users.cand2.token }), 403, 'ACCOUNT_SUSPENDED')
    expect(await login(users.cand2.email, users.cand2.password), 403, 'ACCOUNT_SUSPENDED')
    expect(await call('PATCH', `/admin/users/${users.cand2.id}`, { token: t, json: { role: 'candidate' } }), 200)
    expect(await call('GET', '/me', { token: users.cand2.token }), 200)
  })
  await step('an admin cannot change their own role or a super admin; only super admins see super-admin stats', async () => {
    expect(await call('PATCH', `/admin/users/${users.admin.id}`, { token: users.admin.token, json: { role: 'super_admin' } }), 403, 'FORBIDDEN')
    expect(await call('PATCH', `/admin/users/${users.superadmin.id}`, { token: users.admin.token, json: { role: 'candidate' } }), 403, 'FORBIDDEN')
    expect(await call('PATCH', `/admin/users/${users.cand1.id}`, { token: users.admin.token, json: { allowRecruiterSchedule: true } }), 409, 'INVALID_STATE')
    expect(await call('GET', '/super-admin/stats', { token: users.superadmin.token }), 200)
    expect(await call('GET', '/super-admin/stats', { token: users.admin.token }), 403, 'FORBIDDEN')
  })
  await step('dashboards, analytics (bad range → 422), queues and lists', async () => {
    const t = users.admin.token
    for (const path of [
      '/admin/dashboard',
      '/admin/analytics?range=30d',
      '/admin/interviews?upcoming=true',
      '/admin/subscriptions',
      `/admin/subscriptions/${ids.sub1}`,
      '/admin/screenings?status=reviewed',
      '/admin/team-members',
      '/admin/applications?pageSize=5',
      `/admin/applications/${ids.app1}`,
      `/admin/jobs/${ids.job1}`,
      `/admin/invoices/${ids.inv1}`,
    ]) {
      expect(await call('GET', path, { token: t }), 200)
    }
    expect(await call('GET', '/admin/analytics?range=1y', { token: t }), 422)
    expect(await call('GET', '/company/dashboard', { token: users.company1.token }), 200)
    const sub = expect(await call('PATCH', `/admin/subscriptions/${ids.sub1}`, { token: t, json: { tier: 'enterprise' } }), 200)
    check(sub.data.tier === 'enterprise', 'subscription tier not updated')
  })

  section('Admin: site content, website team, images')
  await step('content: update a known key (public GET shows it); unknown key → 422', async () => {
    const t = users.admin.token
    expect(await call('PUT', '/admin/content', { token: t, json: { updates: { 'about.title': `About us (${RUN})` } } }), 200)
    const res = expect(await call('GET', '/content?prefix=about.'), 200)
    check(res.data.content['about.title'] === `About us (${RUN})`, 'content not updated')
    expect(await call('PUT', '/admin/content', { token: t, json: { updates: { 'no.such.key': 'x' } } }), 422)
  })
  await step('website team: create, update, appears publicly, delete', async () => {
    const t = users.admin.token
    const created = expect(
      await call('POST', '/admin/website-team', { token: t, json: { name: `Test Person ${RUN}`, role: 'Recruiter', bio: 'Hello.', imageUrl: '/images/team.png', order: 99, active: true } }),
      201
    )
    const id = created.data.id
    expect(await call('PATCH', `/admin/website-team/${id}`, { token: t, json: { role: 'Lead Recruiter' } }), 200)
    check(expect(await call('GET', '/website-team'), 200).data.some(m => m.id === id && m.role === 'Lead Recruiter'), 'public list')
    expect(await call('DELETE', `/admin/website-team/${id}`, { token: t }), 200)
    check(!hasId(expect(await call('GET', '/website-team'), 200).data, id), 'still listed after delete')
  })
  await step('upload an image → a public URL that serves it; a PDF is refused', async () => {
    const t = users.admin.token
    const res = expect(await call('POST', '/admin/upload-image', { token: t, form: fileForm(PNG, 'image/png', 'banner.png') }), 201)
    check((await fetch(res.data.url)).status === 200, 'image URL does not serve the file')
    const bad = await call('POST', '/admin/upload-image', { token: t, form: fileForm(PDF, 'application/pdf', 'x.pdf') })
    check(bad.status === 415 || bad.status === 422, `PDF upload returned ${bad.status}`)
  })

  section('Contact form and hiring requests')
  await step('contact form → admin inbox → mark read', async () => {
    const sent = expect(
      await call('POST', '/contact', { json: { firstName: 'Ali', lastName: 'Test', email: `contact.${RUN}@example.com`, message: 'Hello from the test.' } }),
      201
    )
    const inbox = expect(await call('GET', '/admin/contact-messages?unreadOnly=true', { token: users.admin.token }), 200)
    check(hasId(inbox.data, sent.data.id), 'message not in the inbox')
    const read = expect(await call('PATCH', `/admin/contact-messages/${sent.data.id}`, { token: users.admin.token, json: { read: true } }), 200)
    check(read.data.read === true, 'not marked read')
  })
  await step('hiring requests: declaration required (422); signed out and as a company → 201', async () => {
    expect(await call('POST', '/hiring-requests', { json: hiringRequestBody({ declarationConfirm: false }) }), 422)
    ids.hr1 = expect(await call('POST', '/hiring-requests', { json: hiringRequestBody() }), 201).data.id
    ids.hr2 = expect(
      await call('POST', '/hiring-requests', {
        token: users.company1.token,
        json: hiringRequestBody({ roleTitle: `iOS Developer ${RUN}`, contactEmail: users.company1.email }),
      }),
      201
    ).data.id
    const mine = expect(await call('GET', '/company/hiring-requests', { token: users.company1.token }), 200)
    check(hasId(mine.data, ids.hr2) && !hasId(mine.data, ids.hr1), 'company list')
  })
  await step('admin approves one (a job goes live for that company) and rejects the other; repeats → 409', async () => {
    const t = users.admin.token
    check(hasId(expect(await call('GET', '/admin/hiring-requests?status=pending_review', { token: t }), 200).data, ids.hr1), 'queue')
    expect(await call('GET', `/admin/hiring-requests/${ids.hr2}`, { token: t }), 200)
    const approved = expect(await call('POST', `/admin/hiring-requests/${ids.hr2}/approve`, { token: t }), 201)
    check(approved.data.job.status === 'published' && approved.data.request.status === 'approved', 'approve')
    expect(await call('POST', `/admin/hiring-requests/${ids.hr2}/approve`, { token: t }), 409, 'INVALID_STATE')
    expect(await call('POST', `/admin/hiring-requests/${ids.hr2}/reject`, { token: t }), 409, 'INVALID_STATE')
    check(expect(await call('POST', `/admin/hiring-requests/${ids.hr1}/reject`, { token: t }), 200).data.status === 'rejected', 'reject')
    expect(await call('POST', `/admin/hiring-requests/${ids.hr1}/reject`, { token: t }), 409, 'INVALID_STATE')
    check(hasId(expect(await call('GET', '/company/jobs', { token: users.company1.token }), 200).data, approved.data.job.id), 'new job not owned by the company')
  })

  section('Search and notifications')
  await step('search: admins see candidate emails, companies do not; candidates are refused', async () => {
    const q = encodeURIComponent(`Ayesha Khan ${RUN}`)
    const admin = expect(await call('GET', `/search?q=${q}`, { token: users.admin.token }), 200)
    const found = admin.data.candidates.find(c => c.id === users.cand1.id)
    check(found && found.email === users.cand1.email, 'admin search')
    const company = expect(await call('GET', `/search?q=${q}`, { token: users.company1.token }), 200)
    check(company.data.candidates.every(c => c.email === null), 'company sees candidate emails')
    expect(await call('GET', `/search?q=${q}`, { token: users.cand1.token }), 403, 'FORBIDDEN')
  })
  await step('notifications: list, mark one read, mark all read, unread count', async () => {
    const t = users.cand1.token
    const list = expect(await call('GET', '/notifications', { token: t }), 200)
    check(list.data.length > 0, 'candidate has no notifications')
    const first = list.data.find(n => !n.read) ?? list.data[0]
    expect(await call('POST', `/notifications/${first.id}/read`, { token: t }), 200)
    expect(await call('POST', `/notifications/${first.id}/read`, { token: users.cand2.token }), 404, 'NOT_FOUND')
    check(expect(await call('POST', '/notifications/read-all', { token: t }), 200).data.unreadCount === 0, 'read-all')
    check(expect(await call('GET', '/notifications/unread-count', { token: t }), 200).data.unreadCount === 0, 'unread-count')
  })

  section('Account deletion')
  await step('wrong password → 422; a super admin cannot delete their account here → 403', async () => {
    expect(await call('DELETE', '/me', { token: users.cand1.token, json: { password: 'wrong-password' } }), 422)
    expect(await call('DELETE', '/me', { token: users.superadmin.token, json: { password: PASSWORD } }), 403, 'FORBIDDEN')
  })
  await step('candidate deletes the account: files removed, tokens and login stop working, records anonymised', async () => {
    const { cand1 } = users
    const before = await storedFiles()
    check(before.includes(ids.cvKey), 'CV not in storage before deletion')
    check(before.some(k => k.startsWith(`screening-videos/${ids.app1}/`)), 'videos not in storage before deletion')
    const res = expect(await call('DELETE', '/me', { token: cand1.token, json: { password: PASSWORD } }), 200)
    check(res.data.deleted === true, 'deleted flag')
    const after = await storedFiles()
    check(!after.includes(ids.cvKey), 'CV still stored')
    check(!after.some(k => k.startsWith(`screening-videos/${ids.app1}/`)), 'screening videos still stored')
    expect(await call('GET', '/me', { token: cand1.token }), 401, 'INVALID_TOKEN')
    expect(await login(cand1.email, PASSWORD), 401, 'INVALID_CREDENTIALS')
    const app = expect(await call('GET', `/admin/applications/${ids.app1}`, { token: users.admin.token }), 200)
    check(!JSON.stringify(app.data).includes(cand1.email) && !JSON.stringify(app.data).includes('Ayesha'), 'personal data still on the application')
    // The email can be used again for a new account.
    expect(await call('POST', '/auth/register', { json: { email: cand1.email, password: PASSWORD } }), 201)
  })

  section('Rate limiting')
  await step('11th failed login for one account within 15 minutes → 429 with Retry-After', async () => {
    const email = `ratelimit.${RUN}@example.com`
    let last
    for (let i = 0; i < 11; i += 1) last = await login(email, 'wrong-password')
    expect(last, 429, 'RATE_LIMITED')
    check(Number(last.headers.get('retry-after')) > 0, 'Retry-After header missing')
  })
}

try {
  await main()
} catch (err) {
  console.error('\nThe test run stopped unexpectedly:', err)
  results.push({ name: 'run', ok: false, err })
} finally {
  await db.end().catch(() => {})
}

const failed = results.filter(r => !r.ok)
console.log(`\n${results.length - failed.length} passed, ${failed.length} failed`)
if (failed.length) {
  for (const f of failed) console.log(`  ✗ ${f.name}`)
  process.exit(1)
}
