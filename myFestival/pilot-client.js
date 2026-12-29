// Test harness transport, deliberately not imported by the public FestiBolt PWA.
// Supabase client must be injected by a future, independently reviewed auth UI.
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const kinds = new Set(["artist_preference", "event_preference", "concert"]);
function nonnegative(value) {
  if (typeof value !== "string" || !/^(0|[1-9][0-9]*)$/.test(value) || BigInt(value) > 9223372036854775807n)
    throw new TypeError("Use a nonnegative bigint decimal string");
  return value;
}
function jsonObject(payload) {
  if (payload === null || typeof payload !== "object" || Array.isArray(payload))
    throw new TypeError("Expected an object");
  const encoded = JSON.stringify(payload);
  if (!encoded || new TextEncoder().encode(encoded).length > 16384) throw new RangeError("Payload too large");
  const copy = JSON.parse(encoded);
  if (!copy || typeof copy !== "object" || Array.isArray(copy)) throw new TypeError("Expected an object");
  return copy;
}

export function createPilotTransport(supabase, accountId, {projectRef = null, recoveryEpoch = null} = {}) {
  if (!supabase || typeof supabase.rpc !== "function" || typeof accountId !== "string" || !uuid.test(accountId) ||
      (projectRef !== null && (typeof projectRef !== "string" || !/^[a-z0-9-]{1,80}$/.test(projectRef))))
    throw new TypeError("Supabase RPC client and explicit account UUID required");
  if (recoveryEpoch !== null && (typeof recoveryEpoch !== "string" || !uuid.test(recoveryEpoch))) throw new TypeError("Invalid recovery epoch");
  async function rpc(name, args) {
    const { data, error } = await supabase.rpc(name, { p_account_id: accountId.toLowerCase(), ...args });
    if (error) throw error; // no retry, fallback write, local replacement or silent conflict.
    return data;
  }
  function writeArgs({ operationId, kind, recordKey, expectedRevision, deleted = false, payload = null }) {
    if (typeof operationId !== "string" || !uuid.test(operationId) || !kinds.has(kind) || typeof recordKey !== "string" ||
        [...recordKey].length < 1 || [...recordKey].length > 200 || typeof deleted !== "boolean")
      throw new TypeError("Invalid pilot record");
    if (deleted && payload !== null) throw new TypeError("Deletion must have a null payload");
    return {...(recoveryEpoch===null?{}:{p_epoch:recoveryEpoch}),p_operation_id:operationId,p_kind:kind,p_record_key:recordKey,
      p_expected_revision:nonnegative(expectedRevision),p_delete:deleted,p_payload:deleted?null:jsonObject(payload)};
  }
  return Object.freeze({
    accountId: accountId.toLowerCase(), projectRef, recoveryEpoch,
    async currentEpoch(){return (await rpc("festibolt_recovery_epoch",{}))?.epoch},
    async write(operation) {
      return rpc(recoveryEpoch===null?"festibolt_pilot_write":"festibolt_pilot_write_v2",writeArgs(operation));
    },
    async receipt(operation) {
      if(recoveryEpoch===null)throw new TypeError("Receipt requires pinned recovery epoch");
      return rpc("festibolt_pilot_receipt_v2",writeArgs(operation));
    },
    async pull(after = "0", limit = 100) {
      if (!Number.isInteger(limit) || limit < 1 || limit > 200) throw new TypeError("Invalid page size");
      return rpc(recoveryEpoch===null?"festibolt_pilot_pull":"festibolt_pilot_pull_v2", { ...(recoveryEpoch===null?{}:{p_epoch:recoveryEpoch}), p_after: nonnegative(after), p_limit: limit });
    }
  });
}

