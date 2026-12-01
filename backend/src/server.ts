import express, { Request, Response, NextFunction } from 'express';
import cors from 'cors';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { connectDB } from './db';
import { SessionModel } from './models/SessionModel';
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

interface UserRecord {
  id?: string;
  username: string;
  password?: string;
  salt?: string;
  passwordHash?: string;
  fullName: string;
  role: 'CUSTOMER' | 'ADMIN';
  createdAt?: string;
}

interface AuthSession {
  username: string;
  role: 'CUSTOMER' | 'ADMIN';
}

function createSaltedHash(plainPassword: string): { salt: string; passwordHash: string } {
  const salt = crypto.randomBytes(16).toString('hex');
  const passwordHash = crypto.scryptSync(plainPassword, salt, 64).toString('hex');
  return { salt, passwordHash };
}

function verifyUserPassword(user: UserRecord, plainPassword: string): boolean {
  if (user.passwordHash && user.salt) {
    const derived = crypto.scryptSync(plainPassword, user.salt, 64);
    const stored = Buffer.from(user.passwordHash, 'hex');
    if (derived.length !== stored.length) return false;
    return crypto.timingSafeEqual(derived, stored);
  }
  return typeof user.password === 'string' && user.password === plainPassword;
}

const usersFilePath = path.resolve(__dirname, '../data/users.json');

function loadUsers(): UserRecord[] {
  const adminCreds = createSaltedHash('admin123');
  const paramCreds = createSaltedHash('password123');

  const defaults: UserRecord[] = [
    {
      id: 'USR-ADMIN',
      username: 'admin',
      fullName: 'System Administrator',
      role: 'ADMIN',
      ...adminCreds,
      createdAt: new Date().toISOString()
    },
    {
      id: 'USR-PARAM',
      username: 'param',
      fullName: 'Parambrata Adhikari',
      role: 'CUSTOMER',
      ...paramCreds,
      createdAt: new Date().toISOString()
    }
  ];

  try {
    if (!fs.existsSync(usersFilePath)) {
      fs.mkdirSync(path.dirname(usersFilePath), { recursive: true });
      fs.writeFileSync(usersFilePath, JSON.stringify(defaults, null, 2), 'utf8');
      return defaults;
    }
    const parsed = JSON.parse(fs.readFileSync(usersFilePath, 'utf8'));
    return Array.isArray(parsed) && parsed.length > 0 ? parsed : defaults;
  } catch {
    return defaults;
  }
}

function saveUsers(list: UserRecord[]): void {
  try {
    fs.mkdirSync(path.dirname(usersFilePath), { recursive: true });
    fs.writeFileSync(usersFilePath, JSON.stringify(list, null, 2), 'utf8');
  } catch (err) {
    console.error('Failed to save users:', err);
  }
}

const users: UserRecord[] = loadUsers();

async function createPersistedSession(user: UserRecord, ttlDays = 7): Promise<string> {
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

  const foundUser = users.find(
    (u) => u.id === session.userId || u.username === session.userId
  );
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
    if (users.some((u) => u.username === username)) {
      return res.status(409).json({ error: 'Username already exists.' });
    }

    const creds = createSaltedHash(password);
    const newUser: UserRecord = {
      id: `USR-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
      username,
      fullName,
      role: 'CUSTOMER',
      ...creds,
      createdAt: new Date().toISOString()
    };
    users.push(newUser);
    saveUsers(users);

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

    const found = users.find((u) => u.username === username);
    if (!found || !verifyUserPassword(found, password)) {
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

app.post('/api/parking/park', requireAuth, (req: Request, res: Response) => {
  try {
    const activeAuth = (req as Request & { authUser?: AuthSession }).authUser;
    const licensePlate = String(req.body?.licensePlate || '').trim().toUpperCase();
    const vehicleType = String(req.body?.vehicleType || 'CAR').trim().toUpperCase();
    const spotId = req.body?.spotId ? String(req.body.spotId).trim().toUpperCase() : undefined;

    const result = lotManager.parkVehicle({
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

app.post('/api/parking/exit', requireAuth, (req: Request, res: Response) => {
  try {
    const activeAuth = (req as Request & { authUser?: AuthSession }).authUser;
    const spotId = req.body?.spotId ? String(req.body.spotId).trim().toUpperCase() : undefined;
    const licensePlate = req.body?.licensePlate ? String(req.body.licensePlate).trim().toUpperCase() : undefined;
    const simulatedHours =
      req.body?.simulatedHours !== undefined && req.body?.simulatedHours !== ''
        ? Number(req.body.simulatedHours)
        : undefined;

    const result = lotManager.exitVehicle({
      spotId,
      licensePlate,
      simulatedHours,
      checkedOutBy: activeAuth?.username
    });
    return res.json(result);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unable to checkout vehicle.';
    return res.status(400).json({ error: message });
  }
});

app.post('/api/admin/spots', requireAuth, requireAdmin, (req: Request, res: Response) => {
  try {
    const zonePrefix = String(req.body?.zonePrefix || '').trim().toUpperCase();
    const count = Number(req.body?.count);
    const created = lotManager.addSpots(zonePrefix, count);
    return res.status(201).json({ added: created, spots: lotManager.spots });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unable to add spots.';
    return res.status(400).json({ error: message });
  }
});

app.delete('/api/admin/spots/:spotId', requireAuth, requireAdmin, (req: Request, res: Response) => {
  try {
    const spotId = String(req.params.spotId || '').trim().toUpperCase();
    lotManager.removeSpot(spotId);
    return res.json({ message: `Removed spot ${spotId}`, spots: lotManager.spots });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unable to remove spot.';
    return res.status(400).json({ error: message });
  }
});

app.delete('/api/admin/receipts/:receiptId', requireAuth, requireAdmin, (req: Request, res: Response) => {
  try {
    const receiptId = String(req.params.receiptId || '').trim();
    lotManager.deleteReceipt(receiptId);
    return res.json({ message: `Deleted receipt ${receiptId}`, receipts: lotManager.receipts });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unable to delete receipt.';
    return res.status(400).json({ error: message });
  }
});

app.delete('/api/admin/receipts', requireAuth, requireAdmin, (_req: Request, res: Response) => {
  try {
    const removedCount = lotManager.clearReceipts();
    return res.json({ message: `Cleared ${removedCount} receipt(s).`, receipts: lotManager.receipts });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unable to clear receipts.';
    return res.status(400).json({ error: message });
  }
});

app.put('/api/admin/rates', requireAuth, requireAdmin, (req: Request, res: Response) => {
  try {
    const rates = lotManager.updateRates(req.body || {});
    return res.json({ hourlyRates: rates });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unable to update rates.';
    return res.status(400).json({ error: message });
  }
});

app.post('/api/admin/users', requireAuth, requireAdmin, (req: Request, res: Response) => {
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
  if (users.some((u) => u.username === username)) {
    return res.status(409).json({ error: 'Username already exists.' });
  }

  const creds = createSaltedHash(password);
  const newUser: UserRecord = {
    id: `USR-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
    username,
    fullName,
    role,
    ...creds,
    createdAt: new Date().toISOString()
  };

  users.push(newUser);
  saveUsers(users);

  return res.status(201).json({
    user: {
      id: newUser.id,
      username: newUser.username,
      fullName: newUser.fullName,
      role: newUser.role
    }
  });
});

async function startServer() {
  await connectDB();

  app.listen(PORT, () => {
    console.log(`Smart Parking server running on http://localhost:${PORT}`);
    console.log(`Serving frontend from: ${frontendDir}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});