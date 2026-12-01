import mongoose, { Schema, Document } from 'mongoose';

export type VehicleType = 'CAR' | 'MOTORCYCLE' | 'SUV' | 'EV' | 'TRUCK';
export type SpotStatus = 'AVAILABLE' | 'RESERVED' | 'OCCUPIED';

export interface CheckoutActor {
  username?: string;
  role?: 'CUSTOMER' | 'ADMIN' | string;
}

export interface ParkingSpot {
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

export interface ActiveSession {
  id: string;
  licensePlate: string;
  vehicleType: VehicleType;
  spotId: string;
  ownerUsername: string;
  entryTime: string;
}

export interface Receipt {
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

export type HourlyRates = Record<VehicleType, number>;

interface IParkingSpotDoc extends ParkingSpot, Document {}
interface IActiveSessionDoc extends ActiveSession, Document {}
interface IReceiptDoc extends Receipt, Document {}
interface IRateConfigDoc extends Document {
  key: string;
  rates: HourlyRates;
}

const ParkingSpotSchema = new Schema<IParkingSpotDoc>(
  {
    id: { type: String, required: true, unique: true, index: true },
    spotId: { type: String, required: true },
    zone: { type: String, required: true },
    type: { type: String, default: 'STANDARD' },
    status: { type: String, enum: ['AVAILABLE', 'RESERVED', 'OCCUPIED'], default: 'AVAILABLE' },
    isOccupied: { type: Boolean, default: false },
    licensePlate: { type: String },
    vehicleType: { type: String },
    ownerUsername: { type: String },
    entryTime: { type: String }
  },
  { versionKey: false }
);

const ActiveSessionSchema = new Schema<IActiveSessionDoc>(
  {
    id: { type: String, required: true, unique: true, index: true },
    licensePlate: { type: String, required: true, unique: true },
    vehicleType: { type: String, required: true },
    spotId: { type: String, required: true },
    ownerUsername: { type: String, required: true },
    entryTime: { type: String, required: true }
  },
  { versionKey: false }
);

const ReceiptSchema = new Schema<IReceiptDoc>(
  {
    id: { type: String, required: true, unique: true, index: true },
    licensePlate: { type: String, required: true },
    vehicleType: { type: String, required: true },
    spotId: { type: String, required: true },
    ownerUsername: { type: String, required: true },
    checkedOutBy: { type: String, required: true },
    entryTime: { type: String, required: true },
    exitTime: { type: String, required: true },
    hoursBilled: { type: Number, required: true },
    fee: { type: Number, required: true },
    amount: { type: Number, required: true },
    duration: { type: String, required: true },
    breakdown: { type: String, required: true }
  },
  { versionKey: false }
);

const RateConfigSchema = new Schema<IRateConfigDoc>(
  {
    key: { type: String, required: true, unique: true },
    rates: {
      CAR: { type: Number, required: true, default: 40 },
      MOTORCYCLE: { type: Number, required: true, default: 20 },
      SUV: { type: Number, required: true, default: 60 },
      EV: { type: Number, required: true, default: 30 },
      TRUCK: { type: Number, required: true, default: 100 }
    }
  },
  { versionKey: false }
);

const ParkingSpotModel =
  mongoose.models.ParkingSpot || mongoose.model<IParkingSpotDoc>('ParkingSpot', ParkingSpotSchema);
const ActiveSessionModel =
  mongoose.models.ActiveSession ||
  mongoose.model<IActiveSessionDoc>('ActiveSession', ActiveSessionSchema);
const ReceiptModel =
  mongoose.models.Receipt || mongoose.model<IReceiptDoc>('Receipt', ReceiptSchema);
const RateConfigModel =
  mongoose.models.RateConfig ||
  mongoose.model<IRateConfigDoc>('RateConfig', RateConfigSchema);

export class ParkingLotManager {
  public spots: ParkingSpot[] = [];
  public activeSessions: ActiveSession[] = [];
  public receipts: Receipt[] = [];
  public hourlyRates: HourlyRates = {
    CAR: 40,
    MOTORCYCLE: 20,
    SUV: 60,
    EV: 30,
    TRUCK: 100
  };

