import { randomId } from "../helpers/ids";
import type { SaasClient, SaasState } from "./saas-types";

/** The walk a simulated hostname takes: one step each time it is checked. */
const SIM_STEPS: SaasState[] = [
  { id: "", hostnameStatus: "pending", sslStatus: "initializing", records: [], errors: [] },
  { id: "", hostnameStatus: "pending", sslStatus: "pending_validation", records: [], errors: [] },
  { id: "", hostnameStatus: "active", sslStatus: "pending_issuance", records: [], errors: [] },
  { id: "", hostnameStatus: "active", sslStatus: "active", records: [], errors: [] },
];

const at = (id: string, step: number): SaasState => {
  const state = SIM_STEPS[Math.min(step, SIM_STEPS.length - 1)];
  if (!state) throw new Error("Missing simulated hostname state");
  return { ...state, id };
};

/** Simulate the provider state transitions without network calls. */

export function simulated(): SaasClient {
  return {
    create() {
      return at(`sim_${randomId(16)}`, 0);
    },
    get(id, previous) {
      const index = SIM_STEPS.findIndex((s) => s.sslStatus === previous);
      return at(id, index + 1);
    },
    remove() {
      /* Simulated hostnames have no persistent provider resource. */
    },
  };
}
