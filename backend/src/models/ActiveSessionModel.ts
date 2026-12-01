import mongoose, { Document, Schema } from 'mongoose';
import { VehicleType } from '../services/ParkingLotManager';

export interface IActiveSessionDocument extends Document {
  id: string;
  licensePlate: string;
  vehicleType: VehicleType;
  spotId: string;
  ownerUsername: string;
  entryTime: string;
}

const ActiveSessionSchema = new Schema<IActiveSessionDocument>({
  id: { type: String, required: true, unique: true },
  licensePlate: { type: String, required: true, uppercase: true, trim: true },
  vehicleType: {
    type: String,
    enum: ['CAR', 'MOTORCYCLE', 'SUV', 'EV', 'TRUCK'],
    required: true
  },
  spotId: { type: String, required: true, uppercase: true, trim: true },
  ownerUsername: { type: String, required: true, default: 'guest' },
  entryTime: { type: String, required: true }
});

export const ActiveSessionModel =
  mongoose.models.ActiveSession ||
  mongoose.model<IActiveSessionDocument>('ActiveSession', ActiveSessionSchema);