  public readonly maxSpotsPerZone = 10;
  public readonly truckExtraHourRate = 30;

  private createDefaultSpots(): ParkingSpot[] {
    const defaults: ParkingSpot[] = [];
    for (let i = 1; i <= 8; i++) {
      const id = `A${i}`;
      defaults.push({
        id,
        spotId: id,
        zone: 'A',
        type: 'STANDARD',
        status: 'AVAILABLE',
        isOccupied: false
      });
    }
    return defaults;
  }

  public async init(): Promise<void> {
    if (mongoose.connection.readyState !== 1) {
      throw new Error('MongoDB must be connected before initializing ParkingLotManager.');
    }

    // 1. Load or seed default spots if parkingspots collection is completely empty
    const existingSpots = await ParkingSpotModel.find({}).lean<ParkingSpot[]>();
    if (existingSpots.length === 0) {
      const defaults = this.createDefaultSpots();
      await ParkingSpotModel.insertMany(defaults);
      this.spots = defaults;
    } else {
      this.spots = existingSpots.map((s) => {
        const cleanId = String(s.id || s.spotId).toUpperCase();
        return {
          id: cleanId,
          spotId: cleanId,
          zone: String(s.zone || cleanId[0]).toUpperCase(),
          type: (s.type as VehicleType | 'STANDARD') || 'STANDARD',
          status: (s.status as SpotStatus) || 'AVAILABLE',
          isOccupied: Boolean(s.isOccupied),
          ...(s.licensePlate ? { licensePlate: s.licensePlate } : {}),
          ...(s.vehicleType ? { vehicleType: s.vehicleType } : {}),
          ...(s.ownerUsername ? { ownerUsername: s.ownerUsername } : {}),
          ...(s.entryTime ? { entryTime: s.entryTime } : {})
        };
      });
    }

    // 2. Load active sessions from MongoDB
    const dbSessions = await ActiveSessionModel.find({}).lean<ActiveSession[]>();
    this.activeSessions = dbSessions.map((ses) => ({
      id: ses.id,
      licensePlate: String(ses.licensePlate).toUpperCase(),
      vehicleType: ses.vehicleType,
      spotId: String(ses.spotId).toUpperCase(),
      ownerUsername: ses.ownerUsername,
      entryTime: ses.entryTime
    }));

    // 3. Reconcile spot occupancy against activeSessions in MongoDB
    const sessionBySpot = new Map(this.activeSessions.map((ses) => [ses.spotId, ses]));
    for (const spot of this.spots) {
      const active = sessionBySpot.get(spot.id);
      if (active) {
        spot.status = 'OCCUPIED';
        spot.isOccupied = true;
        spot.licensePlate = active.licensePlate;
        spot.vehicleType = active.vehicleType;
        spot.ownerUsername = active.ownerUsername;
        spot.entryTime = active.entryTime;

        await ParkingSpotModel.updateOne(
          { id: spot.id },
          {
            $set: {
              status: 'OCCUPIED',
              isOccupied: true,
              licensePlate: active.licensePlate,
              vehicleType: active.vehicleType,
              ownerUsername: active.ownerUsername,
              entryTime: active.entryTime
            }
          }
        );
      } else {
        spot.status = 'AVAILABLE';
        spot.isOccupied = false;
        delete spot.licensePlate;
        delete spot.vehicleType;
        delete spot.ownerUsername;
        delete spot.entryTime;

        await ParkingSpotModel.updateOne(
          { id: spot.id },
          {
            $set: { status: 'AVAILABLE', isOccupied: false },
            $unset: {
              licensePlate: '',
              vehicleType: '',
              ownerUsername: '',
              entryTime: ''
            }
          }
        );
      }
    }

    // 4. Load receipts (newest first)
    const dbReceipts = await ReceiptModel.find({}).sort({ exitTime: -1 }).lean<Receipt[]>();
    this.receipts = dbReceipts.map((r) => ({
      id: r.id,
      licensePlate: r.licensePlate,
      vehicleType: r.vehicleType,
      spotId: r.spotId,
      ownerUsername: r.ownerUsername,
      checkedOutBy: r.checkedOutBy,
      entryTime: r.entryTime,
      exitTime: r.exitTime,
      hoursBilled: Number(r.hoursBilled),
      fee: Number(r.fee),
      amount: Number(r.amount ?? r.fee),
      duration: r.duration,
      breakdown: r.breakdown
    }));

    // 5. Load or initialize rates
    const rateDoc = await RateConfigModel.findOne({ key: 'default' }).lean<IRateConfigDoc>();
    if (!rateDoc) {
      await RateConfigModel.create({ key: 'default', rates: this.hourlyRates });
    } else {
      this.hourlyRates = {
        CAR: Number(rateDoc.rates?.CAR ?? 40),
        MOTORCYCLE: Number(rateDoc.rates?.MOTORCYCLE ?? 20),
        SUV: Number(rateDoc.rates?.SUV ?? 60),
        EV: Number(rateDoc.rates?.EV ?? 30),
        TRUCK: Number(rateDoc.rates?.TRUCK ?? 100)
      };
    }
  }

