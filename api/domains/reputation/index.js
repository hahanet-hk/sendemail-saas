export {
  getCircuitThresholds,
  getCircuitHealth,
  evaluateCircuitBreaker,
  notifyOpsChannels,
  flushCircuitNotify
} from "./circuit.js";
export { classifyBounce, ingestBounceEvent } from "./ingest.js";
export {
  shouldRecordTrackingEvent,
  getTrackingDedupWindowMs,
  resetTrackingDedupForTests
} from "./tracking_dedup.js";
