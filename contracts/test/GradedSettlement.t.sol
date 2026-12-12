// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import { Test } from "forge-std/Test.sol";
import { IERC20, ReactiveEventRegistry } from "../src/ReactiveEventRegistry.sol";
import { MockUSDC } from "./MockUSDC.sol";

/// @notice Graded settlement: a stage can settle for a fraction of its amount, paying the payee
///         `releaseBps` and returning the undelivered remainder to the payer. `0` is a full refund
///         that still settles the stage (it does not reopen it); `10_000` is `attest` with APPROVE.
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

    /// @dev Stage worth 1000 units (1000e6 USDC) — the brief's "5000 on a 1000-unit stage".
    uint256 internal constant STAGE = 1000e6;

    uint64 internal agreementEnd;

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
        bytes32 indexed agreementId, uint32 indexed stageId, uint256 released, uint256 refunded, uint16 releaseBps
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
        vm.startPrank(payee);
        registry.openStage(agreementId, stageId);
        registry.submitEvidence(agreementId, stageId, evidenceHash, agreementEnd + 30 days);
        vm.stopPrank();
    }

    function _submitAuto(uint32 stageId, bytes32 evidenceHash) internal {
        vm.prank(payee);
        registry.submitEvidence(agreementId, stageId, evidenceHash, agreementEnd + 30 days);
    }

    function _att(bytes32 eventId, uint32 stageId, uint8 action, bytes32 evidence, uint64 sequence, uint64 deadline)
        internal
        view
        returns (ReactiveEventRegistry.Attestation memory)
    {
        return ReactiveEventRegistry.Attestation(eventId, agreementId, stageId, action, evidence, sequence, deadline);
    }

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
        bytes32 digest = keccak256(abi.encodePacked("\x19\x01", registry.domainSeparator(), structHash));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, digest);
        return abi.encodePacked(r, s, v);
    }

    /// A fresh APPROVE attestation at the agreement's next sequence, signed by the verifier.
    function _approveAtt(uint32 stageId, bytes32 evidence, bytes32 eventId)
        internal
        view
        returns (ReactiveEventRegistry.Attestation memory)
    {
        return
            _att(eventId, stageId, 1, evidence, registry.nextSequence(agreementId), uint64(block.timestamp + 1 hours));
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

        ReactiveEventRegistry.Attestation memory att = _att(
            keccak256("evt-full"), 0, 1, evidence, registry.nextSequence(agreementId), uint64(block.timestamp + 1 hours)
        );
        bytes memory sig = _signWith(verifierKey, att);

        vm.expectEmit(true, true, true, true);
        emit StageReleased(agreementId, 0, STAGE, 0, 10_000);
        registry.attestGraded(att, sig, 10_000);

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

        ReactiveEventRegistry.Attestation memory att = _att(
            keccak256("evt-half"), 0, 1, evidence, registry.nextSequence(agreementId), uint64(block.timestamp + 1 hours)
        );
        bytes memory sig = _signWith(verifierKey, att);

        vm.expectEmit(true, true, true, true);
        emit StageReleased(agreementId, 0, 500e6, 500e6, 5000);
        registry.attestGraded(att, sig, 5000);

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

        ReactiveEventRegistry.Attestation memory att = _att(
            keccak256("evt-none"), 0, 1, evidence, registry.nextSequence(agreementId), uint64(block.timestamp + 1 hours)
        );
        bytes memory sig = _signWith(verifierKey, att);

        vm.expectEmit(true, true, true, true);
        emit StageReleased(agreementId, 0, 0, STAGE, 0);
        registry.attestGraded(att, sig, 0);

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
        _registerSingle();
        bytes32 evidence = keccak256("evidence-round");
        _submit(0, evidence);

        // 1000e6 * 3333 / 10000 = 333.3e6 exactly, so use an amount that does not divide cleanly.
        uint256 amount = 1_000_001;
        uint256[] memory amounts = new uint256[](1);
        amounts[0] = amount;
        usdc.mint(payer, amount);
        vm.startPrank(payer);
        usdc.approve(address(registry), amount);
        bytes32 id2 = keccak256("GRADED-ROUNDING");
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

        vm.startPrank(payee);
        registry.openStage(id2, 0);
        registry.submitEvidence(id2, 0, evidence, agreementEnd + 30 days);
        vm.stopPrank();

        ReactiveEventRegistry.Attestation memory att = ReactiveEventRegistry.Attestation(
            keccak256("evt-round"), id2, 0, 1, evidence, registry.nextSequence(id2), uint64(block.timestamp + 1 hours)
        );
        registry.attestGraded(att, _signWith(verifierKey, att), 3333);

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

        ReactiveEventRegistry.Attestation memory att = _att(
            keccak256("evt-bps"), 0, 1, evidence, registry.nextSequence(agreementId), uint64(block.timestamp + 1 hours)
        );
        bytes memory sig = _signWith(verifierKey, att);

        vm.expectRevert(ReactiveEventRegistry.BadReleaseBps.selector);
        registry.attestGraded(att, sig, 10_001);

        vm.expectRevert(ReactiveEventRegistry.BadReleaseBps.selector);
        registry.attestGraded(att, sig, type(uint16).max);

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

        ReactiveEventRegistry.Attestation memory att = _att(
            keccak256("evt-outsider"),
            0,
            1,
            evidence,
            registry.nextSequence(agreementId),
            uint64(block.timestamp + 1 hours)
        );

        bytes memory sig = _signWith(outsiderKey, att);

        vm.expectRevert(ReactiveEventRegistry.BadSignature.selector);
        registry.attestGraded(att, sig, 5000);

        assertEq(uint8(_stageState(0)), uint8(ReactiveEventRegistry.State.SUBMITTED));
        assertEq(registry.pendingWithdrawals(payee), 0);
    }

    function testRejectsReplayedGradedAttestation() public {
        _registerSingle();
        bytes32 evidence = keccak256("evidence-replay");
        _submit(0, evidence);

        ReactiveEventRegistry.Attestation memory att = _att(
            keccak256("evt-replay"),
            0,
            1,
            evidence,
            registry.nextSequence(agreementId),
            uint64(block.timestamp + 1 hours)
        );
        bytes memory sig = _signWith(verifierKey, att);
        registry.attestGraded(att, sig, 5000);
        assertEq(registry.pendingWithdrawals(payee), 500e6);

        vm.expectRevert(ReactiveEventRegistry.ReusedEvent.selector);
        registry.attestGraded(att, sig, 5000);
        assertEq(registry.pendingWithdrawals(payee), 500e6, "no second release");
        assertEq(registry.pendingWithdrawals(payer), 500e6, "no second refund");
    }

    function testRejectsWrongEvidenceCommitment() public {
        _registerSingle();
        bytes32 evidence = keccak256("evidence-real");
        _submit(0, evidence);

        ReactiveEventRegistry.Attestation memory att = _att(
            keccak256("evt-stale"),
            0,
            1,
            keccak256("evidence-other"),
            registry.nextSequence(agreementId),
            uint64(block.timestamp + 1 hours)
        );

        bytes memory sig = _signWith(verifierKey, att);

        vm.expectRevert(ReactiveEventRegistry.StaleAttestation.selector);
        registry.attestGraded(att, sig, 5000);
    }

    function testRejectsWrongSequence() public {
        _registerSingle();
        bytes32 evidence = keccak256("evidence-seq");
        _submit(0, evidence);

        ReactiveEventRegistry.Attestation memory att = _att(
            keccak256("evt-seq"),
            0,
            1,
            evidence,
            registry.nextSequence(agreementId) + 1,
            uint64(block.timestamp + 1 hours)
        );

        bytes memory sig = _signWith(verifierKey, att);

        vm.expectRevert(ReactiveEventRegistry.BadSequence.selector);
        registry.attestGraded(att, sig, 5000);
    }

    function testRejectsExpiredDeadline() public {
        _registerSingle();
        bytes32 evidence = keccak256("evidence-expiry");
        _submit(0, evidence);

        ReactiveEventRegistry.Attestation memory att = _att(
            keccak256("evt-expiry"), 0, 1, evidence, registry.nextSequence(agreementId), uint64(block.timestamp - 1)
        );

        bytes memory sig = _signWith(verifierKey, att);

        vm.expectRevert(ReactiveEventRegistry.Expired.selector);
        registry.attestGraded(att, sig, 5000);
    }

    /// Graded settlement is an APPROVE: a REJECT is refused, and the stage stays SUBMITTED for `attest`.
    function testRejectsGradedSettlementCarryingAReject() public {
        _registerSingle();
        bytes32 evidence = keccak256("evidence-reject");
        _submit(0, evidence);

        ReactiveEventRegistry.Attestation memory att = _att(
            keccak256("evt-reject"),
            0,
            2,
            evidence,
            registry.nextSequence(agreementId),
            uint64(block.timestamp + 1 hours)
        );

        bytes memory sig = _signWith(verifierKey, att);

        vm.expectRevert(ReactiveEventRegistry.BadState.selector);
        registry.attestGraded(att, sig, 5000);

        assertEq(uint8(_stageState(0)), uint8(ReactiveEventRegistry.State.SUBMITTED), "nothing moved");
    }

    function testRejectsGradedSettlementOnAStageThatIsNotSubmitted() public {
        _registerSingle();

        ReactiveEventRegistry.Attestation memory att =
            _att(keccak256("evt-locked"), 0, 1, keccak256("evidence-whenever"), 1, uint64(block.timestamp + 1 hours));

        bytes memory sig = _signWith(verifierKey, att);

        vm.expectRevert(ReactiveEventRegistry.BadState.selector);
        registry.attestGraded(att, sig, 5000);
    }

    /* ---------------------------------------------------------------- multi-stage and parity */

    /// A record-only policy (no FLAG_RELEASE_ON_APPROVAL) settles graded without moving money, exactly as
    /// `attest` does: graded settlement is a split, not a licence to pay a policy that never pays.
    function testGradedSettlementRespectsRecordOnlyPolicy() public {
        _register(1, STAGE, 0);
        bytes32 evidence = keccak256("evidence-record");
        _submit(0, evidence);

        ReactiveEventRegistry.Attestation memory att = _approveAtt(0, evidence, keccak256("evt-record"));
        registry.attestGraded(att, _signWith(verifierKey, att), 5000);

        assertEq(uint8(_stageState(0)), uint8(ReactiveEventRegistry.State.SETTLED));
        assertEq(registry.pendingWithdrawals(payee), 0);
        assertEq(registry.pendingWithdrawals(payer), 0);
    }

    /// The regression the refactor must not break: plain single-verifier `attest` still settles in full.
    function testPlainAttestStillSettlesInFullAfterTheRefactor() public {
        _registerSingle();
        bytes32 evidence = keccak256("evidence-plain");
        _submit(0, evidence);

        ReactiveEventRegistry.Attestation memory att = _att(
            keccak256("evt-plain"),
            0,
            1,
            evidence,
            registry.nextSequence(agreementId),
            uint64(block.timestamp + 1 hours)
        );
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

        ReactiveEventRegistry.Attestation memory att = _att(
            keccak256("graded-evt-0"),
            0,
            1,
            evidence0,
            registry.nextSequence(agreementId),
            uint64(block.timestamp + 1 hours)
        );
        bytes memory sig = _signWith(verifierKey, att);
        vm.expectEmit(true, true, true, true);
        emit StageReleased(agreementId, 0, 500e6, 500e6, 5000);
        registry.attestGraded(att, sig, 5000);

        // Graded settlement opens the next stage like a paid approval does (spec v0.2 §6).
        assertEq(uint8(_stageState(1)), uint8(ReactiveEventRegistry.State.OPEN));
        assertEq(registry.completedAt(agreementId), 0, "one of two graded stages is not completion");

        bytes32 evidence1 = keccak256("graded-1");
        _submitAuto(1, evidence1);

        ReactiveEventRegistry.Attestation memory att1 = _att(
            keccak256("graded-evt-1"),
            1,
            1,
            evidence1,
            registry.nextSequence(agreementId),
            uint64(block.timestamp + 1 hours)
        );
        bytes memory sig1 = _signWith(verifierKey, att1);

        vm.expectEmit(true, false, false, true);
        emit AgreementCompleted(agreementId, uint64(block.timestamp));
        registry.attestGraded(att1, sig1, 5000);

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

        ReactiveEventRegistry.Attestation memory att = _att(
            keccak256("evt-receipt"),
            0,
            1,
            evidence,
            registry.nextSequence(agreementId),
            uint64(block.timestamp + 1 hours)
        );

        vm.expectEmit(true, true, true, true);
        emit ExecutionReceipt(agreementId, 0, keccak256("evt-receipt"), 1, evidence, 2, uint64(block.timestamp));
        registry.attestGraded(att, _signWith(verifierKey, att), 8500);

        assertEq(registry.pendingWithdrawals(payee), 850e6, "the brief's 85% case");
        assertEq(registry.pendingWithdrawals(payer), 150e6);
    }

    function testBpsDenominatorIsTenThousand() public view {
        assertEq(registry.BPS_DENOMINATOR(), 10_000);
    }
}
