import mongoose, { Document, Schema } from 'mongoose';
import { VehicleType } from '../services/ParkingLotManager';

export interface IReceiptDocument extends Document {
  id: string;
  licensePlate: string;
  vehicleType: VehicleType;
  spotId: string;
  ownerUsername: string;
  checkedOutBy: string;
  entryTime: string;
  exitTime: string;
  hoursBilled: number;
  fee: number;
  amount: number;
  duration: string;
  breakdown: string;
}

const ReceiptSchema = new Schema<IReceiptDocument>({
  id: { type: String, required: true, unique: true },
  licensePlate: { type: String, required: true, uppercase: true, trim: true },
  vehicleType: {
    type: String,
    enum: ['CAR', 'MOTORCYCLE', 'SUV', 'EV', 'TRUCK'],
    required: true
  },
  spotId: { type: String, required: true, uppercase: true, trim: true },
  ownerUsername: { type: String, required: true, default: 'guest' },
  checkedOutBy: { type: String, required: true, default: 'guest' },
  entryTime: { type: String, required: true },
  exitTime: { type: String, required: true },
  hoursBilled: { type: Number, required: true },
  fee: { type: Number, required: true },
  amount: { type: Number, required: true },
  duration: { type: String, required: true },
  breakdown: { type: String, required: true }
});

export const ReceiptModel =
  mongoose.models.Receipt ||
  mongoose.model<IReceiptDocument>('Receipt', ReceiptSchema);