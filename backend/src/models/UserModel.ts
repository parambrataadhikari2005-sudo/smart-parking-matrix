import mongoose, { Document, Schema } from 'mongoose';

export type StoredUserRole = 'CUSTOMER' | 'ADMIN';

export interface IUserDocument extends Document {
  id: string;
  username: string;
  fullName: string;
  role: StoredUserRole;
  salt: string;
  passwordHash: string;
  createdAt: Date;
}

const UserSchema = new Schema<IUserDocument>({
  id: { type: String, required: true, unique: true },
  username: { type: String, required: true, unique: true, lowercase: true, trim: true, index: true },
  fullName: { type: String, required: true, trim: true },
  role: { type: String, enum: ['CUSTOMER', 'ADMIN'], default: 'CUSTOMER' },
  salt: { type: String, required: true },
  passwordHash: { type: String, required: true },
  createdAt: { type: Date, default: Date.now }
});

export const UserModel =
  mongoose.models.User || mongoose.model<IUserDocument>('User', UserSchema);