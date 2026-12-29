// modules/traffic: vehicles on the road network, a simulation of bodies behind
// kernel/sim's contract (ADR-014, part 2). It imports the kernel only: not
// flood, not query, not render-three. Its network comes from the package
// through io-site, in a shape declared here; its closures come from whoever
// drives it, as data.

export type { Graph, TrafficNetwork, TrafficNetworkEdge } from './graph';
export { buildGraph, edgeOfStep, isForward, placeOnEdge, quickestWay, stepOf } from './graph';
export type { RoadClosure, RoadTraffic, Traffic, TrafficCounts, TrafficInputs, TrafficPopulation, TrafficReadings, TripRecord, VehiclePlaces, VehicleState } from './traffic';
export { TRAFFIC_STEP_SECONDS, VEHICLE_STATE, createTraffic, generator } from './traffic';
