import express, { Request, Response, NextFunction } from 'express';
import cors from 'cors';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { connectDB } from './db';
import { SessionModel } from './models/SessionModel';
import { UserModel, IUserDocument } from './models/UserModel';
import { ParkingLotManager } from './services/ParkingLotManager';

const app = express();
const PORT = process.env.PORT ? Number(process.env.PORT) : 5000;

app.use(cors());
app.use(express.json());

function findFrontendDir(): string {
  const candidates = [
    path.resolve(__dirname, '../../frontend'),
    path.resolve(__dirname, '../../public'),
    path.resolve(__dirname, '../../'),
    path.resolve(__dirname, '../public'),
    path.resolve(__dirname, '.')
  ];

  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'index.html'))) {
      return dir;
    }
  }
  return path.resolve(__dirname, '../../frontend');
}

const frontendDir = findFrontendDir();
app.use(express.static(frontendDir));

app.get('/', (_req: Request, res: Response) => {
  res.sendFile(path.join(frontendDir, 'index.html'));
});

const lotManager = new ParkingLotManager();

interface AuthSession {
  username: string;
  role: 'CUSTOMER' | 'ADMIN';
}

function createSaltedHash(plainPassword: string): { salt: string; passwordHash: string } {
  const salt = crypto.randomBytes(16).toString('hex');
  const passwordHash = crypto.scryptSync(plainPassword, salt, 64).toString('hex');
  return { salt, passwordHash };
}

function verifyStoredPassword(
  user: Pick<IUserDocument, 'salt' | 'passwordHash'>,
  plainPassword: string
): boolean {
  if (!user.salt || !user.passwordHash) return false;
  const derived = crypto.scryptSync(plainPassword, user.salt, 64);
  const stored = Buffer.from(user.passwordHash, 'hex');
  if (derived.length !== stored.length) return false;
  return crypto.timingSafeEqual(derived, stored);
}

async function seedDefaultUsers(): Promise<void> {
  const defaults: Array<{
    id: string;
    username: string;
    password: string;
    fullName: string;
    role: 'CUSTOMER' | 'ADMIN';
  }> = [
    {
      id: 'USR-ADMIN',
      username: 'admin',
      password: 'admin123',
      fullName: 'System Administrator',
      role: 'ADMIN'
    },
    {
      id: 'USR-PARAM',
      username: 'param',
      password: 'password123',
      fullName: 'Parambrata Adhikari',
      role: 'CUSTOMER'
    }
  ];

  for (const item of defaults) {
    const exists = await UserModel.findOne({ username: item.username }).lean();
    if (!exists) {
      const { salt, passwordHash } = createSaltedHash(item.password);
      await UserModel.create({
        id: item.id,
        username: item.username,
        fullName: item.fullName,
        role: item.role,
        salt,
        passwordHash
      });
    }
  }
}

async function createPersistedSession(
  user: Pick<IUserDocument, 'id' | 'username'>,
  ttlDays = 7
): Promise<string> {
  const token = `tok_${Date.now()}_${crypto.randomBytes(12).toString('hex')}`;
  const expiresAt = new Date(Date.now() + ttlDays * 24 * 60 * 60 * 1000);

  await SessionModel.create({
    token,
    userId: user.id || user.username,
    expiresAt
  });

  return token;
}

async function getAuthSession(req: Request): Promise<AuthSession | undefined> {
  const token = String(req.headers['x-auth-token'] || '').trim();
  if (!token) return undefined;

  const session = await SessionModel.findOne({
    token,
    expiresAt: { $gt: new Date() }
  }).lean();

  if (!session) return undefined;

  const foundUser = await UserModel.findOne({
    $or: [{ id: session.userId }, { username: session.userId }]
  }).lean();

  if (!foundUser) return undefined;

  return {
    username: foundUser.username,
    role: foundUser.role
  };
}

async function requireAuth(req: Request, res: Response, next: NextFunction) {
  try {
    const activeAuth = await getAuthSession(req);
    if (!activeAuth) {
      return res.status(401).json({ error: 'Unauthorized. Please sign in.' });
    }
    (req as Request & { authUser?: AuthSession }).authUser = activeAuth;
    next();
  } catch (err) {
    console.error('Auth check error:', err);
    return res.status(500).json({ error: 'Failed to verify session.' });
  }
}

