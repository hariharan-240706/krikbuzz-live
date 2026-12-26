import bcrypt from 'bcryptjs';
import { Router, type RequestHandler } from 'express';
import jwt from 'jsonwebtoken';
import { config } from './config.ts';
import { pool } from './db/index.ts';

export type Role = 'fan' | 'admin';
type User = { id: number; email: string; name: string; role: Role };

const session = (u: User) => ({
  token: jwt.sign({ sub: String(u.id), role: u.role }, config.jwtSecret, { expiresIn: '7d' }),
  user: { id: u.id, email: u.email, name: u.name, role: u.role },
});

const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

export const authRouter = Router();

authRouter.post('/signup', async (req, res) => {
  const email = text(req.body?.email).toLowerCase();
  const name = text(req.body?.name);
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  if (!/^\S+@\S+\.\S+$/.test(email) || !name || password.length < 8 || password.length > 72) {
    res.status(400).json({ error: 'Valid email, name and password (8-72 characters) required' });
    return;
  }
  const hash = await bcrypt.hash(password, 10);
  // role is never read from the request: every signup is a fan
  const { rows } = await pool.query<User>(
    `INSERT INTO users (email, password_hash, name) VALUES ($1, $2, $3)
     ON CONFLICT (email) DO NOTHING RETURNING id, email, name, role`,
    [email, hash, name],
  );
  if (!rows[0]) {
    res.status(409).json({ error: 'Email already registered' });
    return;
  }
  res.status(201).json(session(rows[0]));
});

authRouter.post('/login', async (req, res) => {
  const email = text(req.body?.email).toLowerCase();
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  const { rows } = await pool.query('SELECT * FROM users WHERE email = $1', [email]);
  const user = rows[0];
  if (!user || !(await bcrypt.compare(password, user.password_hash))) {
    res.status(401).json({ error: 'Wrong email or password' });
    return;
  }
  res.json(session(user));
});

export const requireRole = (...roles: Role[]): RequestHandler => (req, res, next) => {
  const token = req.headers.authorization?.match(/^Bearer (.+)$/)?.[1];
  let payload: jwt.JwtPayload;
  try {
    payload = jwt.verify(token ?? '', config.jwtSecret) as jwt.JwtPayload;
  } catch {
    res.status(401).json({ error: 'Login required' });
    return;
  }
  if (!roles.includes(payload.role as Role)) {
    res.status(403).json({ error: 'Not allowed' });
    return;
  }
  res.locals.userId = Number(payload.sub);
  res.locals.userRole = payload.role;
  next();
};
