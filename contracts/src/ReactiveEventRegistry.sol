// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface IERC20 {
    function transferFrom(address, address, uint256) external returns (bool);
    function transfer(address, uint256) external returns (bool);
}

/// @title ReactiveEventRegistry
/// @notice Generic escrow + stage state machine for the Reactive Event Protocol. An agreement is
///         a payer, a payee, a verifier and a policy supplied as registration data: the policy
///         commitment, its version, how many stages exist, what each stage is worth and whether
///         an approval releases money. Evidence lives on Walrus (encrypted with Seal); only its
///         commitment and declared expiry are stored here, and a stage advances on an EIP-712
///         attestation from the agreement's verifier.
///         Nothing here assumes a stage count, equal stage amounts or payment on approval.
contract ReactiveEventRegistry {
    enum State {
        NONE,
        LOCKED,
        OPEN,
        SUBMITTED,
        SETTLED,
        /// @dev Reserved. Never assigned by this contract: a rejected stage returns to OPEN. Kept so
        ///      consumers keep decoding state code 5 for agreements on earlier deployments.
        REJECTED
    }

    uint32 public constant MAX_TERM_EPOCHS = 53;
    uint32 public constant MAX_STAGES = 64;
    uint64 public constant DISPUTE_TAIL = 30 days;
    uint8 public constant FLAG_RELEASE_ON_APPROVAL = 1;

    uint8 public constant ACTION_APPROVE = 1;
    uint8 public constant ACTION_REJECT = 2;

    /// @dev Basis points for graded settlement: 10_000 releases the stage in full, 0 refunds it in full.
    uint16 public constant BPS_DENOMINATOR = 10_000;

    /// @dev Policy data supplied at registration. `amounts[i]` is the escrowed value of stage i.
    struct Policy {
        bytes32 policyHash;
        uint32 policyVersion;
        uint32 termEpochs;
        uint64 agreementEnd;
        uint8 flags;
        uint256[] amounts;
    }

    struct Agreement {
        address payer;
        address payee;
        address verifier;
        bytes32 policyHash;
        uint32 policyVersion;
        uint32 stageCount;
        uint32 termEpochs;
        uint64 agreementEnd;
        uint64 createdAt;
        uint8 flags;
        bool active;
    }

    /// @dev Mirrors the frozen EIP-712 type; field order and names are the signed payload.
    struct Attestation {
        bytes32 eventId;
        bytes32 agreementId;
        uint32 milestoneId;
        uint8 action;
        bytes32 evidenceHash;
        uint64 actionSequence;
        uint64 deadline;
    }

    struct Stage {
        State state;
        uint256 amount;
        bytes32 evidenceHash;
        uint64 evidenceExpiresAt;
        uint64 submittedAt;
    }

    /// @dev Frozen in spec v0.2. `milestoneId` is the stage identifier; the name is historical.
    bytes32 public constant ATTESTATION_TYPEHASH = keccak256(
        "EventAttestation(bytes32 eventId,bytes32 agreementId,uint32 milestoneId,uint8 action,bytes32 evidenceHash,bytes32 policyHash,uint32 policyVersion,uint64 actionSequence,uint64 deadline)"
    );

    /// @dev The graded variant, used only by `attestGraded`: identical fields plus the release fraction,
    ///      so the verifier signs the split it judged. Without it the fraction would be a caller
    ///      parameter, and anyone holding an APPROVE signature could redirect the stage to
    ///      10_000 (pay it all) or 0 (refund it all). `ATTESTATION_TYPEHASH` is unchanged.
    bytes32 public constant GRADED_ATTESTATION_TYPEHASH = keccak256(
        "EventAttestationGraded(bytes32 eventId,bytes32 agreementId,uint32 milestoneId,uint8 action,bytes32 evidenceHash,bytes32 policyHash,uint32 policyVersion,uint64 actionSequence,uint64 deadline,uint16 releaseBps)"
    );

    IERC20 public immutable usdc;
    bytes32 public immutable domainSeparator;
    address public immutable owner;

    mapping(bytes32 => Agreement) public agreements;
    mapping(bytes32 => mapping(uint32 => Stage)) public stages;
    mapping(bytes32 => bool) public eventUsed;
    mapping(bytes32 => uint64) public actionSequence;
    mapping(address => uint256) public pendingWithdrawals;
    /// @dev Per-agreement count of SETTLED stages; the agreement is complete when it equals stageCount.
    mapping(bytes32 => uint32) public settledStages;
    /// @dev Unix seconds at which the final stage settled; 0 while the agreement is in flight.
    mapping(bytes32 => uint64) public completedAt;

    event AgreementRegistered(
        bytes32 indexed agreementId,
        address indexed payer,
        address indexed payee,
        address verifier,
        bytes32 policyHash,
        uint32 policyVersion,
        uint32 stageCount,
        uint32 termEpochs,
        uint64 agreementEnd,
        uint8 flags,
        uint256 totalEscrow
    );
    event StageOpened(bytes32 indexed agreementId, uint32 indexed stageId);
    event EvidenceSubmitted(
        bytes32 indexed agreementId,
        uint32 indexed stageId,
        bytes32 evidenceHash,
        uint64 evidenceExpiresAt,
        uint64 actionSequence
    );
    /// @dev A rejected submission is preserved here, not in the stage state: the stage returns to
    ///      OPEN so the payee can submit new evidence, and this event is the record of what was refused.
    event StageRejected(
        bytes32 indexed agreementId,
        uint32 indexed stageId,
        bytes32 indexed eventId,
        bytes32 evidenceHash,
        uint64 evidenceExpiresAt,
        uint64 actionSequence,
        uint64 timestamp
    );
    event ExecutionReceipt(
        bytes32 indexed agreementId,
        uint32 indexed stageId,
        bytes32 indexed eventId,
        uint8 action,
        bytes32 evidenceHash,
        uint64 actionSequence,
        uint64 timestamp
    );
    /// @dev Graded settlement record: how much of the stage went to the payee and how much came back to
    ///      the payer. `released + refunded == stage.amount` always.
    event StageReleased(
        bytes32 indexed agreementId, uint32 indexed stageId, uint256 released, uint256 refunded, uint16 releaseBps
    );
    /// @dev Emitted once, when the last stage settles. `Agreement.completedAt` carries the same instant.
    event AgreementCompleted(bytes32 indexed agreementId, uint64 timestamp);
    event Withdrawal(address indexed to, uint256 amount);

    error NotVerifier();
    error NotPayee();
    error BadState();
    error BadPolicy();
    error StaleAttestation();
    error ReusedEvent();
    error BadSequence();
    error BadSignature();
    error Expired();
    error TermTooLong();
    error EvidenceExpiryTooShort();
    error ZeroAmount();
    error BadReleaseBps();
    error TransferFailed();

    constructor(IERC20 _usdc) {
        usdc = _usdc;
        owner = msg.sender;
        domainSeparator = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256("ReactiveEventProtocol"),
                keccak256("1"),
                block.chainid,
                address(this)
            )
        );
    }

    /// @notice Escrows the sum of `policy.amounts` and locks one stage per amount.
    /// @dev The policy (stage count, per-stage amounts, release semantics) is data, not code:
    ///      a one-shot invoice is one stage with the full amount; an SLA can set
    ///      `FLAG_RELEASE_ON_APPROVAL` off so attestations only record verification.
    function registerAgreement(bytes32 agreementId, address payee, address verifier, Policy calldata policy) external {
        if (agreements[agreementId].payer != address(0)) revert BadState();
        if (payee == address(0) || verifier == address(0)) revert BadPolicy();
        if (policy.amounts.length == 0 || policy.amounts.length > MAX_STAGES) revert BadPolicy();
        if (policy.termEpochs == 0 || policy.termEpochs > MAX_TERM_EPOCHS) revert TermTooLong();

        uint256 total = 0;
        Agreement storage a = agreements[agreementId];
        uint32 count = uint32(policy.amounts.length);
        for (uint32 i = 0; i < count; i++) {
            uint256 amount = policy.amounts[i];
            if (amount == 0) revert ZeroAmount();
            stages[agreementId][i].state = State.LOCKED;
            stages[agreementId][i].amount = amount;
            total += amount;
        }

        a.payer = msg.sender;
        a.payee = payee;
        a.verifier = verifier;
        a.policyHash = policy.policyHash;
        a.policyVersion = policy.policyVersion;
        a.stageCount = count;
        a.termEpochs = policy.termEpochs;
        a.agreementEnd = policy.agreementEnd;
        a.createdAt = uint64(block.timestamp);
        a.flags = policy.flags;
        a.active = true;

        if (!usdc.transferFrom(msg.sender, address(this), total)) revert TransferFailed();
        emit AgreementRegistered(
            agreementId,
            msg.sender,
            payee,
            verifier,
            policy.policyHash,
            policy.policyVersion,
            count,
            policy.termEpochs,
            policy.agreementEnd,
            policy.flags,
            total
        );
    }

    function openStage(bytes32 agreementId, uint32 stageId) external {
        Agreement storage a = agreements[agreementId];
        if (msg.sender != a.payee) revert NotPayee();
        Stage storage s = stages[agreementId][stageId];
        if (s.state != State.LOCKED) revert BadState();
        s.state = State.OPEN;
        emit StageOpened(agreementId, stageId);
    }

    /// @param evidenceExpiresAt unix seconds at which the Walrus evidence blob lapses.
    ///        Must outlive the agreement by the dispute tail.
    function submitEvidence(bytes32 agreementId, uint32 stageId, bytes32 evidenceHash, uint64 evidenceExpiresAt)
        external
    {
        Agreement storage a = agreements[agreementId];
        if (msg.sender != a.payee) revert NotPayee();
        if (evidenceExpiresAt < a.agreementEnd + DISPUTE_TAIL || evidenceExpiresAt <= block.timestamp) {
            revert EvidenceExpiryTooShort();
        }
        Stage storage s = stages[agreementId][stageId];
        if (s.state != State.OPEN) revert BadState();
        s.state = State.SUBMITTED;
        s.evidenceHash = evidenceHash;
        s.evidenceExpiresAt = evidenceExpiresAt;
        s.submittedAt = uint64(block.timestamp);
        uint64 seq = ++actionSequence[agreementId];
        emit EvidenceSubmitted(agreementId, stageId, evidenceHash, evidenceExpiresAt, seq);
    }

    /// @dev `att.milestoneId` is the stage identifier — the field name is frozen by spec v0.2.
    function attest(Attestation calldata att, bytes calldata signature) external {
        Agreement storage a = agreements[att.agreementId];
        Stage storage s = _authorize(att, a, _digest(att, a.policyHash, a.policyVersion), signature, false);
        if (att.action == ACTION_APPROVE) {
            _settle(att, a, s, s.amount, 0);
        } else {
            _reopen(att.agreementId, att.milestoneId, s, att.eventId, att.evidenceHash, att.actionSequence);
            emit ExecutionReceipt(
                att.agreementId,
                att.milestoneId,
                att.eventId,
                att.action,
                att.evidenceHash,
                att.actionSequence,
                uint64(block.timestamp)
            );
        }
    }

    /// @notice Settles a stage for a fraction of its amount: an agreement whose deliverable is
    ///         subjective ("good enough", "normal size") can pay 85% without calling the work a failure.
    /// @param att the attestation fields `attest` consumes; `action` must be APPROVE.
    /// @param releaseBps share of `stage.amount` owed to the payee, in basis points (0..10000). It is
    ///        part of the signed payload (`GRADED_ATTESTATION_TYPEHASH`), not a free caller choice.
    /// @dev `releaseBps` of the stage is credited to the payee and the undelivered remainder back to
    ///      the payer (see `_settle`): a partial delivery releases the escrow pro rata, it does not lock
    ///      the unmet fraction in the contract. 10_000 is identical to `attest` with APPROVE; 0 settles
    ///      the stage with nothing to the payee and the full amount back to the payer. Rounding down
    ///      leaves the sub-basis-point remainder with the payer, so `released + refunded` is exact.
    function attestGraded(Attestation calldata att, bytes calldata signature, uint16 releaseBps) external {
        if (releaseBps > BPS_DENOMINATOR) revert BadReleaseBps();
        Agreement storage a = agreements[att.agreementId];
        Stage storage s =
            _authorize(att, a, _digestGraded(att, a.policyHash, a.policyVersion, releaseBps), signature, true);
        uint256 released = s.amount * releaseBps / BPS_DENOMINATOR;
        uint256 refunded = s.amount - released;
        _settle(att, a, s, released, refunded);
        emit StageReleased(att.agreementId, att.milestoneId, released, refunded, releaseBps);
    }

    /// @dev Every guard a settlement must clear, in one place: the agreement is live, the attestation is
    ///      inside its deadline, the event is unused, the sequence is exactly the next one, the stage is
    ///      SUBMITTED with this evidence commitment, the action is allowed and the signature is the
    ///      verifier's over `digest` — the caller's own signed payload, so a plain approval cannot be
    ///      spent as a graded one or the reverse. A cleared attestation is consumed here (eventUsed,
    ///      actionSequence) so no path can settle twice. `approveOnly` narrows the action set for
    ///      graded settlement.
    function _authorize(
        Attestation calldata att,
        Agreement storage a,
        bytes32 digest,
        bytes calldata signature,
        bool approveOnly
    ) private returns (Stage storage s) {
        if (!a.active) revert BadState();
        if (block.timestamp > att.deadline) revert Expired();
        if (eventUsed[att.eventId]) revert ReusedEvent();
        if (att.actionSequence != actionSequence[att.agreementId] + 1) revert BadSequence();
        s = stages[att.agreementId][att.milestoneId];
        if (s.state != State.SUBMITTED) revert BadState();
        if (s.evidenceHash != att.evidenceHash) revert StaleAttestation();
        if (approveOnly ? att.action != ACTION_APPROVE : att.action != ACTION_APPROVE && att.action != ACTION_REJECT) {
            revert BadState();
        }

        if (_recover(digest, signature) != a.verifier) revert BadSignature();

        eventUsed[att.eventId] = true;
        actionSequence[att.agreementId] = att.actionSequence;
    }

    /// @dev Shared settlement body for APPROVE and graded APPROVE: the stage becomes SETTLED and its
    ///      escrow is credited — `released` to the payee and `refunded` back to the payer — when the
    ///      policy releases on approval. A record-only policy settles the stage and moves nothing, for
    ///      either path. Then the next stage opens, completion is recorded and the receipt is emitted.
    function _settle(Attestation calldata att, Agreement storage a, Stage storage s, uint256 released, uint256 refunded)
        private
    {
        uint64 now_ = uint64(block.timestamp);
        s.state = State.SETTLED;
        if (a.flags & FLAG_RELEASE_ON_APPROVAL != 0) {
            if (released != 0) pendingWithdrawals[a.payee] += released;
            if (refunded != 0) pendingWithdrawals[a.payer] += refunded;
        }
        _completeIfLast(att.agreementId, att.milestoneId, a, now_);
        emit ExecutionReceipt(
            att.agreementId, att.milestoneId, att.eventId, att.action, att.evidenceHash, att.actionSequence, now_
        );
    }

    /// @dev Payment opens the next stage (spec v0.2 §6): LOCKED -> OPEN when the preceding
    ///      milestone is paid. Exactly one stage, and only while it is still locked. When the last
    ///      stage settles the agreement records `completedAt` and emits `AgreementCompleted`.
    function _completeIfLast(bytes32 agreementId, uint32 milestoneId, Agreement storage a, uint64 now_) private {
        uint32 next = milestoneId + 1;
        if (next < a.stageCount && stages[agreementId][next].state == State.LOCKED) {
            stages[agreementId][next].state = State.OPEN;
            emit StageOpened(agreementId, next);
        }
        if (++settledStages[agreementId] == a.stageCount) {
            completedAt[agreementId] = now_;
            emit AgreementCompleted(agreementId, now_);
        }
    }

    /// @dev A rejection returns the stage to OPEN so the payee can submit new evidence; the refusal
    ///      is preserved in StageRejected and the evidence fields are cleared for the next attempt.
    function _reopen(
        bytes32 agreementId,
        uint32 milestoneId,
        Stage storage s,
        bytes32 eventId,
        bytes32 evidenceHash,
        uint64 actionSeq
    ) private {
        uint64 refusedExpiry = s.evidenceExpiresAt;
        s.state = State.OPEN;
        s.evidenceHash = bytes32(0);
        s.evidenceExpiresAt = 0;
        s.submittedAt = 0;
        emit StageRejected(
            agreementId, milestoneId, eventId, evidenceHash, refusedExpiry, actionSeq, uint64(block.timestamp)
        );
    }

    function _digest(Attestation calldata att, bytes32 policyHash, uint32 policyVersion)
        private
        view
        returns (bytes32)
    {
        return _domainHash(
            keccak256(
                abi.encode(
                    ATTESTATION_TYPEHASH,
                    att.eventId,
                    att.agreementId,
                    att.milestoneId,
                    att.action,
                    att.evidenceHash,
                    policyHash,
                    policyVersion,
                    att.actionSequence,
                    att.deadline
                )
            )
        );
    }

    /// @dev Same fields plus the release fraction, under its own typehash, so the two payloads cannot be
    ///      substituted for one another.
    function _digestGraded(Attestation calldata att, bytes32 policyHash, uint32 policyVersion, uint16 releaseBps)
        private
        view
        returns (bytes32)
    {
        return _domainHash(
            keccak256(
                abi.encode(
                    GRADED_ATTESTATION_TYPEHASH,
                    att.eventId,
                    att.agreementId,
                    att.milestoneId,
                    att.action,
                    att.evidenceHash,
                    policyHash,
                    policyVersion,
                    att.actionSequence,
                    att.deadline,
                    releaseBps
                )
            )
        );
    }

    function _domainHash(bytes32 structHash) private view returns (bytes32) {
        return keccak256(abi.encodePacked("\x19\x01", domainSeparator, structHash));
    }

    function withdraw() external {
        uint256 amt = pendingWithdrawals[msg.sender];
        require(amt > 0, "NOTHING");
        pendingWithdrawals[msg.sender] = 0;
        if (!usdc.transfer(msg.sender, amt)) revert TransferFailed();
        emit Withdrawal(msg.sender, amt);
    }

    function nextSequence(bytes32 agreementId) external view returns (uint64) {
        return actionSequence[agreementId] + 1;
    }

    /// @dev Rejects non-canonical signatures (high-s and v outside {27,28}) so one digest has
    ///      exactly one valid encoding — malleability cannot mint a second accepted attestation.
    bytes32 private constant SECP256K1N_HALF = 0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0;

    function _recover(bytes32 digest, bytes calldata sig) internal pure returns (address) {
        if (sig.length != 65) revert BadSignature();
        bytes32 r = bytes32(sig[0:32]);
        bytes32 s = bytes32(sig[32:64]);
        uint8 v = uint8(sig[64]);
        if (uint256(s) > uint256(SECP256K1N_HALF) || (v != 27 && v != 28)) revert BadSignature();
        address signer = ecrecover(digest, v, r, s);
        if (signer == address(0)) revert BadSignature();
        return signer;
    }
}
