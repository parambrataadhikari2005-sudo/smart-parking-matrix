import { Vehicle } from './Vehicle';
import { RateTable } from '../interfaces/IParkingFeeCalculator';

export class Car extends Vehicle {
  constructor(licensePlate: string, spotId: string, ownerUsername: string) {
    super(licensePlate, spotId, 'CAR', ownerUsername);
  }

  calculateFee(durationInHours: number, rates: RateTable): number {
    return durationInHours * rates.CAR;
  }
}

export class Bike extends Vehicle {
  constructor(licensePlate: string, spotId: string, ownerUsername: string) {
    super(licensePlate, spotId, 'BIKE', ownerUsername);
  }

  calculateFee(durationInHours: number, rates: RateTable): number {
    return durationInHours * rates.BIKE;
  }
}

export class EVCar extends Vehicle {
  constructor(licensePlate: string, spotId: string, ownerUsername: string) {
    super(licensePlate, spotId, 'EV', ownerUsername);
  }

  calculateFee(durationInHours: number, rates: RateTable): number {
    const rawTotal = durationInHours * rates.EV + rates.EV_CHARGING_FEE;
    const discountMultiplier = 1 - rates.EV_DISCOUNT_PCT / 100;
    return Math.round(rawTotal * discountMultiplier);
  }
}

export class Truck extends Vehicle {
  constructor(licensePlate: string, spotId: string, ownerUsername: string) {
    super(licensePlate, spotId, 'TRUCK', ownerUsername);
  }

  calculateFee(durationInHours: number, rates: RateTable): number {
    const surcharge = durationInHours > 2 ? (durationInHours - 2) * rates.TRUCK_SURCHARGE : 0;
    return durationInHours * rates.TRUCK + surcharge;
  }
}