import mongoose, { Document, Schema } from 'mongoose';
import { SpotStatus, VehicleType } from '../services/ParkingLotManager';

export interface IParkingSpotDocument extends Document {
  id: string;
  spotId: string;
  zone: string;
  type: VehicleType | 'STANDARD';
  status: SpotStatus;
  isOccupied: boolean;
  licensePlate?: string;
  vehicleType?: VehicleType;
  ownerUsername?: string;
  entryTime?: string;
}

const ParkingSpotSchema = new Schema<IParkingSpotDocument>({
  id: { type: String, required: true, unique: true, uppercase: true, trim: true },
  spotId: { type: String, required: true, unique: true, uppercase: true, trim: true },
  zone: { type: String, required: true, uppercase: true, trim: true },
  type: {
    type: String,
    enum: ['CAR', 'MOTORCYCLE', 'SUV', 'EV', 'TRUCK', 'STANDARD'],
    required: true,
    default: 'STANDARD'
  },
  status: {
    type: String,
    enum: ['AVAILABLE', 'RESERVED', 'OCCUPIED'],
    required: true,
    default: 'AVAILABLE'
  },
  isOccupied: { type: Boolean, required: true, default: false },
  licensePlate: { type: String, required: false },
  vehicleType: {
    type: String,
    enum: ['CAR', 'MOTORCYCLE', 'SUV', 'EV', 'TRUCK'],
    required: false
  },
  ownerUsername: { type: String, required: false },
  entryTime: { type: String, required: false }
});

export const ParkingSpotModel =
  mongoose.models.ParkingSpot ||
  mongoose.model<IParkingSpotDocument>('ParkingSpot', ParkingSpotSchema);