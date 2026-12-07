// Seeds categories, an admin account (from env) and, with SEED_DEMO=true, fictional demo data.
import bcrypt from 'bcryptjs';
import { pool, tx } from '../src/db.js';
import { migrate } from './migrate.js';

const CATEGORIES = ['Software Engineering', 'Design', 'Marketing', 'Sales', 'Finance', 'Healthcare', 'Education', 'Customer Support', 'Operations', 'Data & Analytics'];

async function main() {
  await migrate();
  const { ADMIN_EMAIL, ADMIN_PASSWORD, SEED_DEMO } = process.env;
  await tx(async (c) => {
    for (const n of CATEGORIES) await c.query('INSERT INTO job_categories(name) VALUES ($1) ON CONFLICT (name) DO NOTHING', [n]);
    if (ADMIN_EMAIL && ADMIN_PASSWORD) {
      if (ADMIN_PASSWORD.length < 12) throw new Error('ADMIN_PASSWORD must be at least 12 characters');
      const r = await c.query(
        "INSERT INTO users(email, password_hash, role) VALUES (lower($1), $2, 'ADMIN') ON CONFLICT (lower(email)) DO NOTHING", [ADMIN_EMAIL, await bcrypt.hash(ADMIN_PASSWORD, 12)]);
      console.log(r.rowCount ? `admin created: ${ADMIN_EMAIL}` : 'admin already exists');
    } else console.log('ADMIN_EMAIL/ADMIN_PASSWORD not set: no admin created');

    if (SEED_DEMO !== 'true') return;
    const pw = await bcrypt.hash(process.env.DEMO_PASSWORD || 'Demo12345', 12);
    const mk = async (email, role) => (await c.query(
      "INSERT INTO users(email, password_hash, role) VALUES ($1,$2,$3) ON CONFLICT (lower(email)) DO UPDATE SET email=users.email RETURNING id", [email, pw, role])).rows[0].id;
    const cat = async (n) => (await c.query('SELECT id FROM job_categories WHERE name=$1', [n])).rows[0].id;
    const seeker = await mk('seeker@demo.test', 'SEEKER');
    await c.query("INSERT INTO seeker_profiles(user_id, full_name, headline, location) VALUES ($1,'Sam Example','Frontend developer','Boston, MA') ON CONFLICT DO NOTHING", [seeker]);
    const companies = [
      ['employer@demo.test', 'Northwind Labs (fictional)', 'Software', 'Boston, MA'],
      ['employer2@demo.test', 'Bluebird Health (fictional)', 'Healthcare', 'Austin, TX'],
    ];
    for (const [email, name, industry, location] of companies) {
      const u = await mk(email, 'EMPLOYER');
      if ((await c.query('SELECT 1 FROM employer_profiles WHERE user_id=$1', [u])).rowCount) continue;
      const co = (await c.query('INSERT INTO companies(name, industry, location, description) VALUES ($1,$2,$3,$4) RETURNING id', [name, industry, location, `${name} is a fictional company used for demo data.`])).rows[0].id;
      await c.query('INSERT INTO employer_profiles(user_id, company_id, contact_name) VALUES ($1,$2,$3)', [u, co, 'Demo Recruiter']);
      const jobs = [
        ['Frontend Developer', 'Software Engineering', 'HYBRID', 'FULL_TIME', 'MID', 85000, 110000, ['React', 'CSS', 'Testing']],
        ['Data Analyst', 'Data & Analytics', 'REMOTE', 'FULL_TIME', 'ENTRY', 60000, 80000, ['SQL', 'Excel']],
        ['Customer Support Specialist', 'Customer Support', 'ONSITE', 'PART_TIME', 'ENTRY', 30000, 42000, ['Communication']],
      ];
      for (const [title, category, wt, et, xl, smin, smax, skills] of jobs) {
        const j = (await c.query(
          `INSERT INTO jobs(company_id, employer_user_id, category_id, title, description, location, workplace_type, employment_type, experience_level, salary_min, salary_max, salary_currency, status, published_at, deadline)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'USD','PUBLISHED', now(), current_date + 60) RETURNING id`,
          [co, u, await cat(category), title, `${title} role at ${name}. This is fictional demo content describing responsibilities, requirements and benefits.`, location, wt, et, xl, smin, smax])).rows[0].id;
        for (const s of skills) {
          const sk = (await c.query('INSERT INTO skills(name) VALUES ($1) ON CONFLICT (lower(name)) DO UPDATE SET name=skills.name RETURNING id', [s])).rows[0].id;
          await c.query('INSERT INTO job_skills(job_id, skill_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [j, sk]);
        }
      }
    }
    console.log('demo data ready: seeker@demo.test, employer@demo.test, employer2@demo.test (password from DEMO_PASSWORD or Demo12345)');
  });
}
main().then(() => pool.end()).catch((e) => { console.error(e); process.exit(1); });
