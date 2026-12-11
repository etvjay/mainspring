/// Seal access policy for milestone evidence.
/// One shared `EvidencePolicy` object per agreement. It binds the ciphertext identity to the
/// agreement commitment (`seal_approve` requires `id == commitment`) and restricts decryption to
/// an explicit member set (client, contractor, verifier, backend service).
module seal_policy::policy;

use std::vector;

const ENoAccess: u64 = 1;
const EWrongIdentity: u64 = 2;
const ENotCreator: u64 = 3;

public struct EvidencePolicy has key {
    id: UID,
    commitment: vector<u8>,
    creator: address,
    members: vector<address>,
}

public fun new_policy(commitment: vector<u8>, members: vector<address>, ctx: &mut TxContext) {
    assert!(commitment.length() == 32, EWrongIdentity);
    let mut all = members;
    vector::push_back(&mut all, tx_context::sender(ctx));
    transfer::share_object(EvidencePolicy {
        id: object::new(ctx),
        commitment,
        creator: tx_context::sender(ctx),
        members: all,
    });
}

entry fun add_member(self: &mut EvidencePolicy, who: address, ctx: &TxContext) {
    assert!(tx_context::sender(ctx) == self.creator, ENotCreator);
    if (!vector::contains(&self.members, &who)) vector::push_back(&mut self.members, who);
}

entry fun remove_member(self: &mut EvidencePolicy, who: address, ctx: &TxContext) {
    assert!(tx_context::sender(ctx) == self.creator, ENotCreator);
    let (found, idx) = vector::index_of(&self.members, &who);
    if (found) { vector::remove(&mut self.members, idx); };
}

/// First parameter must be the identity (without the packageId prefix).
entry fun seal_approve(id: vector<u8>, policy: &EvidencePolicy, ctx: &TxContext) {
    assert!(id == policy.commitment, EWrongIdentity);
    assert!(vector::contains(&policy.members, &tx_context::sender(ctx)), ENoAccess);
}
