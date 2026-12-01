import express, { Request, Response, NextFunction } from 'express';
import cors from 'cors';
import fs from 'fs';
import path from 'path';
import { ParkingLotManager } from './services/ParkingLotManager';
import { AuthService } from './services/AuthService';
import { connectDB } from './db';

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
const authService = new AuthService();

interface AuthSession {
  username: string;
  role: 'CUSTOMER' | 'ADMIN';
}

function getAuthSession(req: Request): AuthSession | undefined {
  const token = String(req.headers['x-auth-token'] || '');
  const user = authService.getUserByToken(token);
  if (!user) return undefined;
  return { username: user.username, role: user.role };
}

function requireAuth(req: Request, res: Response, next: NextFunction) {
  const activeAuth = getAuthSession(req);
  if (!activeAuth) {
    return res.status(401).json({ error: 'Unauthorized. Please sign in.' });
  }
  (req as Request & { authUser?: AuthSession }).authUser = activeAuth;
  next();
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

    const session = await authService.registerCustomer(username, password, fullName);
    return res.status(201).json(session);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unable to register user.';
    const status = message.includes('already registered') ? 409 : 400;
    return res.status(status).json({ error: message });
  }
});

app.post('/api/auth/login', async (req: Request, res: Response) => {
  try {
    const username = String(req.body?.username || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    const requestedRoleRaw = String(req.body?.role || '').trim().toUpperCase();
    const expectedRole =
      requestedRoleRaw === 'ADMIN' || requestedRoleRaw === 'CUSTOMER'
        ? requestedRoleRaw
        : undefined;

    const session = await authService.login(username, password, expectedRole);
    return res.json(session);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Invalid username or password.';
    const status = message.includes('registered as') ? 403 : 401;
    return res.status(status).json({ error: message });
  }
});

app.post('/api/auth/logout', (req: Request, res: Response) => {
  const token = String(req.headers['x-auth-token'] || '');
  authService.logout(token);
  return res.json({ message: 'Logged out.' });
});

app.get('/api/parking/status', requireAuth, async (req: Request, res: Response) => {
  try {
    const activeAuth = (req as Request & { authUser?: AuthSession }).authUser;
    const statusData = await lotManager.getStatus(activeAuth);
    return res.json(statusData);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unable to fetch parking status.';
    return res.status(500).json({ error: message });
  }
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

    const result = await lotManager.exitVehicle({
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

app.post('/api/admin/spots', requireAuth, requireAdmin, async (req: Request, res: Response) => {
  try {
    const zonePrefix = String(req.body?.zonePrefix || '').trim().toUpperCase();
    const count = Number(req.body?.count);
    const created = await lotManager.addSpots(zonePrefix, count);
    const spots = await lotManager.getAllSpots();
    return res.status(201).json({ added: created, spots });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unable to add spots.';
    return res.status(400).json({ error: message });
  }
});

app.delete(
  '/api/admin/spots/:spotId',
  requireAuth,
  requireAdmin,
  async (req: Request, res: Response) => {
    try {
      const spotId = String(req.params.spotId || '').trim().toUpperCase();
      await lotManager.removeSpot(spotId);
      const spots = await lotManager.getAllSpots();
      return res.json({ message: `Removed spot ${spotId}`, spots });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Unable to remove spot.';
      return res.status(400).json({ error: message });
    }
  }
);

app.delete(
  '/api/admin/receipts/:receiptId',
  requireAuth,
  requireAdmin,
  async (req: Request, res: Response) => {
    try {
      const receiptId = String(req.params.receiptId || '').trim();
      await lotManager.deleteReceipt(receiptId);
      const receipts = await lotManager.getAllReceipts();
      return res.json({ message: `Deleted receipt ${receiptId}`, receipts });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Unable to delete receipt.';
      return res.status(400).json({ error: message });
    }
  }
);

app.delete(
  '/api/admin/receipts',
  requireAuth,
  requireAdmin,
  async (_req: Request, res: Response) => {
    try {
      const removedCount = await lotManager.clearReceipts();
      const receipts = await lotManager.getAllReceipts();
      return res.json({ message: `Cleared ${removedCount} receipt(s).`, receipts });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Unable to clear receipts.';
      return res.status(400).json({ error: message });
    }
  }
);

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
    const role = roleInput === 'CUSTOMER' ? 'CUSTOMER' : 'ADMIN';

    const createdUser = await authService.createAccount(username, password, fullName, role);
    return res.status(201).json({
      user: {
        id: createdUser.id,
        username: createdUser.username,
        fullName: createdUser.fullName,
        role: createdUser.role
      }
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unable to create user.';
    const status = message.includes('already registered') ? 409 : 400;
    return res.status(status).json({ error: message });
  }
});

async function startServer() {
  try {
    await connectDB();
    await lotManager.init();
    await authService.init();
    app.listen(PORT, () => {
      console.log(`Smart Parking server running on http://localhost:${PORT}`);
      console.log(`Serving frontend from: ${frontendDir}`);
    });
  } catch (err) {
    console.error('Failed to start server:', err);
    process.exit(1);
  }
}

startServer();