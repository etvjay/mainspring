// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import { Test } from "forge-std/Test.sol";
import { IERC20, ReactiveEventRegistry } from "../src/ReactiveEventRegistry.sol";
import { MockUSDC } from "./MockUSDC.sol";

/// @notice Graded settlement: a stage can settle for a fraction of its amount, paying the payee
///         `releaseBps` and returning the undelivered remainder to the payer. `0` is a full refund
///         that still settles the stage (it does not reopen it); `10_000` is `attest` with APPROVE.
///         The fraction and the verdict commitment are inside the verifier's signature, so the caller
///         cannot choose either.
contract GradedSettlementTest is Test {
    ReactiveEventRegistry internal registry;
    MockUSDC internal usdc;

    address internal payer = address(0xC11E);
    address internal payee = address(0xC047);
    address internal verifier;
    address internal outsider = address(0xBAD);

    uint256 internal verifierKey = 0xA11CE;
    uint256 internal outsiderKey = 0xBADBAD;
    bytes32 internal agreementId = keccak256("GRADED-AGREEMENT");
    bytes32 internal policyHash = keccak256("policy:graded:v1");
    uint32 internal constant POLICY_VERSION = 1;
    uint8 internal constant RELEASE = 1;
    uint16 internal constant BPS = 10_000;

    /// @dev The juror's reasoning commitment, as the verifier signs it.
    bytes32 internal verdictHash = keccak256("verdict:85pct:2 clauses met");

    /// @dev Stage worth 1000 units (1000e6 USDC) — the brief's "5000 on a 1000-unit stage".
    uint256 internal constant STAGE = 1000e6;

    uint64 internal agreementEnd;

    string internal constant GRADED_PREIMAGE =
        "GradedEventAttestation(bytes32 eventId,bytes32 agreementId,uint32 milestoneId,uint8 action,bytes32 evidenceHash,bytes32 policyHash,uint32 policyVersion,uint64 actionSequence,uint64 deadline,uint16 releaseBps,bytes32 verdictHash)";

    event ExecutionReceipt(
        bytes32 indexed agreementId,
        uint32 indexed stageId,
        bytes32 indexed eventId,
        uint8 action,
        bytes32 evidenceHash,
        uint64 actionSequence,
        uint64 timestamp
    );

    event StageReleased(
        bytes32 indexed agreementId,
        uint32 indexed stageId,
        uint256 released,
        uint256 refunded,
        uint16 releaseBps,
        bytes32 verdictHash
    );

    event AgreementCompleted(bytes32 indexed agreementId, uint64 timestamp);

    function setUp() public {
        agreementEnd = uint64(block.timestamp + 10 days);
        usdc = new MockUSDC();
        registry = new ReactiveEventRegistry(IERC20(address(usdc)));
        verifier = vm.addr(verifierKey);
        usdc.mint(payer, 10_000e6);
        vm.prank(payer);
        usdc.approve(address(registry), 10_000e6);
    }

    /* ------------------------------------------------------------------------------- helpers */

    function _register(uint32 stageCount, uint256 amount, uint8 flags) internal {
        uint256[] memory amounts = new uint256[](stageCount);
        for (uint32 i = 0; i < stageCount; i++) {
            amounts[i] = amount;
        }
        vm.prank(payer);
        registry.registerAgreement(
            agreementId,
            payee,
            verifier,
            ReactiveEventRegistry.Policy({
                policyHash: policyHash,
                policyVersion: POLICY_VERSION,
                termEpochs: 53,
                agreementEnd: agreementEnd,
                flags: flags,
                amounts: amounts
            })
        );
    }

    function _registerSingle() internal {
        _register(1, STAGE, RELEASE);
    }

    /// Two stages of 1000 each: graded settlement across a whole agreement.
    function _registerTwoStage() internal {
        _register(2, STAGE, RELEASE);
    }

    function _submit(uint32 stageId, bytes32 evidenceHash) internal {
        if (!registry.isAccepted(agreementId)) {
            vm.prank(payee);
            registry.acceptAgreement(agreementId, policyHash);
        }
        vm.startPrank(payee);
        registry.openStage(agreementId, stageId);
        registry.submitEvidence(agreementId, stageId, evidenceHash, agreementEnd + 30 days);
        vm.stopPrank();
    }

    /// The stage is already OPEN (a settled stage opens the next one), so only the submission is needed.
    function _submitOpenStage(uint32 stageId, bytes32 evidenceHash) internal {
        vm.prank(payee);
        registry.submitEvidence(agreementId, stageId, evidenceHash, agreementEnd + 30 days);
    }

    function _deadline() internal view returns (uint64) {
        return uint64(block.timestamp + 1 hours);
    }

    function _att(bytes32 eventId, uint32 stageId, uint8 action, bytes32 evidence, uint64 sequence, uint64 deadline)
        internal
        view
        returns (ReactiveEventRegistry.Attestation memory)
    {
        return ReactiveEventRegistry.Attestation(eventId, agreementId, stageId, action, evidence, sequence, deadline);
    }

    /// The plain APPROVE payload `attest` consumes, at the agreement's next sequence.
    function _approveAtt(uint32 stageId, bytes32 evidence, bytes32 eventId)
        internal
        view
        returns (ReactiveEventRegistry.Attestation memory)
    {
        return _att(eventId, stageId, 1, evidence, registry.nextSequence(agreementId), _deadline());
    }

    function _gatt(
        bytes32 eventId,
        uint32 stageId,
        uint8 action,
        bytes32 evidence,
        uint64 sequence,
        uint64 deadline,
        uint16 releaseBps,
        bytes32 verdict
    ) internal view returns (ReactiveEventRegistry.GradedAttestation memory) {
        return ReactiveEventRegistry.GradedAttestation(
            eventId, agreementId, stageId, action, evidence, sequence, deadline, releaseBps, verdict
        );
    }

    /// The graded APPROVE payload at the agreement's next sequence, with the suite's verdict commitment.
    function _approveGatt(uint32 stageId, bytes32 evidence, bytes32 eventId, uint16 releaseBps)
        internal
        view
        returns (ReactiveEventRegistry.GradedAttestation memory)
    {
        return _gatt(
            eventId, stageId, 1, evidence, registry.nextSequence(agreementId), _deadline(), releaseBps, verdictHash
        );
    }

    /// The plain `attest` payload: `EventAttestation`, no release fraction.
    function _signWith(uint256 key, ReactiveEventRegistry.Attestation memory att) internal view returns (bytes memory) {
        bytes32 structHash = keccak256(
            abi.encode(
                registry.ATTESTATION_TYPEHASH(),
                att.eventId,
                att.agreementId,
                att.milestoneId,
                att.action,
                att.evidenceHash,
                policyHash,
                POLICY_VERSION,
                att.actionSequence,
                att.deadline
            )
        );
        return _sign(key, structHash);
    }

    /// The graded payload: `GradedEventAttestation`, which signs the release fraction and the verdict.
    function _signGradedWith(uint256 key, ReactiveEventRegistry.GradedAttestation memory att)
        internal
        view
        returns (bytes memory)
    {
        bytes32 structHash = keccak256(
            abi.encode(
                registry.GRADED_ATTESTATION_TYPEHASH(),
                att.eventId,
                att.agreementId,
                att.milestoneId,
                att.action,
                att.evidenceHash,
                policyHash,
                POLICY_VERSION,
                att.actionSequence,
                att.deadline,
                att.releaseBps,
                att.verdictHash
            )
        );
        return _sign(key, structHash);
    }

    function _sign(uint256 key, bytes32 structHash) internal view returns (bytes memory) {
        bytes32 digest = keccak256(abi.encodePacked("\x19\x01", registry.domainSeparator(), structHash));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, digest);
        return abi.encodePacked(r, s, v);
    }

    function _stageState(uint32 stageId) internal view returns (ReactiveEventRegistry.State) {
        (ReactiveEventRegistry.State state,,,,) = registry.stages(agreementId, stageId);
        return state;
    }

    /* --------------------------------------------------------------------- full and graded pay */

    /// 10_000 bps is `attest` with APPROVE: the payee is owed the whole stage and the payer nothing.
    function testFullReleasePaysThePayeeTheWholeStage() public {
        _registerSingle();
        bytes32 evidence = keccak256("evidence-full");
        _submit(0, evidence);

        ReactiveEventRegistry.GradedAttestation memory att = _approveGatt(0, evidence, keccak256("evt-full"), 10_000);
        bytes memory sig = _signGradedWith(verifierKey, att);

        vm.expectEmit(true, true, true, true);
        emit StageReleased(agreementId, 0, STAGE, 0, 10_000, verdictHash);
        registry.attestGraded(att, sig);

        assertEq(registry.pendingWithdrawals(payee), STAGE, "payee owed the full stage");
        assertEq(registry.pendingWithdrawals(payer), 0, "nothing comes back to the payer");
        assertEq(uint8(_stageState(0)), uint8(ReactiveEventRegistry.State.SETTLED));

        uint256 before = usdc.balanceOf(payee);
        vm.prank(payee);
        registry.withdraw();
        assertEq(usdc.balanceOf(payee) - before, STAGE);
    }

    /// The measured case: 5000 bps of a 1000-unit stage is 500 to each side, and `withdraw` moves
    /// exactly that, independent of the other party.
    function testHalfReleaseSplitsTheStageAndBothPartiesWithdrawExactlyTheirShare() public {
        _registerSingle();
        bytes32 evidence = keccak256("evidence-half");
        _submit(0, evidence);

        ReactiveEventRegistry.GradedAttestation memory att = _approveGatt(0, evidence, keccak256("evt-half"), 5000);
        bytes memory sig = _signGradedWith(verifierKey, att);

        vm.expectEmit(true, true, true, true);
        emit StageReleased(agreementId, 0, 500e6, 500e6, 5000, verdictHash);
        registry.attestGraded(att, sig);

        assertEq(registry.pendingWithdrawals(payee), 500e6, "payee owed half");
        assertEq(registry.pendingWithdrawals(payer), 500e6, "payer owed the other half");
        assertEq(uint8(_stageState(0)), uint8(ReactiveEventRegistry.State.SETTLED));

        uint256 payeeBefore = usdc.balanceOf(payee);
        vm.prank(payee);
        registry.withdraw();
        assertEq(usdc.balanceOf(payee) - payeeBefore, 500e6, "payee withdraws exactly 500");
        assertEq(registry.pendingWithdrawals(payee), 0);

        uint256 payerBefore = usdc.balanceOf(payer);
        vm.prank(payer);
        registry.withdraw();
        assertEq(usdc.balanceOf(payer) - payerBefore, 500e6, "payer withdraws exactly 500");
        assertEq(registry.pendingWithdrawals(payer), 0);

        // The contract keeps no dust: the escrow for this stage is fully allocated.
        assertEq(usdc.balanceOf(address(registry)), 0);
    }

    /// 0 bps settles the stage with nothing to the payee and the whole amount back to the payer.
    /// It is a settled stage, not a reopened one — the payer's money is recovered, the stage is closed.
    function testZeroReleaseRefundsThePayerInFullAndStillSettles() public {
        _registerSingle();
        bytes32 evidence = keccak256("evidence-none");
        _submit(0, evidence);

        ReactiveEventRegistry.GradedAttestation memory att = _approveGatt(0, evidence, keccak256("evt-none"), 0);
        bytes memory sig = _signGradedWith(verifierKey, att);

        vm.expectEmit(true, true, true, true);
        emit StageReleased(agreementId, 0, 0, STAGE, 0, verdictHash);
        registry.attestGraded(att, sig);

        assertEq(registry.pendingWithdrawals(payee), 0, "nothing to the payee");
        assertEq(registry.pendingWithdrawals(payer), STAGE, "full refund to the payer");
        assertEq(uint8(_stageState(0)), uint8(ReactiveEventRegistry.State.SETTLED), "settled, not reopened");
        assertEq(registry.completedAt(agreementId), block.timestamp, "the stage is closed for good");

        uint256 payeeBefore = usdc.balanceOf(payee);
        vm.prank(payee);
        vm.expectRevert("NOTHING");
        registry.withdraw();
        assertEq(usdc.balanceOf(payee), payeeBefore);

        uint256 payerBefore = usdc.balanceOf(payer);
        vm.prank(payer);
        registry.withdraw();
        assertEq(usdc.balanceOf(payer) - payerBefore, STAGE, "the payer recovers the whole stage");
        assertEq(usdc.balanceOf(address(registry)), 0);
    }

    /// Rounding floors the release, so the sub-basis-point remainder stays with the payer and
    /// `released + refunded` is exactly the stage amount — no dust is stranded.
    function testReleaseRoundsDownAndLeavesNoDustInTheContract() public {
        uint256 amount = 1_000_001;
        uint256[] memory amounts = new uint256[](1);
        amounts[0] = amount;
        usdc.mint(payer, amount);
        bytes32 id2 = keccak256("GRADED-ROUNDING");
        vm.startPrank(payer);
        usdc.approve(address(registry), amount);
        registry.registerAgreement(
            id2,
            payee,
            verifier,
            ReactiveEventRegistry.Policy({
                policyHash: policyHash,
                policyVersion: POLICY_VERSION,
                termEpochs: 53,
                agreementEnd: agreementEnd,
                flags: RELEASE,
                amounts: amounts
            })
        );
        vm.stopPrank();

        bytes32 evidence = keccak256("evidence-round");
        vm.prank(payee);
        registry.acceptAgreement(id2, policyHash);
        vm.startPrank(payee);
        registry.openStage(id2, 0);
        registry.submitEvidence(id2, 0, evidence, agreementEnd + 30 days);
        vm.stopPrank();

        ReactiveEventRegistry.GradedAttestation memory att = ReactiveEventRegistry.GradedAttestation(
            keccak256("evt-round"), id2, 0, 1, evidence, registry.nextSequence(id2), _deadline(), 3333, verdictHash
        );
        registry.attestGraded(att, _signGradedWith(verifierKey, att));

        uint256 expectedReleased = amount * 3333 / BPS; // 333_300
        assertEq(registry.pendingWithdrawals(payee), expectedReleased);
        assertEq(registry.pendingWithdrawals(payer), amount - expectedReleased);
        assertEq(
            registry.pendingWithdrawals(payee) + registry.pendingWithdrawals(payer),
            amount,
            "released + refunded is exact"
        );
    }

    /* ---------------------------------------------------------------------------- guard parity */

    function testRejectsReleaseAboveTenThousand() public {
        _registerSingle();
        bytes32 evidence = keccak256("evidence-bps");
        _submit(0, evidence);

        ReactiveEventRegistry.GradedAttestation memory att = _approveGatt(0, evidence, keccak256("evt-bps"), 10_001);
        bytes memory sig = _signGradedWith(verifierKey, att);

        vm.expectRevert(ReactiveEventRegistry.BadReleaseBps.selector);
        registry.attestGraded(att, sig);

        att.releaseBps = type(uint16).max;
        vm.expectRevert(ReactiveEventRegistry.BadReleaseBps.selector);
        registry.attestGraded(att, sig);

        // Nothing was consumed by the refused calls.
        assertEq(registry.nextSequence(agreementId), att.actionSequence);
        assertEq(uint8(_stageState(0)), uint8(ReactiveEventRegistry.State.SUBMITTED));
        assertEq(registry.pendingWithdrawals(payee), 0);
        assertEq(registry.pendingWithdrawals(payer), 0);
    }

    function testRejectsSignatureFromOutsideTheVerifier() public {
        _registerSingle();
        bytes32 evidence = keccak256("evidence-outsider");
        _submit(0, evidence);

        ReactiveEventRegistry.GradedAttestation memory att = _approveGatt(0, evidence, keccak256("evt-outsider"), 5000);
        bytes memory sig = _signGradedWith(outsiderKey, att);

        vm.expectRevert(ReactiveEventRegistry.BadSignature.selector);
        registry.attestGraded(att, sig);

        assertEq(uint8(_stageState(0)), uint8(ReactiveEventRegistry.State.SUBMITTED));
        assertEq(registry.pendingWithdrawals(payee), 0);
    }

    function testRejectsReplayedGradedAttestation() public {
        _registerSingle();
        bytes32 evidence = keccak256("evidence-replay");
        _submit(0, evidence);

        ReactiveEventRegistry.GradedAttestation memory att = _approveGatt(0, evidence, keccak256("evt-replay"), 5000);
        bytes memory sig = _signGradedWith(verifierKey, att);
        registry.attestGraded(att, sig);
        assertEq(registry.pendingWithdrawals(payee), 500e6);

        vm.expectRevert(ReactiveEventRegistry.ReusedEvent.selector);
        registry.attestGraded(att, sig);
        assertEq(registry.pendingWithdrawals(payee), 500e6, "no second release");
        assertEq(registry.pendingWithdrawals(payer), 500e6, "no second refund");
    }

    function testRejectsWrongEvidenceCommitment() public {
        _registerSingle();
        _submit(0, keccak256("evidence-real"));

        ReactiveEventRegistry.GradedAttestation memory att =
            _approveGatt(0, keccak256("evidence-other"), keccak256("evt-stale"), 5000);
        bytes memory sig = _signGradedWith(verifierKey, att);

        vm.expectRevert(ReactiveEventRegistry.StaleAttestation.selector);
        registry.attestGraded(att, sig);
    }

    function testRejectsWrongSequence() public {
        _registerSingle();
        bytes32 evidence = keccak256("evidence-seq");
        _submit(0, evidence);

        ReactiveEventRegistry.GradedAttestation memory att = _gatt(
            keccak256("evt-seq"), 0, 1, evidence, registry.nextSequence(agreementId) + 1, _deadline(), 5000, verdictHash
        );
        bytes memory sig = _signGradedWith(verifierKey, att);

        vm.expectRevert(ReactiveEventRegistry.BadSequence.selector);
        registry.attestGraded(att, sig);
    }

    function testRejectsExpiredDeadline() public {
        _registerSingle();
        bytes32 evidence = keccak256("evidence-expiry");
        _submit(0, evidence);

        ReactiveEventRegistry.GradedAttestation memory att = _gatt(
            keccak256("evt-expiry"),
            0,
            1,
            evidence,
            registry.nextSequence(agreementId),
            uint64(block.timestamp - 1),
            5000,
            verdictHash
        );
        bytes memory sig = _signGradedWith(verifierKey, att);

        vm.expectRevert(ReactiveEventRegistry.Expired.selector);
        registry.attestGraded(att, sig);
    }

    /// Graded settlement is an APPROVE: a REJECT is refused, and the stage stays SUBMITTED for `attest`.
    function testRejectsGradedSettlementCarryingAReject() public {
        _registerSingle();
        bytes32 evidence = keccak256("evidence-reject");
        _submit(0, evidence);

        ReactiveEventRegistry.GradedAttestation memory att = _gatt(
            keccak256("evt-reject"), 0, 2, evidence, registry.nextSequence(agreementId), _deadline(), 5000, verdictHash
        );
        bytes memory sig = _signGradedWith(verifierKey, att);

        vm.expectRevert(ReactiveEventRegistry.BadState.selector);
        registry.attestGraded(att, sig);

        assertEq(uint8(_stageState(0)), uint8(ReactiveEventRegistry.State.SUBMITTED), "nothing moved");
    }

    function testRejectsGradedSettlementOnAStageThatIsNotSubmitted() public {
        _registerSingle();

        ReactiveEventRegistry.GradedAttestation memory att =
            _gatt(keccak256("evt-locked"), 0, 1, keccak256("evidence-whenever"), 1, _deadline(), 5000, verdictHash);
        bytes memory sig = _signGradedWith(verifierKey, att);

        vm.expectRevert(ReactiveEventRegistry.BadState.selector);
        registry.attestGraded(att, sig);
    }

    /* ---------------------------------------------------- the fraction is the verifier's, not the caller's */

    /// A plain APPROVE signature says "this stage is done". It must not be spendable through
    /// `attestGraded`, or whoever sends the transaction picks the split.
    function testRejectsAPlainApprovalSignatureInTheGradedPath() public {
        _registerSingle();
        bytes32 evidence = keccak256("evidence-plain-approval");
        _submit(0, evidence);

        ReactiveEventRegistry.Attestation memory plain = _approveAtt(0, evidence, keccak256("evt-plain-approval"));
        bytes memory plainSig = _signWith(verifierKey, plain);

        ReactiveEventRegistry.GradedAttestation memory graded =
            _approveGatt(0, evidence, keccak256("evt-plain-approval"), 10_000);

        vm.expectRevert(ReactiveEventRegistry.BadSignature.selector);
        registry.attestGraded(graded, plainSig);

        assertEq(registry.pendingWithdrawals(payee), 0, "the caller cannot pay the payee");
        assertEq(registry.pendingWithdrawals(payer), 0, "the caller cannot refund the payer");
        assertEq(uint8(_stageState(0)), uint8(ReactiveEventRegistry.State.SUBMITTED));

        // The same signature is still valid for what it actually authorised.
        registry.attest(plain, plainSig);
        assertEq(registry.pendingWithdrawals(payee), STAGE);
    }

    /// A graded signature is not a plain approval either: it cannot settle a stage in full via `attest`.
    function testRejectsAGradedSignatureInThePlainAttestPath() public {
        _registerSingle();
        bytes32 evidence = keccak256("evidence-graded-only");
        _submit(0, evidence);

        ReactiveEventRegistry.Attestation memory plain = _approveAtt(0, evidence, keccak256("evt-graded-only"));
        ReactiveEventRegistry.GradedAttestation memory graded =
            _approveGatt(0, evidence, keccak256("evt-graded-only"), 4000);
        bytes memory gradedSig = _signGradedWith(verifierKey, graded);

        vm.expectRevert(ReactiveEventRegistry.BadSignature.selector);
        registry.attest(plain, gradedSig);

        assertEq(registry.pendingWithdrawals(payee), 0);
        assertEq(uint8(_stageState(0)), uint8(ReactiveEventRegistry.State.SUBMITTED));
    }

    /// The verifier signed 5000; submitting the same signature at 7500 is a different digest.
    function testRejectsAFractionTheVerifierDidNotSign() public {
        _registerSingle();
        bytes32 evidence = keccak256("evidence-tampered-bps");
        _submit(0, evidence);

        ReactiveEventRegistry.GradedAttestation memory att =
            _approveGatt(0, evidence, keccak256("evt-tampered-bps"), 5000);
        bytes memory sig = _signGradedWith(verifierKey, att);

        att.releaseBps = 7500;
        vm.expectRevert(ReactiveEventRegistry.BadSignature.selector);
        registry.attestGraded(att, sig);

        att.releaseBps = 5000;
        registry.attestGraded(att, sig);
        assertEq(registry.pendingWithdrawals(payee), 500e6);
    }

    /// The verdict commitment is signed too: swapping the reasoning behind a signed fraction fails.
    function testRejectsAVerdictHashTheVerifierDidNotSign() public {
        _registerSingle();
        bytes32 evidence = keccak256("evidence-tampered-verdict");
        _submit(0, evidence);

        ReactiveEventRegistry.GradedAttestation memory att =
            _approveGatt(0, evidence, keccak256("evt-tampered-verdict"), 5000);
        bytes memory sig = _signGradedWith(verifierKey, att);

        att.verdictHash = keccak256("verdict:different");
        vm.expectRevert(ReactiveEventRegistry.BadSignature.selector);
        registry.attestGraded(att, sig);
    }

    /// The signed verdict is the one recorded in the settlement event.
    function testSettlementEventCarriesTheSignedVerdict() public {
        _registerSingle();
        bytes32 evidence = keccak256("evidence-verdict");
        _submit(0, evidence);

        bytes32 verdict = keccak256("verdict:40pct:clause 2 unmet");
        ReactiveEventRegistry.GradedAttestation memory att = _gatt(
            keccak256("evt-verdict"), 0, 1, evidence, registry.nextSequence(agreementId), _deadline(), 4000, verdict
        );

        vm.expectEmit(true, true, true, true);
        emit StageReleased(agreementId, 0, 400e6, 600e6, 4000, verdict);
        registry.attestGraded(att, _signGradedWith(verifierKey, att));
    }

    /// The typehash the juror signs is pinned to its preimage, and it is not the plain typehash.
    function testGradedTypehashIsPublishedAndDistinctFromThePlainOne() public view {
        assertEq(keccak256(bytes(GRADED_PREIMAGE)), registry.GRADED_ATTESTATION_TYPEHASH());
        assertTrue(registry.GRADED_ATTESTATION_TYPEHASH() != registry.ATTESTATION_TYPEHASH());
        assertEq(registry.ATTESTATION_TYPEHASH(), 0xbd98049b22aa4d02df4b7ba3637fc2429ddadf184222859ef0f55f0808bfe984);
        assertFalse(registry.GRADED_ATTESTATION_TYPEHASH() == bytes32(0));
    }

    /* ---------------------------------------------------------------- multi-stage and parity */

    /// A record-only policy (no FLAG_RELEASE_ON_APPROVAL) settles graded without moving money, exactly as
    /// `attest` does: graded settlement is a split, not a licence to pay a policy that never pays.
    function testGradedSettlementRespectsRecordOnlyPolicy() public {
        _register(1, STAGE, 0);
        bytes32 evidence = keccak256("evidence-record");
        _submit(0, evidence);

        ReactiveEventRegistry.GradedAttestation memory att = _approveGatt(0, evidence, keccak256("evt-record"), 5000);
        registry.attestGraded(att, _signGradedWith(verifierKey, att));

        assertEq(uint8(_stageState(0)), uint8(ReactiveEventRegistry.State.SETTLED));
        assertEq(registry.pendingWithdrawals(payee), 0);
        assertEq(registry.pendingWithdrawals(payer), 0);
    }

    /// The regression the refactor must not break: plain single-verifier `attest` still settles in full.
    function testPlainAttestStillSettlesInFullAfterTheRefactor() public {
        _registerSingle();
        bytes32 evidence = keccak256("evidence-plain");
        _submit(0, evidence);

        ReactiveEventRegistry.Attestation memory att = _approveAtt(0, evidence, keccak256("evt-plain"));
        registry.attest(att, _signWith(verifierKey, att));

        assertEq(registry.pendingWithdrawals(payee), STAGE);
        assertEq(registry.pendingWithdrawals(payer), 0);
        assertEq(uint8(_stageState(0)), uint8(ReactiveEventRegistry.State.SETTLED));
    }

    /// Full agreement completes across graded stages: each settles at 5000 bps, the second opens
    /// automatically, and `AgreementCompleted` fires once with `completedAt` set.
    function testAgreementCompletesAcrossGradedStages() public {
        _registerTwoStage();

        bytes32 evidence0 = keccak256("graded-0");
        _submit(0, evidence0);

        ReactiveEventRegistry.GradedAttestation memory att = _approveGatt(0, evidence0, keccak256("graded-evt-0"), 5000);
        bytes memory sig = _signGradedWith(verifierKey, att);
        vm.expectEmit(true, true, true, true);
        emit StageReleased(agreementId, 0, 500e6, 500e6, 5000, verdictHash);
        registry.attestGraded(att, sig);

        // Graded settlement opens the next stage like a paid approval does (spec v0.2 §6).
        assertEq(uint8(_stageState(1)), uint8(ReactiveEventRegistry.State.OPEN));
        assertEq(registry.completedAt(agreementId), 0, "one of two graded stages is not completion");

        bytes32 evidence1 = keccak256("graded-1");
        _submitOpenStage(1, evidence1);

        ReactiveEventRegistry.GradedAttestation memory att1 =
            _approveGatt(1, evidence1, keccak256("graded-evt-1"), 5000);

        vm.expectEmit(true, false, false, true);
        emit AgreementCompleted(agreementId, uint64(block.timestamp));
        registry.attestGraded(att1, _signGradedWith(verifierKey, att1));

        assertEq(registry.settledStages(agreementId), 2);
        assertEq(registry.completedAt(agreementId), block.timestamp);
        assertEq(registry.pendingWithdrawals(payee), 1_000e6, "half of both stages");
        assertEq(registry.pendingWithdrawals(payer), 1_000e6, "the other half of both stages");
        assertEq(uint8(_stageState(1)), uint8(ReactiveEventRegistry.State.SETTLED));
    }

    /// A graded settlement emits the ordinary ExecutionReceipt too, so consumers see one receipt per
    /// settled stage whichever path settled it.
    function testGradedSettlementEmitsTheExecutionReceipt() public {
        _registerSingle();
        bytes32 evidence = keccak256("evidence-receipt");
        _submit(0, evidence);

        ReactiveEventRegistry.GradedAttestation memory att = _approveGatt(0, evidence, keccak256("evt-receipt"), 8500);

        vm.expectEmit(true, true, true, true);
        emit ExecutionReceipt(agreementId, 0, keccak256("evt-receipt"), 1, evidence, 2, uint64(block.timestamp));
        registry.attestGraded(att, _signGradedWith(verifierKey, att));

        assertEq(registry.pendingWithdrawals(payee), 850e6, "the brief's 85% case");
        assertEq(registry.pendingWithdrawals(payer), 150e6);
    }

    function testBpsDenominatorIsTenThousand() public view {
        assertEq(registry.BPS_DENOMINATOR(), 10_000);
    }
}
