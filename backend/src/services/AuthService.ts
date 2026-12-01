import crypto from 'crypto';
import { UserModel } from '../models/UserModel';
import { Admin, Customer, User, UserRole } from '../models/User';

export class AuthService {
  private activeSessions: Map<string, User> = new Map();

  public async init(): Promise<void> {
    const adminCount = await UserModel.countDocuments({ role: 'ADMIN' });
    if (adminCount === 0) {
      await this.createAccount('admin', 'admin123', 'System Administrator', 'ADMIN');
    }
  }

  private hashPassword(password: string, salt: string): string {
    return crypto.scryptSync(password, salt, 64).toString('hex');
  }

  private verifyPassword(password: string, salt: string, storedHash: string): boolean {
    const derived = crypto.scryptSync(password, salt, 64);
    const original = Buffer.from(storedHash, 'hex');
    return derived.length === original.length && crypto.timingSafeEqual(derived, original);
  }

  private instantiateUser(rec: {
    id: string;
    username: string;
    fullName: string;
    role: UserRole;
  }): User {
    return rec.role === 'ADMIN'
      ? new Admin(rec.id, rec.username, rec.fullName)
      : new Customer(rec.id, rec.username, rec.fullName);
  }

  public async createAccount(
    username: string,
    password: string,
    fullName: string,
    role: UserRole
  ): Promise<User> {
    const normalized = String(username || '').trim().toLowerCase();
    if (!/^[a-z0-9_]{3,20}$/.test(normalized)) {
      throw new Error('Username must be 3–20 characters (letters, numbers, or underscores).');
    }
    if (!password || password.length < 6) {
      throw new Error('Password must be at least 6 characters long.');
    }

    const existing = await UserModel.findOne({ username: normalized }).lean();
    if (existing) {
      throw new Error(`Username "${normalized}" is already registered.`);
    }

    const salt = crypto.randomBytes(16).toString('hex');
    const record = {
      id: `USR-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
      username: normalized,
      fullName: String(fullName || '').trim() || normalized,
      role,
      salt,
      passwordHash: this.hashPassword(password, salt),
      createdAt: new Date().toISOString()
    };

    await UserModel.create(record);
    return this.instantiateUser(record);
  }

  public async registerCustomer(username: string, password: string, fullName: string) {
    if (!fullName || fullName.trim().length < 2) {
      throw new Error('Please enter your full name.');
    }
    const customer = await this.createAccount(username, password, fullName, 'CUSTOMER');
    return this.createSession(customer);
  }

  public async login(username: string, password: string, expectedRole?: UserRole) {
    const normalized = String(username || '').trim().toLowerCase();
    const record = await UserModel.findOne({ username: normalized }).lean();

    if (!record || !this.verifyPassword(password, record.salt, record.passwordHash)) {
      throw new Error('Invalid username or password.');
    }

    if (expectedRole && record.role !== expectedRole) {
      throw new Error(`This account is registered as ${record.role}, not ${expectedRole}.`);
    }

    const user = this.instantiateUser({
      id: record.id,
      username: record.username,
      fullName: record.fullName,
      role: record.role
    });
    return this.createSession(user);
  }

  private createSession(user: User) {
    const token = crypto.randomBytes(24).toString('hex');
    this.activeSessions.set(token, user);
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

  public getUserByToken(token?: string): User | null {
    if (!token) return null;
    return this.activeSessions.get(token) || null;
  }

  public logout(token?: string): void {
    if (token) this.activeSessions.delete(token);
  }
}