  private normalizeZone(zonePrefix: string): string {
    const clean = String(zonePrefix || '').trim().toUpperCase();
    if (!/^[A-Z]$/.test(clean)) {
      throw new Error('Zone must be a single letter from A to Z.');
    }
    return clean;
  }

  public async addSpots(zonePrefix: string, count: number): Promise<ParkingSpot[]> {
    const zone = this.normalizeZone(zonePrefix);
    const numCount = Number(count);
    if (!Number.isInteger(numCount) || numCount < 1) {
      throw new Error('Spot count must be a positive integer.');
    }

    const existingInZone = this.spots.filter((s) => s.zone === zone);
    const availableSlots = this.maxSpotsPerZone - existingInZone.length;
    if (availableSlots <= 0) {
      throw new Error(`Zone ${zone} has already reached the maximum limit of ${this.maxSpotsPerZone} spots.`);
    }

    const spotsToAdd = Math.min(numCount, availableSlots);
    const usedNumbers = new Set(
      existingInZone
        .map((s) => Number(s.id.slice(zone.length)))
        .filter((n) => Number.isInteger(n) && n > 0)
    );

    const created: ParkingSpot[] = [];
    let nextNum = 1;

    for (let i = 0; i < spotsToAdd; i++) {
      while (usedNumbers.has(nextNum)) {
        nextNum++;
      }
      usedNumbers.add(nextNum);
      const spotId = `${zone}${nextNum}`;
      const spot: ParkingSpot = {
        id: spotId,
        spotId,
        zone,
        type: 'STANDARD',
        status: 'AVAILABLE',
        isOccupied: false
      };
      this.spots.push(spot);
      created.push(spot);
    }

    if (created.length > 0) {
      await ParkingSpotModel.insertMany(created);
    }
    return created;
  }

  public async removeSpot(spotId: string): Promise<void> {
    const targetId = String(spotId || '').trim().toUpperCase();
    const idx = this.spots.findIndex((s) => s.id === targetId);
    if (idx === -1) {
      throw new Error(`Spot ${targetId} not found.`);
    }
    if (this.spots[idx].isOccupied || this.spots[idx].status !== 'AVAILABLE') {
      throw new Error(`Cannot remove occupied or reserved spot ${targetId}.`);
    }
    this.spots.splice(idx, 1);
    await ParkingSpotModel.deleteOne({ id: targetId });
  }

  public async deleteReceipt(receiptId: string): Promise<void> {
    const targetId = String(receiptId || '').trim();
    if (!targetId) {
      throw new Error('Receipt ID is required.');
    }
    const idx = this.receipts.findIndex((r) => r.id === targetId);
    if (idx === -1) {
      throw new Error(`Receipt ${targetId} not found.`);
    }
    this.receipts.splice(idx, 1);
    await ReceiptModel.deleteOne({ id: targetId });
  }

  public async clearReceipts(): Promise<number> {
    const count = this.receipts.length;
    this.receipts = [];
    await ReceiptModel.deleteMany({});
    return count;
  }

