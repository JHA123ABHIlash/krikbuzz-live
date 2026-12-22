import { Router, type RequestHandler } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { db } from './db.js';

const secret = process.env.JWT_SECRET!;
if (!secret) throw new Error('Set JWT_SECRET in .env');

export type User = { id: number; email: string; name: string; role: 'fan' | 'admin' };

const session = (u: User) => ({
  token: jwt.sign({ sub: String(u.id) }, secret, { expiresIn: '7d' }),
  user: { id: u.id, email: u.email, name: u.name, role: u.role },
});

export async function migrateAuth() {
  await db.query(`CREATE TABLE IF NOT EXISTS users (
    id serial PRIMARY KEY, email text UNIQUE NOT NULL, name text NOT NULL,
    password_hash text NOT NULL, role text NOT NULL DEFAULT 'fan' CHECK (role IN ('fan','admin')))`);
  const { ADMIN_EMAIL, ADMIN_PASSWORD } = process.env;
  if (ADMIN_EMAIL && ADMIN_PASSWORD) {
    await db.query(
      `INSERT INTO users (email, name, password_hash, role) VALUES ($1, 'Admin', $2, 'admin')
       ON CONFLICT (email) DO NOTHING`,
      [ADMIN_EMAIL.trim().toLowerCase(), await bcrypt.hash(ADMIN_PASSWORD, 10)]);
  }
}

export const requireAuth: RequestHandler = async (req, res, next) => {
  const token = req.headers.authorization?.match(/^Bearer (.+)$/)?.[1];
  let id: number;
  try {
    id = Number((jwt.verify(token ?? '', secret) as jwt.JwtPayload).sub);
  } catch {
    res.status(401).json({ error: 'Please log in' });
    return;
  }
  // role is read from the database, so it is always current
  const { rows: [user] } = await db.query<User>('SELECT id, email, name, role FROM users WHERE id = $1', [id]);
  if (!user) { res.status(401).json({ error: 'Please log in' }); return; }
  res.locals.user = user;
  next();
};

export const requireAdmin: RequestHandler = (_req, res, next) => {
  if (res.locals.user?.role !== 'admin') { res.status(403).json({ error: 'Admins only' }); return; }
  next();
};

export const authRouter = Router();

authRouter.post('/signup', async (req, res) => {
  const { email, password, name } = req.body ?? {};
  if (typeof email !== 'string' || !/^\S+@\S+\.\S+$/.test(email.trim()) ||
      typeof password !== 'string' || password.length < 6 ||
      typeof name !== 'string' || !name.trim()) {
    res.status(400).json({ error: 'Valid email, name and password (6+ characters) required' });
    return;
  }
  const { rows: [user] } = await db.query<User>(
    `INSERT INTO users (email, name, password_hash) VALUES ($1, $2, $3)
     ON CONFLICT (email) DO NOTHING RETURNING id, email, name, role`,
    [email.trim().toLowerCase(), name.trim(), await bcrypt.hash(password, 10)]);
  if (!user) { res.status(409).json({ error: 'Email already registered' }); return; }
  res.status(201).json(session(user));
});

authRouter.post('/login', async (req, res) => {
  const { email, password } = req.body ?? {};
  if (typeof email !== 'string' || typeof password !== 'string') {
    res.status(400).json({ error: 'Email and password required' });
    return;
  }
  const { rows: [user] } = await db.query('SELECT * FROM users WHERE email = $1', [email.trim().toLowerCase()]);
  if (!user || !(await bcrypt.compare(password, user.password_hash))) {
    res.status(401).json({ error: 'Wrong email or password' });
    return;
  }
  res.json(session(user));
});
