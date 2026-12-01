import mongoose, { Document, Schema } from 'mongoose';

export interface ISessionDocument extends Document {
  token: string;
  userId: string;
  expiresAt: Date;
}

const SessionSchema = new Schema<ISessionDocument>({
  token: { type: String, required: true, unique: true, index: true },
  userId: { type: String, required: true },
  expiresAt: { type: Date, required: true, expires: 0 } // TTL auto-deletes expired sessions
});

export const SessionModel =
  mongoose.models.Session || mongoose.model<ISessionDocument>('Session', SessionSchema);