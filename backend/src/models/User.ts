export type UserRole = 'ADMIN' | 'CUSTOMER';

export abstract class User {
  constructor(
    public readonly id: string,
    public readonly username: string,
    public readonly fullName: string,
    public readonly role: UserRole
  ) {}

  abstract canManageSystem(): boolean;
  abstract canViewAllTransactions(): boolean;
}

export class Admin extends User {
  constructor(id: string, username: string, fullName: string) {
    super(id, username, fullName, 'ADMIN');
  }

  canManageSystem(): boolean {
    return true;
  }

  canViewAllTransactions(): boolean {
    return true;
  }
}

export class Customer extends User {
  constructor(id: string, username: string, fullName: string) {
    super(id, username, fullName, 'CUSTOMER');
  }

  canManageSystem(): boolean {
    return false;
  }

  canViewAllTransactions(): boolean {
    return false;
  }
}