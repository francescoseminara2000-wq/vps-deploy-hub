import { Router } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { prisma } from '../config/prisma';
import { env } from '../config/env';
import { AuthRequest, requireAuth } from '../middleware/auth';

const router = Router();

export async function ensureInitialAdmin(): Promise<void> {
  const count = await prisma.user.count();
  if (count === 0) {
    const passwordHash = await bcrypt.hash(env.adminPassword, 10);
    await prisma.user.create({
      data: {
        email: env.adminEmail,
        passwordHash,
        role: 'ADMIN',
      },
    });
    console.log(`[auth] Admin iniziale creato: ${env.adminEmail}`);
  }
}

router.post('/login', async (req, res) => {
  const { email, password } = req.body as { email?: string; password?: string };
  if (!email || !password) {
    res.status(400).json({ error: 'Email e password obbligatorie' });
    return;
  }

  const user = await prisma.user.findUnique({ where: { email: email.trim().toLowerCase() } });
  if (!user) {
    res.status(401).json({ error: 'Credenziali non valide' });
    return;
  }

  const valid = await bcrypt.compare(password, user.passwordHash);
  if (!valid) {
    res.status(401).json({ error: 'Credenziali non valide' });
    return;
  }

  const token = jwt.sign(
    { userId: user.id, email: user.email, role: user.role },
    env.jwtSecret,
    { expiresIn: '7d' }
  );

  res.json({
    token,
    user: { id: user.id, email: user.email, role: user.role },
  });
});

router.get('/me', requireAuth, (req: AuthRequest, res) => {
  res.json({ user: req.user });
});

export default router;
