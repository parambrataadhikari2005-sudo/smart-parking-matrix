import { ActiveSessionModel } from '../models/ActiveSessionModel';
import { ParkingSpotModel } from '../models/ParkingSpotModel';
import { RatesConfigModel } from '../models/RatesConfigModel';
import { ReceiptModel } from '../models/ReceiptModel';

export type VehicleType = 'CAR' | 'MOTORCYCLE' | 'SUV' | 'EV' | 'TRUCK';
export type SpotStatus = 'AVAILABLE' | 'RESERVED' | 'OCCUPIED';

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

const DEFAULT_HOURLY_RATES: HourlyRates = {
  CAR: 20,
  MOTORCYCLE: 10,
  SUV: 30,
  EV: 15,
  TRUCK: 100
};

export class ParkingLotManager {
  public hourlyRates: HourlyRates = { ...DEFAULT_HOURLY_RATES };
  public readonly maxSpotsPerZone = 10;
  public readonly truckExtraHourRate = 30;

  private toSpot(doc: Record<string, unknown>): ParkingSpot {
    const id = String(doc.id || doc.spotId || '').toUpperCase();
    const zone = String(doc.zone || id[0] || 'A').toUpperCase();
    const spot: ParkingSpot = {
      id,
      spotId: id,
      zone,
      type: (doc.type as VehicleType | 'STANDARD') || 'STANDARD',
      status: (doc.status as SpotStatus) || 'AVAILABLE',
      isOccupied: Boolean(doc.isOccupied)
    };

    if (doc.licensePlate) spot.licensePlate = String(doc.licensePlate);
    if (doc.vehicleType) spot.vehicleType = doc.vehicleType as VehicleType;
    if (doc.ownerUsername) spot.ownerUsername = String(doc.ownerUsername);
    if (doc.entryTime) spot.entryTime = String(doc.entryTime);

    return spot;
  }

  private toSession(doc: Record<string, unknown>): ActiveSession {
    return {
      id: String(doc.id),
      licensePlate: String(doc.licensePlate).toUpperCase(),
      vehicleType: doc.vehicleType as VehicleType,
      spotId: String(doc.spotId).toUpperCase(),
      ownerUsername: String(doc.ownerUsername || 'guest'),
      entryTime: String(doc.entryTime)
    };
  }

  private toReceipt(doc: Record<string, unknown>): Receipt {
    return {
      id: String(doc.id),
      licensePlate: String(doc.licensePlate).toUpperCase(),
      vehicleType: doc.vehicleType as VehicleType,
      spotId: String(doc.spotId).toUpperCase(),
      ownerUsername: String(doc.ownerUsername || 'guest'),
      checkedOutBy: String(doc.checkedOutBy || doc.ownerUsername || 'guest'),
      entryTime: String(doc.entryTime),
      exitTime: String(doc.exitTime),
      hoursBilled: Number(doc.hoursBilled),
      fee: Number(doc.fee),
      amount: Number(doc.amount ?? doc.fee),
      duration: String(doc.duration),
      breakdown: String(doc.breakdown)
    };
  }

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
    let ratesDoc = await RatesConfigModel.findOne({ key: 'default' }).lean();
    if (!ratesDoc) {
      await RatesConfigModel.create({
        key: 'default',
        hourlyRates: { ...DEFAULT_HOURLY_RATES }
      });
      this.hourlyRates = { ...DEFAULT_HOURLY_RATES };
    } else {
      this.hourlyRates = {
        CAR: Number(ratesDoc.hourlyRates?.CAR ?? DEFAULT_HOURLY_RATES.CAR),
        MOTORCYCLE: Number(ratesDoc.hourlyRates?.MOTORCYCLE ?? DEFAULT_HOURLY_RATES.MOTORCYCLE),
        SUV: Number(ratesDoc.hourlyRates?.SUV ?? DEFAULT_HOURLY_RATES.SUV),
        EV: Number(ratesDoc.hourlyRates?.EV ?? DEFAULT_HOURLY_RATES.EV),
        TRUCK: Number(ratesDoc.hourlyRates?.TRUCK ?? DEFAULT_HOURLY_RATES.TRUCK)
      };
    }

    const spotCount = await ParkingSpotModel.countDocuments();
    if (spotCount === 0) {
      await ParkingSpotModel.insertMany(this.createDefaultSpots());
    }

    // Sync spot occupancy with activeSessions so they never drift
    const sessionDocs = await ActiveSessionModel.find().lean();
    const sessionBySpot = new Map(
      sessionDocs.map((s) => [String(s.spotId).toUpperCase(), this.toSession(s)])
    );

