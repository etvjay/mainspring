// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface IERC20 {
    function transferFrom(address, address, uint256) external returns (bool);
    function transfer(address, uint256) external returns (bool);
}

/// @title MilestoneRegistry
/// @notice Private milestone agreements escrowed in USDC on Arc. Evidence lives on Walrus
///         (encrypted with Seal); only the commitment and its declared expiry are stored here.
///         Milestones are released on an EIP-712 attestation from the agreement's verifier.
contract MilestoneRegistry {
    enum State {
        NONE,
        LOCKED,
        OPEN,
        SUBMITTED,
        PAID,
        REJECTED
    }

    uint32 public constant MAX_TERM_EPOCHS = 53;
    uint64 public constant DISPUTE_TAIL = 30 days;

    struct Agreement {
        address client;
        address contractor;
        address verifier;
        bytes32 policyHash;
        uint32 policyVersion;
        uint32 milestoneCount;
        uint32 termEpochs;
        uint64 agreementEnd;
        uint64 createdAt;
        bool active;
    }

    struct Milestone {
        State state;
        uint128 amount;
        bytes32 evidenceHash;
        uint64 evidenceExpiresAt;
        uint64 submittedAt;
    }

    bytes32 public constant ATTESTATION_TYPEHASH = keccak256(
        "EventAttestation(bytes32 eventId,bytes32 agreementId,uint32 milestoneId,uint8 action,bytes32 evidenceHash,bytes32 policyHash,uint32 policyVersion,uint64 actionSequence,uint64 deadline)"
    );

    IERC20 public immutable usdc;
    bytes32 public immutable domainSeparator;
    address public immutable owner;

    mapping(bytes32 => Agreement) public agreements;
    mapping(bytes32 => mapping(uint32 => Milestone)) public milestones;
    mapping(bytes32 => bool) public eventUsed;
    mapping(bytes32 => uint64) public actionSequence;
    mapping(address => uint256) public pendingWithdrawals;

    event AgreementRegistered(
        bytes32 indexed agreementId,
        address indexed client,
        address indexed contractor,
        address verifier,
        bytes32 policyHash,
        uint32 policyVersion,
        uint32 milestoneCount,
        uint32 termEpochs,
        uint64 agreementEnd,
        uint256 totalEscrow
    );
    event MilestoneOpened(bytes32 indexed agreementId, uint32 indexed milestoneId);
    event MilestoneSubmitted(
        bytes32 indexed agreementId,
        uint32 indexed milestoneId,
        bytes32 evidenceHash,
        uint64 evidenceExpiresAt,
        uint64 actionSequence
    );
    event ExecutionReceipt(
        bytes32 indexed agreementId,
        uint32 indexed milestoneId,
        bytes32 indexed eventId,
        uint8 action,
        bytes32 evidenceHash,
        uint64 actionSequence,
        uint64 timestamp
    );
    event Withdrawal(address indexed to, uint256 amount);

    error NotVerifier();
    error NotContractor();
    error BadState();
    error StaleAttestation();
    error ReusedEvent();
    error BadSequence();
    error BadSignature();
    error Expired();
    error TermTooLong();
    error EvidenceExpiryTooShort();
    error ZeroAmount();
    error TransferFailed();

    constructor(IERC20 _usdc) {
        usdc = _usdc;
        owner = msg.sender;
        domainSeparator = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256("ArcMilestoneRegistry"),
                keccak256("1"),
                block.chainid,
                address(this)
            )
        );
    }

    function registerAgreement(
        bytes32 agreementId,
        address contractor,
        address verifier,
        bytes32 policyHash,
        uint32 policyVersion,
        uint32 milestoneCount,
        uint128 amountPerMilestone,
        uint64 agreementEnd,
        uint32 termEpochs
    ) external {
        if (amountPerMilestone == 0) revert ZeroAmount();
        if (termEpochs == 0 || termEpochs > MAX_TERM_EPOCHS) revert TermTooLong();
        require(agreements[agreementId].client == address(0), "EXISTS");
        uint256 total = uint256(amountPerMilestone) * milestoneCount;
        Agreement storage a = agreements[agreementId];
        a.client = msg.sender;
        a.contractor = contractor;
        a.verifier = verifier;
        a.policyHash = policyHash;
        a.policyVersion = policyVersion;
        a.milestoneCount = milestoneCount;
        a.termEpochs = termEpochs;
        a.agreementEnd = agreementEnd;
        a.createdAt = uint64(block.timestamp);
        a.active = true;
        for (uint32 i = 0; i < milestoneCount; i++) {
            milestones[agreementId][i].state = State.LOCKED;
            milestones[agreementId][i].amount = amountPerMilestone;
        }
        if (!usdc.transferFrom(msg.sender, address(this), total)) revert TransferFailed();
        emit AgreementRegistered(
            agreementId,
            msg.sender,
            contractor,
            verifier,
            policyHash,
            policyVersion,
            milestoneCount,
            termEpochs,
            agreementEnd,
            total
        );
    }

    function openMilestone(bytes32 agreementId, uint32 milestoneId) external {
        Agreement storage a = agreements[agreementId];
        if (msg.sender != a.contractor) revert NotContractor();
        Milestone storage m = milestones[agreementId][milestoneId];
        if (m.state != State.LOCKED) revert BadState();
        m.state = State.OPEN;
        emit MilestoneOpened(agreementId, milestoneId);
    }

    /// @param evidenceExpiresAt unix seconds at which the Walrus evidence blob lapses.
    ///        Must outlive the agreement by the dispute tail.
    function submitMilestone(bytes32 agreementId, uint32 milestoneId, bytes32 evidenceHash, uint64 evidenceExpiresAt)
        external
    {
        Agreement storage a = agreements[agreementId];
        if (msg.sender != a.contractor) revert NotContractor();
        if (evidenceExpiresAt < a.agreementEnd + DISPUTE_TAIL || evidenceExpiresAt <= block.timestamp) {
            revert EvidenceExpiryTooShort();
        }
        Milestone storage m = milestones[agreementId][milestoneId];
        if (m.state != State.OPEN) revert BadState();
        m.state = State.SUBMITTED;
        m.evidenceHash = evidenceHash;
        m.evidenceExpiresAt = evidenceExpiresAt;
        m.submittedAt = uint64(block.timestamp);
        uint64 seq = ++actionSequence[agreementId];
        emit MilestoneSubmitted(agreementId, milestoneId, evidenceHash, evidenceExpiresAt, seq);
    }

    function attest(
        bytes32 eventId,
        bytes32 agreementId,
        uint32 milestoneId,
        uint8 action,
        bytes32 evidenceHash,
        uint64 actionSeq,
        uint64 deadline,
        bytes calldata signature
    ) external {
        Agreement storage a = agreements[agreementId];
        if (!a.active) revert BadState();
        if (block.timestamp > deadline) revert Expired();
        if (eventUsed[eventId]) revert ReusedEvent();
        if (actionSeq != actionSequence[agreementId] + 1) revert BadSequence();
        Milestone storage m = milestones[agreementId][milestoneId];
        if (m.state != State.SUBMITTED) revert BadState();
        if (m.evidenceHash != evidenceHash) revert StaleAttestation();

        bytes32 structHash = keccak256(
            abi.encode(
                ATTESTATION_TYPEHASH,
                eventId,
                agreementId,
                milestoneId,
                action,
                evidenceHash,
                a.policyHash,
                a.policyVersion,
                actionSeq,
                deadline
            )
        );
        bytes32 digest = keccak256(abi.encodePacked("\x19\x01", domainSeparator, structHash));
        if (_recover(digest, signature) != a.verifier) revert BadSignature();

        eventUsed[eventId] = true;
        actionSequence[agreementId] = actionSeq;

        if (action == 1) {
            m.state = State.PAID;
            pendingWithdrawals[a.contractor] += m.amount;
        } else if (action == 2) {
            m.state = State.REJECTED;
        } else {
            revert BadState();
        }
        emit ExecutionReceipt(
            agreementId, milestoneId, eventId, action, evidenceHash, actionSeq, uint64(block.timestamp)
        );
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

    function _recover(bytes32 digest, bytes calldata sig) internal pure returns (address) {
        if (sig.length != 65) revert BadSignature();
        bytes32 r = bytes32(sig[0:32]);
        bytes32 s = bytes32(sig[32:64]);
        uint8 v = uint8(sig[64]);
        if (v < 27) v += 27;
        address signer = ecrecover(digest, v, r, s);
        if (signer == address(0)) revert BadSignature();
        return signer;
    }
}
