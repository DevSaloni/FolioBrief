import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import {
  clearSessionCookie,
  hashPassword,
  requireAuth,
  resolveOptionalUser,
  setSessionCookie,
  signSessionToken,
  verifyPassword,
  type AuthenticatedRequest,
} from '../auth.ts';
import { getDatabase } from '../db/index.ts';
import { HttpError } from '../middleware/errorHandler.ts';

const signupSchema = z.object({
  name: z.string().trim().min(2, 'Please enter your name (at least 2 characters).').max(80),
  email: z.string().trim().email('Please enter a valid email address.'),
  password: z.string().min(8, 'Password must be at least 8 characters long.').max(128),
});

const loginSchema = z.object({
  email: z.string().trim().email('Please enter a valid email address.'),
  password: z.string().min(1, 'Password is required.'),
});

const updateProfileSchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters.').max(80),
});

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Current password is required.'),
  newPassword: z.string().min(8, 'New password must be at least 8 characters long.').max(128),
});

export function createAuthRouter(): Router {
  const router = Router();

  router.post('/signup', async (req, res, next) => {
    try {
      const db = getDatabase();
      const { name, email, password } = signupSchema.parse(req.body);
      const normalizedEmail = email.toLowerCase();
      const existing = await db.findUserByEmail(normalizedEmail);
      if (existing) {
        throw new HttpError(409, 'An account with this email already exists.');
      }

      const user = {
        id: crypto.randomUUID(),
        email: normalizedEmail,
        name,
      };
      const passwordHash = hashPassword(password);
      const now = new Date().toISOString();

      await db.createUserWithDefaultConversation({
        id: user.id,
        email: user.email,
        name: user.name,
        passwordHash,
        conversationId: crypto.randomUUID(),
        now,
      });

      const token = signSessionToken(user);
      setSessionCookie(req, res, token);
      res.status(201).json({ user, token });
    } catch (err) {
      next(err);
    }
  });

  router.post('/login', async (req, res, next) => {
    try {
      const db = getDatabase();
      const { email, password } = loginSchema.parse(req.body);
      const normalizedEmail = email.toLowerCase();
      const row = await db.findUserByEmail(normalizedEmail);

      if (!row || !verifyPassword(password, row.passwordHash)) {
        throw new HttpError(401, 'Invalid email or password.');
      }

      const user = { id: row.id, email: row.email, name: row.name };
      const token = signSessionToken(user);
      setSessionCookie(req, res, token);
      res.json({ user, token });
    } catch (err) {
      next(err);
    }
  });

  router.post('/logout', (req, res) => {
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  router.get('/session', async (req, res, next) => {
    try {
      const user = await resolveOptionalUser(req);
      res.json({ authenticated: Boolean(user), user });
    } catch (err) {
      next(err);
    }
  });

  router.get('/me', requireAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      const row = await getDatabase().findUserById(req.user!.id);
      res.json({
        user: row
          ? { id: row.id, email: row.email, name: row.name, createdAt: row.createdAt }
          : req.user,
      });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/profile', requireAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      const { name } = updateProfileSchema.parse(req.body);
      await getDatabase().updateUserName(req.user!.id, name);
      res.json({ user: { ...req.user!, name } });
    } catch (err) {
      next(err);
    }
  });

  router.post('/password', requireAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      const db = getDatabase();
      const { currentPassword, newPassword } = changePasswordSchema.parse(req.body);
      const row = await db.findUserByEmail(req.user!.email);

      if (!row || !verifyPassword(currentPassword, row.passwordHash)) {
        throw new HttpError(401, 'Current password is incorrect.');
      }

      const newHash = hashPassword(newPassword);
      await db.updateUserPasswordHash(req.user!.id, newHash);
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
