import fs from 'fs';
import path from 'path';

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

interface PersistedData {
  spots: ParkingSpot[];
  activeSessions: ActiveSession[];
  receipts: Receipt[];
  hourlyRates: HourlyRates;
}

export class ParkingLotManager {
  public spots: ParkingSpot[] = [];
  public activeSessions: ActiveSession[] = [];
  public receipts: Receipt[] = [];
  public hourlyRates: HourlyRates = {
    CAR: 20,
    MOTORCYCLE: 10,
    SUV: 30,
    EV: 15,
    TRUCK: 100
  };

  public readonly maxSpotsPerZone = 10;
  public readonly truckExtraHourRate = 30;
  private readonly stateFilePath: string;

  constructor(customStateFilePath?: string) {
    this.stateFilePath =
      customStateFilePath ||
      path.resolve(__dirname, '../../data/parking-state.json');

    this.loadFromDisk();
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

  private saveToDisk(): void {
    try {
      const dir = path.dirname(this.stateFilePath);
      fs.mkdirSync(dir, { recursive: true });
      const payload: PersistedData = {
        spots: this.spots,
        activeSessions: this.activeSessions,
        receipts: this.receipts,
        hourlyRates: this.hourlyRates
      };
      fs.writeFileSync(this.stateFilePath, JSON.stringify(payload, null, 2), 'utf8');
    } catch (err) {
      console.error('Failed to persist parking state:', err);
    }
  }

  private loadFromDisk(): void {
    try {
      if (!fs.existsSync(this.stateFilePath)) {
        this.spots = this.createDefaultSpots();
        this.activeSessions = [];
        this.receipts = [];
        this.saveToDisk();
        return;
      }

      const raw = fs.readFileSync(this.stateFilePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<PersistedData>;

      this.spots =
        Array.isArray(parsed.spots) && parsed.spots.length > 0
          ? parsed.spots.map((s) => ({
              ...s,
              id: String(s.id || s.spotId).toUpperCase(),
              spotId: String(s.spotId || s.id).toUpperCase(),
              zone: String(s.zone || String(s.id || s.spotId)[0]).toUpperCase()
            }))
          : this.createDefaultSpots();

      this.activeSessions = Array.isArray(parsed.activeSessions) ? parsed.activeSessions : [];
      this.receipts = Array.isArray(parsed.receipts) ? parsed.receipts : [];
      this.hourlyRates = {
        CAR: Number(parsed.hourlyRates?.CAR ?? 20),
        MOTORCYCLE: Number(parsed.hourlyRates?.MOTORCYCLE ?? 10),
        SUV: Number(parsed.hourlyRates?.SUV ?? 30),
        EV: Number(parsed.hourlyRates?.EV ?? 15),
        TRUCK: Number(parsed.hourlyRates?.TRUCK ?? 100)
      };

      // Sync spot occupancy with activeSessions so they never drift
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
        } else {
          spot.status = 'AVAILABLE';
          spot.isOccupied = false;
          delete spot.licensePlate;
          delete spot.vehicleType;
          delete spot.ownerUsername;
          delete spot.entryTime;
        }
      }
    } catch (err) {
      console.error('Failed to load parking state, initializing defaults:', err);
      this.spots = this.createDefaultSpots();
      this.activeSessions = [];
      this.receipts = [];
      this.saveToDisk();
    }
  }

  private normalizeZone(zonePrefix: string): string {
    const clean = String(zonePrefix || '').trim().toUpperCase();
    if (!/^[A-Z]$/.test(clean)) {
      throw new Error('Zone must be a single letter from A to Z.');
    }
    return clean;
  }

  public addSpots(zonePrefix: string, count: number): ParkingSpot[] {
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

    this.saveToDisk();
    return created;
  }

  public removeSpot(spotId: string): void {
    const targetId = String(spotId || '').trim().toUpperCase();
    const idx = this.spots.findIndex((s) => s.id === targetId);
    if (idx === -1) {
      throw new Error(`Spot ${targetId} not found.`);
    }
    if (this.spots[idx].isOccupied || this.spots[idx].status !== 'AVAILABLE') {
      throw new Error(`Cannot remove occupied or reserved spot ${targetId}.`);
    }
    this.spots.splice(idx, 1);
    this.saveToDisk();
  }

  public deleteReceipt(receiptId: string): void {
    const targetId = String(receiptId || '').trim();
    if (!targetId) {
      throw new Error('Receipt ID is required.');
    }
    const idx = this.receipts.findIndex((r) => r.id === targetId);
    if (idx === -1) {
      throw new Error(`Receipt ${targetId} not found.`);
    }
    this.receipts.splice(idx, 1);
    this.saveToDisk();
  }

  public clearReceipts(): number {
    const count = this.receipts.length;
    this.receipts = [];
    this.saveToDisk();
    return count;
  }

  public updateRates(partialRates: Partial<Record<string, unknown>>): HourlyRates {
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
    this.saveToDisk();
    return this.hourlyRates;
  }

  public parkVehicle(params: {
    licensePlate: string;
    vehicleType?: string;
    spotId?: string;
    ownerUsername?: string;
  }): { session: ActiveSession; spot: ParkingSpot } {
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

    this.activeSessions.push(session);
    this.saveToDisk();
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

    const rate = Number(this.hourlyRates[vehicleType] ?? 20);
    const fee = Number((hoursBilled * rate).toFixed(2));
    return {
      hoursBilled,
      fee,
      breakdown: `${hoursBilled} hr(s) @ ${rate}/hr`
    };
  }

  public exitVehicle(params: {
    spotId?: string;
    licensePlate?: string;
    simulatedHours?: number;
    checkedOutBy?: string;
  }): { receipt: Receipt } {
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
      checkedOutBy: params.checkedOutBy || session.ownerUsername || 'guest',
      entryTime: session.entryTime,
      exitTime,
      hoursBilled: calc.hoursBilled,
      fee: calc.fee,
      amount: calc.fee,
      duration: `${calc.hoursBilled} hr(s)`,
      breakdown: calc.breakdown
    };

    this.receipts.unshift(receipt);
    this.saveToDisk();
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