import mongoose, { Document, Schema } from 'mongoose';
import { HourlyRates } from '../services/ParkingLotManager';

export interface IRatesConfigDocument extends Document {
  key: string;
  hourlyRates: HourlyRates;
}

const RatesConfigSchema = new Schema<IRatesConfigDocument>({
  key: { type: String, required: true, unique: true, default: 'default' },
  hourlyRates: {
    CAR: { type: Number, required: true, default: 20 },
    MOTORCYCLE: { type: Number, required: true, default: 10 },
    SUV: { type: Number, required: true, default: 30 },
    EV: { type: Number, required: true, default: 15 },
    TRUCK: { type: Number, required: true, default: 100 }
  }
});

export const RatesConfigModel =
  mongoose.models.RatesConfig ||
  mongoose.model<IRatesConfigDocument>('RatesConfig', RatesConfigSchema);