import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { Admin, Customer, User, UserRole } from '../models/User';
import { SessionModel } from '../models/SessionModel';

interface PersistedUserRecord {
  id: string;
  username: string;
  fullName: string;
  role: UserRole;
  salt: string;
  passwordHash: string;
  createdAt: string;
}

export class AuthService {
  private readonly dataDir = path.join(__dirname, '../../data');
  private readonly usersFile = path.join(this.dataDir, 'users.json');
  private accounts: Map<string, PersistedUserRecord> = new Map();

  constructor() {
    this.ensureStorage();
    this.loadAccounts();

    if (!Array.from(this.accounts.values()).some(acc => acc.role === 'ADMIN')) {
      this.createAccount('admin', 'admin123', 'System Administrator', 'ADMIN');
    }
  }

  private ensureStorage(): void {
    if (!fs.existsSync(this.dataDir)) {
      fs.mkdirSync(this.dataDir, { recursive: true });
    }
    if (!fs.existsSync(this.usersFile)) {
      fs.writeFileSync(this.usersFile, JSON.stringify([], null, 2), 'utf-8');
    }
  }

  private loadAccounts(): void {
    const raw = fs.readFileSync(this.usersFile, 'utf-8');
    const records: PersistedUserRecord[] = JSON.parse(raw);
    this.accounts.clear();
    for (const rec of records) {
      this.accounts.set(rec.username, rec);
    }
  }

  private saveAccounts(): void {
    const list = Array.from(this.accounts.values());
    fs.writeFileSync(this.usersFile, JSON.stringify(list, null, 2), 'utf-8');
  }

  private hashPassword(password: string, salt: string): string {
    return crypto.scryptSync(password, salt, 64).toString('hex');
  }

  private verifyPassword(password: string, salt: string, storedHash: string): boolean {
    const derived = crypto.scryptSync(password, salt, 64);
    const original = Buffer.from(storedHash, 'hex');
    return derived.length === original.length && crypto.timingSafeEqual(derived, original);
  }

  private instantiateUser(rec: PersistedUserRecord): User {
    return rec.role === 'ADMIN'
      ? new Admin(rec.id, rec.username, rec.fullName)
      : new Customer(rec.id, rec.username, rec.fullName);
  }

  private createAccount(username: string, password: string, fullName: string, role: UserRole): User {
    const normalized = username.trim().toLowerCase();
    if (!/^[a-z0-9_]{3,20}$/.test(normalized)) {
      throw new Error('Username must be 3–20 characters (letters, numbers, or underscores).');
    }
    if (!password || password.length < 6) {
      throw new Error('Password must be at least 6 characters long.');
    }
    if (this.accounts.has(normalized)) {
      throw new Error(`Username "${normalized}" is already registered.`);
    }

    const salt = crypto.randomBytes(16).toString('hex');
    const record: PersistedUserRecord = {
      id: `USR-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
      username: normalized,
      fullName: fullName.trim() || normalized,
      role,
      salt,
      passwordHash: this.hashPassword(password, salt),
      createdAt: new Date().toISOString()
    };

    this.accounts.set(normalized, record);
    this.saveAccounts();
    return this.instantiateUser(record);
  }

  public async registerCustomer(username: string, password: string, fullName: string) {
    if (!fullName || fullName.trim().length < 2) {
      throw new Error('Please enter your full name.');
    }
    const customer = this.createAccount(username, password, fullName, 'CUSTOMER');
    return await this.createSession(customer);
  }

  public async login(username: string, password: string, expectedRole?: UserRole) {
    const normalized = username.trim().toLowerCase();
    const record = this.accounts.get(normalized);

    if (!record || !this.verifyPassword(password, record.salt, record.passwordHash)) {
      throw new Error('Invalid username or password.');
    }

    if (expectedRole && record.role !== expectedRole) {
      throw new Error(`This account is registered as ${record.role}, not ${expectedRole}.`);
    }

    const user = this.instantiateUser(record);
    return await this.createSession(user);
  }

  private async createSession(user: User, ttlDays = 7) {
    const token = crypto.randomBytes(24).toString('hex');
    const expiresAt = new Date(Date.now() + ttlDays * 24 * 60 * 60 * 1000);

    await SessionModel.create({
      token,
      userId: user.id,
      expiresAt
    });

    return {
      token,
      user: {
        id: user.id,
        username: user.username,
        fullName: user.fullName,
        role: user.role
      }
    };
  }

  public async getUserByToken(token?: string): Promise<User | null> {
    if (!token) return null;
    const session = await SessionModel.findOne({
      token,
      expiresAt: { $gt: new Date() }
    }).lean();

    if (!session) return null;

    const rec = Array.from(this.accounts.values()).find(a => a.id === session.userId);
    return rec ? this.instantiateUser(rec) : null;
  }

  public async logout(token?: string): Promise<void> {
    if (token) {
      await SessionModel.deleteOne({ token });
    }
  }
}