    const spotDocs = await ParkingSpotModel.find().lean();
    for (const rawSpot of spotDocs) {
      const spotId = String(rawSpot.id || rawSpot.spotId || '').toUpperCase();
      const active = sessionBySpot.get(spotId);
      if (active) {
        await ParkingSpotModel.updateOne(
          { id: spotId },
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
        await ParkingSpotModel.updateOne(
          { id: spotId },
          {
            $set: {
              status: 'AVAILABLE',
              isOccupied: false
            },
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
  }

  private normalizeZone(zonePrefix: string): string {
    const clean = String(zonePrefix || '').trim().toUpperCase();
    if (!/^[A-Z]$/.test(clean)) {
      throw new Error('Zone must be a single letter from A to Z.');
    }
    return clean;
  }

  public async getAllSpots(): Promise<ParkingSpot[]> {
    const docs = await ParkingSpotModel.find().sort({ id: 1 }).lean();
    return docs.map((d) => this.toSpot(d));
  }

  public async getAllReceipts(): Promise<Receipt[]> {
    const docs = await ReceiptModel.find().sort({ exitTime: -1 }).lean();
    return docs.map((d) => this.toReceipt(d));
  }

  public async addSpots(zonePrefix: string, count: number): Promise<ParkingSpot[]> {
    const zone = this.normalizeZone(zonePrefix);
    const numCount = Number(count);
    if (!Number.isInteger(numCount) || numCount < 1) {
      throw new Error('Spot count must be a positive integer.');
    }

    const existingInZone = await ParkingSpotModel.find({ zone }).lean();
    const availableSlots = this.maxSpotsPerZone - existingInZone.length;
    if (availableSlots <= 0) {
      throw new Error(`Zone ${zone} has already reached the maximum limit of ${this.maxSpotsPerZone} spots.`);
    }

    const spotsToAdd = Math.min(numCount, availableSlots);
    const usedNumbers = new Set(
      existingInZone
        .map((s) => Number(String(s.id).slice(zone.length)))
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
      created.push(spot);
    }

    await ParkingSpotModel.insertMany(created);
    return created;
  }

  public async removeSpot(spotId: string): Promise<void> {
    const targetId = String(spotId || '').trim().toUpperCase();
    const spot = await ParkingSpotModel.findOne({ id: targetId }).lean();
    if (!spot) {
      throw new Error(`Spot ${targetId} not found.`);
    }
    if (spot.isOccupied || spot.status !== 'AVAILABLE') {
      throw new Error(`Cannot remove occupied or reserved spot ${targetId}.`);
    }
    await ParkingSpotModel.deleteOne({ id: targetId });
  }

  public async deleteReceipt(receiptId: string): Promise<void> {
    const targetId = String(receiptId || '').trim();
    if (!targetId) {
      throw new Error('Receipt ID is required.');
    }
    const res = await ReceiptModel.deleteOne({ id: targetId });
    if (res.deletedCount === 0) {
      throw new Error(`Receipt ${targetId} not found.`);
    }
  }

  public async clearReceipts(): Promise<number> {
    const res = await ReceiptModel.deleteMany({});
    return res.deletedCount ?? 0;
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

    await RatesConfigModel.findOneAndUpdate(
      { key: 'default' },
      { $set: { hourlyRates: { ...this.hourlyRates } } },
      { upsert: true, new: true }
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

    const alreadyParked = await ActiveSessionModel.findOne({ licensePlate: plate }).lean();
    if (alreadyParked) {
      throw new Error(`Vehicle ${plate} is already parked.`);
    }

    const normalizedType = String(params.vehicleType || 'CAR').trim().toUpperCase() as VehicleType;
    const validTypes: VehicleType[] = ['CAR', 'MOTORCYCLE', 'SUV', 'EV', 'TRUCK'];
    const vehicleType: VehicleType = validTypes.includes(normalizedType) ? normalizedType : 'CAR';

    let spotDoc;
    if (params.spotId) {
      const requestedId = String(params.spotId).trim().toUpperCase();
      spotDoc = await ParkingSpotModel.findOne({ id: requestedId }).lean();
      if (!spotDoc) {
        throw new Error(`Spot ${requestedId} does not exist.`);
      }
      if (spotDoc.isOccupied || spotDoc.status !== 'AVAILABLE') {
        throw new Error(`Spot ${requestedId} is not available.`);
      }
    } else {
      spotDoc = await ParkingSpotModel.findOne({
        isOccupied: false,
        status: 'AVAILABLE'
      })
        .sort({ id: 1 })
        .lean();
      if (!spotDoc) {
        throw new Error('No available parking spots.');
      }
    }

    const targetSpotId = String(spotDoc.id).toUpperCase();
    const nowIso = new Date().toISOString();
    const ownerUsername = params.ownerUsername || 'guest';

    const updatedSpotDoc = await ParkingSpotModel.findOneAndUpdate(
      { id: targetSpotId, isOccupied: false, status: 'AVAILABLE' },
      {
        $set: {
          status: 'OCCUPIED',
          isOccupied: true,
          licensePlate: plate,
          vehicleType,
          ownerUsername,
          entryTime: nowIso
        }
      },
      { new: true }
    ).lean();

    if (!updatedSpotDoc) {
      throw new Error(`Spot ${targetSpotId} is no longer available.`);
    }

    const session: ActiveSession = {
      id: `SES-${Date.now()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
      licensePlate: plate,
      vehicleType,
      spotId: targetSpotId,
      ownerUsername,
      entryTime: nowIso
    };

    await ActiveSessionModel.create(session);

    return {
      session,
      spot: this.toSpot(updatedSpotDoc)
    };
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

    const rate = Number(this.hourlyRates[vehicleType] ?? 20);
    const fee = Number((hoursBilled * rate).toFixed(2));
    return {
      hoursBilled,
      fee,
      breakdown: `${hoursBilled} hr(s) @ ${rate}/hr`
    };
  }

  public async exitVehicle(params: {
    spotId?: string;
    licensePlate?: string;
    simulatedHours?: number;
    checkedOutBy?: string;
  }): Promise<{ receipt: Receipt }> {
    const targetSpotId = String(params.spotId || '').trim().toUpperCase();
    const targetPlate = String(params.licensePlate || '').trim().toUpperCase();

    const queryConditions: Record<string, string>[] = [];
    if (targetSpotId && targetSpotId !== '-') {
      queryConditions.push({ spotId: targetSpotId });
    }
    if (targetPlate) {
      queryConditions.push({ licensePlate: targetPlate });
    }

    if (queryConditions.length === 0) {
      throw new Error('Active parking session not found for checkout.');
    }

    const sessionDoc = await ActiveSessionModel.findOne({
      $or: queryConditions
    }).lean();

    if (!sessionDoc) {
      throw new Error('Active parking session not found for checkout.');
    }

    const session = this.toSession(sessionDoc);
    await ActiveSessionModel.deleteOne({ id: session.id });

    await ParkingSpotModel.updateOne(
      { id: session.spotId },
      {
        $set: {
          status: 'AVAILABLE',
          isOccupied: false
        },
        $unset: {
          licensePlate: '',
          vehicleType: '',
          ownerUsername: '',
          entryTime: ''
        }
      }
    );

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
      checkedOutBy: params.checkedOutBy || session.ownerUsername || 'guest',
      entryTime: session.entryTime,
      exitTime,
      hoursBilled: calc.hoursBilled,
      fee: calc.fee,
      amount: calc.fee,
      duration: `${calc.hoursBilled} hr(s)`,
      breakdown: calc.breakdown
    };

    await ReceiptModel.create(receipt);
    return { receipt };
  }

  public async getStatus(forUser?: { username: string; role: 'CUSTOMER' | 'ADMIN' }) {
    const [spotDocs, sessionDocs, receiptDocs, ratesDoc] = await Promise.all([
      ParkingSpotModel.find().sort({ id: 1 }).lean(),
      ActiveSessionModel.find().lean(),
      ReceiptModel.find().sort({ exitTime: -1 }).lean(),
      RatesConfigModel.findOne({ key: 'default' }).lean()
    ]);

    const spots = spotDocs.map((d) => this.toSpot(d));
    const activeSessions = sessionDocs.map((d) => this.toSession(d));
    const allReceipts = receiptDocs.map((d) => this.toReceipt(d));
    const hourlyRates: HourlyRates = {
      CAR: Number(ratesDoc?.hourlyRates?.CAR ?? this.hourlyRates.CAR),
      MOTORCYCLE: Number(ratesDoc?.hourlyRates?.MOTORCYCLE ?? this.hourlyRates.MOTORCYCLE),
      SUV: Number(ratesDoc?.hourlyRates?.SUV ?? this.hourlyRates.SUV),
      EV: Number(ratesDoc?.hourlyRates?.EV ?? this.hourlyRates.EV),
      TRUCK: Number(ratesDoc?.hourlyRates?.TRUCK ?? this.hourlyRates.TRUCK)
    };

    const revenue = Number(
      allReceipts.reduce((sum, r) => sum + Number(r.fee ?? r.amount ?? 0), 0).toFixed(2)
    );

    const visibleReceipts =
      forUser?.role === 'ADMIN' || !forUser?.username
        ? allReceipts
        : allReceipts.filter(
            (r) => r.ownerUsername === forUser.username || r.checkedOutBy === forUser.username
          );

    return {
      spots,
      activeSessions,
      receipts: visibleReceipts,
      allReceiptsCount: allReceipts.length,
      hourlyRates,
      revenue
    };
  }
}