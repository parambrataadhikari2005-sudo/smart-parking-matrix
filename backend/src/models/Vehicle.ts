import { IParkingFeeCalculator, RateTable } from '../interfaces/IParkingFeeCalculator';

export abstract class Vehicle implements IParkingFeeCalculator {
  public readonly entryTime: Date;

  constructor(
    public readonly licensePlate: string,
    public readonly spotId: string,
    public readonly type: 'CAR' | 'BIKE' | 'EV' | 'TRUCK',
    public readonly ownerUsername: string
  ) {
    this.entryTime = new Date();
  }

  abstract calculateFee(durationInHours: number, rates: RateTable): number;

  public getDurationHours(exitTime: Date = new Date()): number {
    const diffMs = exitTime.getTime() - this.entryTime.getTime();
    return Math.max(1, Math.ceil(diffMs / (1000 * 60 * 60)));
  }
}