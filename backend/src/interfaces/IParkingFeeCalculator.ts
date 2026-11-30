export interface RateTable {
  CAR: number;
  BIKE: number;
  EV: number;
  EV_CHARGING_FEE: number;
  EV_DISCOUNT_PCT: number;
  TRUCK: number;
  TRUCK_SURCHARGE: number;
}

export interface IParkingFeeCalculator {
  calculateFee(durationInHours: number, rates: RateTable): number;
}