  public async updateRates(partialRates: Partial<Record<string, unknown>>): Promise<HourlyRates> {
    const keys: VehicleType[] = ['CAR', 'MOTORCYCLE', 'SUV', 'EV', 'TRUCK'];
    for (const key of keys) {
      const rawVal = partialRates[key] ?? partialRates[key.toLowerCase()];
      if (rawVal !== undefined && rawVal !== null && rawVal !== '') {
        const numeric = Number(rawVal);
        if (Number.isNaN(numeric) || numeric < 0) {
          throw new Error(`Invalid rate for ${key}.`);
        }
        this.hourlyRates[key] = numeric;
      }
    }

    await RateConfigModel.updateOne(
      { key: 'default' },
      { $set: { key: 'default', rates: this.hourlyRates } },
      { upsert: true }
    );
    return this.hourlyRates;
  }

  public async parkVehicle(params: {
    licensePlate: string;
    vehicleType?: string;
    spotId?: string;
    ownerUsername?: string;
  }): Promise<{ session: ActiveSession; spot: ParkingSpot }> {
    const plate = String(params.licensePlate || '').trim().toUpperCase();
    if (!plate) {
      throw new Error('License plate is required.');
    }

    const alreadyParked = this.activeSessions.some((s) => s.licensePlate === plate);
    if (alreadyParked) {
      throw new Error(`Vehicle ${plate} is already parked.`);
    }

    const normalizedType = String(params.vehicleType || 'CAR').trim().toUpperCase() as VehicleType;
    const validTypes: VehicleType[] = ['CAR', 'MOTORCYCLE', 'SUV', 'EV', 'TRUCK'];
    const vehicleType: VehicleType = validTypes.includes(normalizedType) ? normalizedType : 'CAR';

    let spot: ParkingSpot | undefined;
    if (params.spotId) {
      const requestedId = String(params.spotId).trim().toUpperCase();
      spot = this.spots.find((s) => s.id === requestedId);
      if (!spot) {
        throw new Error(`Spot ${requestedId} does not exist.`);
      }
      if (spot.isOccupied || spot.status !== 'AVAILABLE') {
        throw new Error(`Spot ${requestedId} is not available.`);
      }
    } else {
      spot = this.spots.find((s) => !s.isOccupied && s.status === 'AVAILABLE');
      if (!spot) {
        throw new Error('No available parking spots.');
      }
    }

    const nowIso = new Date().toISOString();
    const ownerUsername = params.ownerUsername || 'guest';

    spot.status = 'OCCUPIED';
    spot.isOccupied = true;
    spot.licensePlate = plate;
    spot.vehicleType = vehicleType;
    spot.ownerUsername = ownerUsername;
    spot.entryTime = nowIso;

    const session: ActiveSession = {
      id: `SES-${Date.now()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
      licensePlate: plate,
      vehicleType,
      spotId: spot.id,
      ownerUsername,
      entryTime: nowIso
    };

    await ActiveSessionModel.create(session);
    await ParkingSpotModel.updateOne(
      { id: spot.id },
      {
        $set: {
          status: 'OCCUPIED',
          isOccupied: true,
          licensePlate: plate,
          vehicleType,
          ownerUsername,
          entryTime: nowIso
        }
      }
    );

    this.activeSessions.push(session);
    return { session, spot };
  }

  public calculateFee(
    vehicleType: VehicleType,
    entryTimeIso: string,
    exitTimeIso: string,
    simulatedHours?: number
  ): { hoursBilled: number; fee: number; breakdown: string } {
    let rawHours: number;
    if (typeof simulatedHours === 'number' && !Number.isNaN(simulatedHours) && simulatedHours > 0) {
      rawHours = simulatedHours;
    } else {
      const startMs = new Date(entryTimeIso).getTime();
      const endMs = new Date(exitTimeIso).getTime();
      rawHours = Math.max(0, endMs - startMs) / (1000 * 60 * 60);
    }

    const hoursBilled = Math.max(1, Math.ceil(rawHours));

    if (vehicleType === 'TRUCK') {
      const firstHourRate = Number(this.hourlyRates.TRUCK ?? 100);
      const extraRate = Number(this.truckExtraHourRate ?? 30);
      const fee =
        hoursBilled <= 1
          ? firstHourRate
          : firstHourRate + (hoursBilled - 1) * extraRate;

      return {
        hoursBilled,
        fee: Number(fee.toFixed(2)),
        breakdown:
          hoursBilled <= 1
            ? `1st hr @ ${firstHourRate}`
            : `1st hr @ ${firstHourRate} + ${hoursBilled - 1} hr(s) @ ${extraRate}`
      };
    }

    const rate = Number(this.hourlyRates[vehicleType] ?? 40);
    const fee = Number((hoursBilled * rate).toFixed(2));
    return {
      hoursBilled,
      fee,
      breakdown: `${hoursBilled} hr(s) @ ${rate}/hr`
    };
  }

  public async exitVehicle(
    params: {
      spotId?: string;
      licensePlate?: string;
      simulatedHours?: number;
      checkedOutBy?: string;
    },
    actor?: CheckoutActor
  ): Promise<{ receipt: Receipt }> {
    const targetSpotId = String(params.spotId || '').trim().toUpperCase();
    const targetPlate = String(params.licensePlate || '').trim().toUpperCase();

    const sessionIndex = this.activeSessions.findIndex((s) => {
      if (targetSpotId && targetSpotId !== '-' && s.spotId === targetSpotId) return true;
      if (targetPlate && s.licensePlate === targetPlate) return true;
      return false;
    });

    if (sessionIndex === -1) {
      throw new Error('Active parking session not found for checkout.');
    }

    const targetSession = this.activeSessions[sessionIndex];
    const actorUsername = String(actor?.username || params.checkedOutBy || '').trim().toLowerCase();
    const actorRole = String(actor?.role || '').trim().toUpperCase();
    const isAdmin = actorRole === 'ADMIN';
    const isOwner =
      Boolean(actorUsername) &&
      Boolean(targetSession.ownerUsername) &&
      targetSession.ownerUsername.trim().toLowerCase() === actorUsername;

    if (!isAdmin && !isOwner) {
      const err: any = new Error('Forbidden: You can only check out your own parked vehicle.');
      err.statusCode = 403;
      throw err;
    }

    const [session] = this.activeSessions.splice(sessionIndex, 1);
    const spot = this.spots.find((s) => s.id === session.spotId);
    if (spot) {
      spot.status = 'AVAILABLE';
      spot.isOccupied = false;
      delete spot.licensePlate;
      delete spot.vehicleType;
      delete spot.ownerUsername;
      delete spot.entryTime;
    }

    const exitTime = new Date().toISOString();
    const calc = this.calculateFee(
      session.vehicleType,
      session.entryTime,
      exitTime,
      params.simulatedHours
    );

    const receipt: Receipt = {
      id: `RCP-${Date.now()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
      licensePlate: session.licensePlate,
      vehicleType: session.vehicleType,
      spotId: session.spotId,
      ownerUsername: session.ownerUsername,
      checkedOutBy: actor?.username || params.checkedOutBy || session.ownerUsername || 'guest',
      entryTime: session.entryTime,
      exitTime,
      hoursBilled: calc.hoursBilled,
      fee: calc.fee,
      amount: calc.fee,
      duration: `${calc.hoursBilled} hr(s)`,
      breakdown: calc.breakdown
    };

    await ActiveSessionModel.deleteOne({ id: session.id });
    await ParkingSpotModel.updateOne(
      { id: session.spotId },
      {
        $set: { status: 'AVAILABLE', isOccupied: false },
        $unset: {
          licensePlate: '',
          vehicleType: '',
          ownerUsername: '',
          entryTime: ''
        }
      }
    );
    await ReceiptModel.create(receipt);

    this.receipts.unshift(receipt);
    return { receipt };
  }

  public getStatus(forUser?: { username: string; role: 'CUSTOMER' | 'ADMIN' }) {
    const revenue = Number(
      this.receipts.reduce((sum, r) => sum + Number(r.fee ?? r.amount ?? 0), 0).toFixed(2)
    );

    const visibleReceipts =
      forUser?.role === 'ADMIN' || !forUser?.username
        ? this.receipts
        : this.receipts.filter(
            (r) => r.ownerUsername === forUser.username || r.checkedOutBy === forUser.username
          );

    return {
      spots: this.spots,
      activeSessions: this.activeSessions,
      receipts: visibleReceipts,
      allReceiptsCount: this.receipts.length,
      hourlyRates: this.hourlyRates,
      revenue
    };
  }
}