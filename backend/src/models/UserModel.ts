import mongoose, { Document, Schema } from 'mongoose';
import { UserRole } from './User';

export interface IUserDocument extends Document {
  id: string;
  username: string;
  fullName: string;
  role: UserRole;
  salt: string;
  passwordHash: string;
  createdAt: string;
}

const UserSchema = new Schema<IUserDocument>({
  id: { type: String, required: true, unique: true },
  username: { type: String, required: true, unique: true, lowercase: true, trim: true },
  fullName: { type: String, required: true, trim: true },
  role: { type: String, enum: ['ADMIN', 'CUSTOMER'], required: true, default: 'CUSTOMER' },
  salt: { type: String, required: true },
  passwordHash: { type: String, required: true },
  createdAt: { type: String, required: true }
});

export const UserModel =
  mongoose.models.User || mongoose.model<IUserDocument>('User', UserSchema);