function requireAdmin(req: Request, res: Response, next: NextFunction) {
  const activeAuth = (req as Request & { authUser?: AuthSession }).authUser;
  if (!activeAuth || activeAuth.role !== 'ADMIN') {
    return res.status(403).json({ error: 'Administrator privileges required.' });
  }
  next();
}

app.post('/api/auth/register', async (req: Request, res: Response) => {
  try {
    const username = String(req.body?.username || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    const fullName = String(req.body?.fullName || '').trim() || username;

    if (!username || !password) {
      return res.status(400).json({ error: 'Username and password are required.' });
    }

    const existing = await UserModel.findOne({ username }).lean();
    if (existing) {
      return res.status(409).json({ error: 'Username already exists.' });
    }

    const creds = createSaltedHash(password);
    const newUser = await UserModel.create({
      id: `USR-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
      username,
      fullName,
      role: 'CUSTOMER',
      ...creds
    });

    const token = await createPersistedSession(newUser);

    return res.status(201).json({
      token,
      user: { username: newUser.username, fullName: newUser.fullName, role: newUser.role }
    });
  } catch (err) {
    console.error('Register error:', err);
    return res.status(500).json({ error: 'Unable to register user.' });
  }
});

app.post('/api/auth/login', async (req: Request, res: Response) => {
  try {
    const username = String(req.body?.username || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    const requestedRole = String(req.body?.role || 'CUSTOMER').trim().toUpperCase();

    const found = await UserModel.findOne({ username }).lean();
    if (!found || !verifyStoredPassword(found, password)) {
      return res.status(401).json({ error: 'Invalid username or password.' });
    }
    if (requestedRole === 'ADMIN' && found.role !== 'ADMIN') {
      return res.status(403).json({ error: 'This account does not have Administrator access.' });
    }

    const token = await createPersistedSession(found);

    return res.json({
      token,
      user: { username: found.username, fullName: found.fullName, role: found.role }
    });
  } catch (err) {
    console.error('Login error:', err);
    return res.status(500).json({ error: 'Unable to sign in.' });
  }
});

app.post('/api/auth/logout', async (req: Request, res: Response) => {
  try {
    const token = String(req.headers['x-auth-token'] || '').trim();
    if (token) {
      await SessionModel.deleteOne({ token });
    }
    return res.json({ message: 'Logged out.' });
  } catch (err) {
    console.error('Logout error:', err);
    return res.status(500).json({ error: 'Unable to log out.' });
  }
});

app.get('/api/parking/status', requireAuth, (req: Request, res: Response) => {
  const activeAuth = (req as Request & { authUser?: AuthSession }).authUser;
  return res.json(lotManager.getStatus(activeAuth));
});

app.post('/api/parking/park', requireAuth, async (req: Request, res: Response) => {
  try {
    const activeAuth = (req as Request & { authUser?: AuthSession }).authUser;
    const licensePlate = String(req.body?.licensePlate || '').trim().toUpperCase();
    const vehicleType = String(req.body?.vehicleType || 'CAR').trim().toUpperCase();
    const spotId = req.body?.spotId ? String(req.body.spotId).trim().toUpperCase() : undefined;

    const result = await lotManager.parkVehicle({
      licensePlate,
      vehicleType,
      spotId,
      ownerUsername: activeAuth?.username
    });
    return res.status(201).json(result);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unable to park vehicle.';
    return res.status(400).json({ error: message });
  }
});

app.post('/api/parking/exit', requireAuth, async (req: Request, res: Response) => {
  try {
    const activeAuth = (req as Request & { authUser?: AuthSession }).authUser;
    const spotId = req.body?.spotId ? String(req.body.spotId).trim().toUpperCase() : undefined;
    const licensePlate = req.body?.licensePlate
      ? String(req.body.licensePlate).trim().toUpperCase()
      : undefined;
    const simulatedHours =
      req.body?.simulatedHours !== undefined && req.body?.simulatedHours !== ''
        ? Number(req.body.simulatedHours)
        : undefined;

    const result = await lotManager.exitVehicle(
      {
        spotId,
        licensePlate,
        simulatedHours,
        checkedOutBy: activeAuth?.username
      },
      {
        username: activeAuth?.username,
        role: activeAuth?.role
      }
    );
    return res.json(result);
  } catch (err: unknown) {
    const statusCode =
      typeof err === 'object' &&
      err !== null &&
      'statusCode' in err &&
      typeof (err as { statusCode?: unknown }).statusCode === 'number'
        ? (err as { statusCode: number }).statusCode
        : 400;
    const message = err instanceof Error ? err.message : 'Unable to checkout vehicle.';
    return res.status(statusCode).json({ error: message });
  }
});

app.post('/api/admin/spots', requireAuth, requireAdmin, async (req: Request, res: Response) => {
  try {
    const zonePrefix = String(req.body?.zonePrefix || '').trim().toUpperCase();
    const count = Number(req.body?.count);
    const created = await lotManager.addSpots(zonePrefix, count);
    return res.status(201).json({ added: created, spots: lotManager.spots });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unable to add spots.';
    return res.status(400).json({ error: message });
  }
});

app.delete('/api/admin/spots/:spotId', requireAuth, requireAdmin, async (req: Request, res: Response) => {
  try {
    const spotId = String(req.params.spotId || '').trim().toUpperCase();
    await lotManager.removeSpot(spotId);
    return res.json({ message: `Removed spot ${spotId}`, spots: lotManager.spots });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unable to remove spot.';
    return res.status(400).json({ error: message });
  }
});

app.delete(
  '/api/admin/receipts/:receiptId',
  requireAuth,
  requireAdmin,
  async (req: Request, res: Response) => {
    try {
      const receiptId = String(req.params.receiptId || '').trim();
      await lotManager.deleteReceipt(receiptId);
      return res.json({ message: `Deleted receipt ${receiptId}`, receipts: lotManager.receipts });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Unable to delete receipt.';
      return res.status(400).json({ error: message });
    }
  }
);

app.delete('/api/admin/receipts', requireAuth, requireAdmin, async (_req: Request, res: Response) => {
  try {
    const removedCount = await lotManager.clearReceipts();
    return res.json({
      message: `Cleared ${removedCount} receipt(s).`,
      receipts: lotManager.receipts
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unable to clear receipts.';
    return res.status(400).json({ error: message });
  }
});

app.put('/api/admin/rates', requireAuth, requireAdmin, async (req: Request, res: Response) => {
  try {
    const rates = await lotManager.updateRates(req.body || {});
    return res.json({ hourlyRates: rates });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unable to update rates.';
    return res.status(400).json({ error: message });
  }
});

app.post('/api/admin/users', requireAuth, requireAdmin, async (req: Request, res: Response) => {
  try {
    const username = String(req.body?.username || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    const fullName = String(req.body?.fullName || '').trim() || username;
    const roleInput = String(req.body?.role || 'ADMIN').trim().toUpperCase();
    const role: 'CUSTOMER' | 'ADMIN' = roleInput === 'CUSTOMER' ? 'CUSTOMER' : 'ADMIN';

    if (!username || !password) {
      return res.status(400).json({ error: 'Username and password are required.' });
    }
    if (password.length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters.' });
    }

    const existing = await UserModel.findOne({ username }).lean();
    if (existing) {
      return res.status(409).json({ error: 'Username already exists.' });
    }

    const creds = createSaltedHash(password);
    const newUser = await UserModel.create({
      id: `USR-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
      username,
      fullName,
      role,
      ...creds
    });

    return res.status(201).json({
      user: {
        id: newUser.id,
        username: newUser.username,
        fullName: newUser.fullName,
        role: newUser.role
      }
    });
  } catch (err) {
    console.error('Create admin user error:', err);
    return res.status(500).json({ error: 'Unable to create user.' });
  }
});

async function startServer() {
  await connectDB();
  await seedDefaultUsers();
  await lotManager.init();

  app.listen(PORT, () => {
    console.log(`Smart Parking server running on http://localhost:${PORT}`);
    console.log(`Serving frontend from: ${frontendDir}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});