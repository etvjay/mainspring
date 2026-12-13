// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import { Test, Vm } from "forge-std/Test.sol";
import { IERC20, ReactiveEventRegistry } from "../src/ReactiveEventRegistry.sol";
import { FlakyUSDC, MockUSDC, RejectingUSDC } from "./MockUSDC.sol";

contract ReactiveEventRegistryTest is Test {
    ReactiveEventRegistry internal registry;
    MockUSDC internal usdc;

    address internal payer = address(0xC11E);
    address internal payee = address(0xC047);
    address internal verifier;
    address internal outsider = address(0xBAD);

    uint256 internal verifierKey = 0xA11CE;
    bytes32 internal agreementId = keccak256("AGREEMENT-1");
    bytes32 internal invoiceId = keccak256("INVOICE-1");
    bytes32 internal policyHash = keccak256("policy:v1");
    uint32 internal constant POLICY_VERSION = 1;
    uint64 internal agreementEnd = uint64(block.timestamp + 10 days);
    uint8 internal constant RELEASE = 1;

    event StageRejected(
        bytes32 indexed agreementId,
        uint32 indexed stageId,
        bytes32 indexed eventId,
        bytes32 evidenceHash,
        uint64 evidenceExpiresAt,
        uint64 actionSequence,
        uint64 timestamp
    );

    event AgreementCompleted(bytes32 indexed agreementId, uint64 timestamp);

    event AgreementAccepted(bytes32 indexed agreementId, address indexed payee, bytes32 termsHash, uint64 timestamp);

    event DocumentPackCommitted(bytes32 indexed agreementId, bytes32 packHash, uint64 timestamp);

    event ExecutionReceipt(
        bytes32 indexed agreementId,
        uint32 indexed stageId,
        bytes32 indexed eventId,
        uint8 action,
        bytes32 evidenceHash,
        uint64 actionSequence,
        uint64 timestamp
    );

    function setUp() public {
        usdc = new MockUSDC();
        registry = new ReactiveEventRegistry(IERC20(address(usdc)));
        verifier = vm.addr(verifierKey);
        usdc.mint(payer, 1_000e6);
        vm.prank(payer);
        usdc.approve(address(registry), 1_000e6);
    }

    function _amounts(uint256[] memory amounts) internal pure returns (uint256[] memory) {
        return amounts;
    }

    function _policy(uint256[] memory amounts, uint8 flags)
        internal
        view
        returns (ReactiveEventRegistry.Policy memory)
    {
        return ReactiveEventRegistry.Policy({
            policyHash: policyHash,
            policyVersion: POLICY_VERSION,
            termEpochs: 53,
            agreementEnd: agreementEnd,
            flags: flags,
            amounts: amounts
        });
    }

    /// Two stages, 100 each: the two-milestone split-payment application.
    function _registerTwoStage() internal {
        uint256[] memory amounts = new uint256[](2);
        amounts[0] = 100e6;
        amounts[1] = 100e6;
        vm.prank(payer);
        registry.registerAgreement(agreementId, payee, verifier, _policy(amounts, RELEASE));
    }

    /// One stage, 250: a one-shot invoice — same registry, different policy data.
    function _registerInvoice() internal {
        uint256[] memory amounts = new uint256[](1);
        amounts[0] = 250e6;
        vm.prank(payer);
        registry.registerAgreement(invoiceId, payee, verifier, _policy(amounts, RELEASE));
    }

    /// The payee countersigns the registered terms. Every payee action is gated on this.
    function _accept(bytes32 id) internal {
        if (registry.isAccepted(id)) return;
        vm.prank(payee);
        registry.acceptAgreement(id, policyHash);
    }

    function _submit(bytes32 id, uint32 stageId, bytes32 evidenceHash) internal {
        _accept(id);
        vm.startPrank(payee);
        registry.openStage(id, stageId);
        registry.submitEvidence(id, stageId, evidenceHash, agreementEnd + 30 days);
        vm.stopPrank();
    }

    /// Three stages, 100 each — enough to prove exactly one stage opens per settlement.
    function _registerThreeStage() internal {
        uint256[] memory amounts = new uint256[](3);
        amounts[0] = 100e6;
        amounts[1] = 100e6;
        amounts[2] = 100e6;
        vm.prank(payer);
        registry.registerAgreement(agreementId, payee, verifier, _policy(amounts, RELEASE));
    }

    function _stageState(bytes32 id, uint32 stageId) internal view returns (ReactiveEventRegistry.State) {
        (ReactiveEventRegistry.State state,,,,) = registry.stages(id, stageId);
        return state;
    }

    /// Approve a SUBMITTED stage at the next action sequence.
    function _approve(bytes32 id, uint32 stageId, bytes32 evidenceHash, bytes32 eventId) internal {
        uint64 deadline = uint64(block.timestamp + 1 hours);
        uint64 seq = registry.nextSequence(id);
        bytes memory sig = _sign(id, eventId, stageId, 1, evidenceHash, seq, deadline);
        registry.attest(_att(eventId, id, stageId, 1, evidenceHash, seq, deadline), sig);
    }

    function _reject(bytes32 id, uint32 stageId, bytes32 evidenceHash, bytes32 eventId) internal {
        uint64 deadline = uint64(block.timestamp + 1 hours);
        uint64 seq = registry.nextSequence(id);
        bytes memory sig = _sign(id, eventId, stageId, 2, evidenceHash, seq, deadline);
        registry.attest(_att(eventId, id, stageId, 2, evidenceHash, seq, deadline), sig);
    }

    function _sign(
        bytes32 id,
        bytes32 eventId,
        uint32 stageId,
        uint8 action,
        bytes32 evidenceHash,
        uint64 sequence,
        uint64 deadline
    ) internal view returns (bytes memory) {
        return _signFor(registry, id, eventId, stageId, action, evidenceHash, sequence, deadline);
    }

    function _signFor(
        ReactiveEventRegistry target,
        bytes32 id,
        bytes32 eventId,
        uint32 stageId,
        uint8 action,
        bytes32 evidenceHash,
        uint64 sequence,
        uint64 deadline
    ) internal view returns (bytes memory) {
        bytes32 structHash = keccak256(
            abi.encode(
                target.ATTESTATION_TYPEHASH(),
                eventId,
                id,
                stageId,
                action,
                evidenceHash,
                policyHash,
                POLICY_VERSION,
                sequence,
                deadline
            )
        );
        bytes32 digest = keccak256(abi.encodePacked("\x19\x01", target.domainSeparator(), structHash));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(verifierKey, digest);
        return abi.encodePacked(r, s, v);
    }

    function _att(
        bytes32 eventId,
        bytes32 id,
        uint32 stageId,
        uint8 action,
        bytes32 evidence,
        uint64 sequence,
        uint64 deadline
    ) internal pure returns (ReactiveEventRegistry.Attestation memory) {
        return ReactiveEventRegistry.Attestation(eventId, id, stageId, action, evidence, sequence, deadline);
    }

    function testSplitPaymentPolicySettlesStageByStage() public {
        _registerTwoStage();
        bytes32 evidence0 = keccak256("evidence-0");
        _submit(agreementId, 0, evidence0);

        uint64 deadline = uint64(block.timestamp + 1 hours);
        bytes32 eventId = keccak256("evt-0");
        bytes memory sig = _sign(agreementId, eventId, 0, 1, evidence0, 2, deadline);

        vm.expectEmit(true, true, true, true);
        emit ExecutionReceipt(agreementId, 0, eventId, 1, evidence0, 2, uint64(block.timestamp));
        registry.attest(_att(eventId, agreementId, 0, 1, evidence0, 2, deadline), sig);

        assertEq(registry.pendingWithdrawals(payee), 100e6);
        // Payment opens stage 1 (spec v0.2 §6); no second transaction.
        (ReactiveEventRegistry.State secondStage,,,,) = registry.stages(agreementId, 1);
        assertEq(uint8(secondStage), uint8(ReactiveEventRegistry.State.OPEN));
        assertEq(registry.completedAt(agreementId), 0, "one of two stages settled is not completion");
    }

    function testInvoicePolicySettlesSingleStageInFull() public {
        _registerInvoice();
        bytes32 evidence = keccak256("invoice-pdf");
        _submit(invoiceId, 0, evidence);

        uint64 deadline = uint64(block.timestamp + 1 hours);
        bytes32 eventId = keccak256("invoice-evt");
        bytes memory sig = _sign(invoiceId, eventId, 0, 1, evidence, 2, deadline);
        registry.attest(_att(eventId, invoiceId, 0, 1, evidence, 2, deadline), sig);

        vm.prank(payee);
        registry.withdraw();
        assertEq(usdc.balanceOf(payee), 250e6);
    }

    function testTwoPoliciesCoexistInOneDeployment() public {
        _registerTwoStage();
        _registerInvoice();

        _submit(agreementId, 0, keccak256("a0"));
        _submit(invoiceId, 0, keccak256("i0"));

        uint64 deadline = uint64(block.timestamp + 1 hours);
        bytes memory sigA = _sign(agreementId, keccak256("a-evt"), 0, 1, keccak256("a0"), 2, deadline);
        registry.attest(_att(keccak256("a-evt"), agreementId, 0, 1, keccak256("a0"), 2, deadline), sigA);
        bytes memory sigI = _sign(invoiceId, keccak256("i-evt"), 0, 1, keccak256("i0"), 2, deadline);
        registry.attest(_att(keccak256("i-evt"), invoiceId, 0, 1, keccak256("i0"), 2, deadline), sigI);

        assertEq(registry.pendingWithdrawals(payee), 350e6);
    }

    function testPolicyWithoutReleaseRecordsWithoutPaying() public {
        uint256[] memory amounts = new uint256[](1);
        amounts[0] = 500e6;
        vm.prank(payer);
        registry.registerAgreement(agreementId, payee, verifier, _policy(amounts, 0));

        bytes32 evidence = keccak256("sla-report");
        _submit(agreementId, 0, evidence);
        uint64 deadline = uint64(block.timestamp + 1 hours);
        bytes32 eventId = keccak256("sla-evt");
        bytes memory sig = _sign(agreementId, eventId, 0, 1, evidence, 2, deadline);
        registry.attest(_att(eventId, agreementId, 0, 1, evidence, 2, deadline), sig);

        (ReactiveEventRegistry.State settled,,,,) = registry.stages(agreementId, 0);
        assertEq(uint8(settled), uint8(ReactiveEventRegistry.State.SETTLED));
        assertEq(registry.pendingWithdrawals(payee), 0);
    }

    function testRejectionReopensStageAndLeavesFundsEscrowed() public {
        _registerTwoStage();
        bytes32 evidence = keccak256("a0");
        _submit(agreementId, 0, evidence);
        uint64 deadline = uint64(block.timestamp + 1 hours);
        bytes32 eventId = keccak256("reject-evt");
        bytes memory sig = _sign(agreementId, eventId, 0, 2, evidence, 2, deadline);
        registry.attest(_att(eventId, agreementId, 0, 2, evidence, 2, deadline), sig);

        // Spec v0.2 §6: SUBMITTED -> OPEN on REJECT, so a new submission is possible.
        (ReactiveEventRegistry.State reopened,,,,) = registry.stages(agreementId, 0);
        assertEq(uint8(reopened), uint8(ReactiveEventRegistry.State.OPEN));
        assertEq(registry.pendingWithdrawals(payee), 0);
        (, uint256 escrowed,,,) = registry.stages(agreementId, 0);
        assertEq(escrowed, 100e6);
    }

    function testRejectsTermAboveCap() public {
        uint256[] memory amounts = new uint256[](2);
        amounts[0] = 100e6;
        amounts[1] = 100e6;
        ReactiveEventRegistry.Policy memory p = _policy(amounts, RELEASE);
        p.termEpochs = 54;
        vm.prank(payer);
        vm.expectRevert(ReactiveEventRegistry.TermTooLong.selector);
        registry.registerAgreement(agreementId, payee, verifier, p);
    }

    function testAcceptsMaximumTerm() public {
        _registerTwoStage();
        (,,,,, uint32 stageCount, uint32 termEpochs,,,,) = registry.agreements(agreementId);
        assertEq(stageCount, 2);
        assertEq(termEpochs, 53);
    }

    function testRejectsEmptyPolicy() public {
        uint256[] memory amounts = new uint256[](0);
        vm.prank(payer);
        vm.expectRevert(ReactiveEventRegistry.BadPolicy.selector);
        registry.registerAgreement(agreementId, payee, verifier, _policy(amounts, RELEASE));
    }

    function testRejectsZeroAmountStage() public {
        uint256[] memory amounts = new uint256[](2);
        amounts[0] = 100e6;
        vm.prank(payer);
        vm.expectRevert(ReactiveEventRegistry.ZeroAmount.selector);
        registry.registerAgreement(agreementId, payee, verifier, _policy(amounts, RELEASE));
    }

    function testRejectsShortEvidenceExpiry() public {
        _registerTwoStage();
        _accept(agreementId);
        vm.startPrank(payee);
        registry.openStage(agreementId, 0);
        vm.expectRevert(ReactiveEventRegistry.EvidenceExpiryTooShort.selector);
        registry.submitEvidence(agreementId, 0, keccak256("e"), agreementEnd + 29 days);
        vm.stopPrank();
    }

    function testRejectsReplayedEvent() public {
        _registerTwoStage();
        bytes32 evidence = keccak256("a0");
        _submit(agreementId, 0, evidence);
        uint64 deadline = uint64(block.timestamp + 1 hours);
        bytes32 eventId = keccak256("evt");
        bytes memory sig = _sign(agreementId, eventId, 0, 1, evidence, 2, deadline);
        registry.attest(_att(eventId, agreementId, 0, 1, evidence, 2, deadline), sig);

        vm.expectRevert(ReactiveEventRegistry.ReusedEvent.selector);
        registry.attest(_att(eventId, agreementId, 0, 1, evidence, 2, deadline), sig);
    }

    function testRejectsBadSequence() public {
        _registerTwoStage();
        bytes32 evidence = keccak256("a0");
        _submit(agreementId, 0, evidence);
        uint64 deadline = uint64(block.timestamp + 1 hours);
        bytes32 eventId = keccak256("e1");
        bytes memory sig = _sign(agreementId, eventId, 0, 1, evidence, 9, deadline);
        vm.expectRevert(ReactiveEventRegistry.BadSequence.selector);
        registry.attest(_att(eventId, agreementId, 0, 1, evidence, 9, deadline), sig);
    }

    function testRejectsExpiredAttestation() public {
        _registerTwoStage();
        bytes32 evidence = keccak256("a0");
        _submit(agreementId, 0, evidence);
        uint64 deadline = uint64(block.timestamp);
        bytes32 eventId = keccak256("e2");
        bytes memory sig = _sign(agreementId, eventId, 0, 1, evidence, 2, deadline);
        vm.warp(block.timestamp + 1);
        vm.expectRevert(ReactiveEventRegistry.Expired.selector);
        registry.attest(_att(eventId, agreementId, 0, 1, evidence, 2, deadline), sig);
    }

    function testRejectsWrongSigner() public {
        _registerTwoStage();
        bytes32 evidence = keccak256("a0");
        _submit(agreementId, 0, evidence);
        uint64 deadline = uint64(block.timestamp + 1 hours);
        bytes32 eventId = keccak256("e3");
        bytes32 structHash = keccak256(
            abi.encode(
                registry.ATTESTATION_TYPEHASH(),
                eventId,
                agreementId,
                uint32(0),
                uint8(1),
                evidence,
                policyHash,
                POLICY_VERSION,
                uint64(2),
                deadline
            )
        );
        bytes32 digest = keccak256(abi.encodePacked("\x19\x01", registry.domainSeparator(), structHash));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(0xB0B, digest);
        vm.expectRevert(ReactiveEventRegistry.BadSignature.selector);
        registry.attest(_att(eventId, agreementId, 0, 1, evidence, 2, deadline), abi.encodePacked(r, s, v));
    }

    function testRejectsStaleEvidence() public {
        _registerTwoStage();
        bytes32 evidence = keccak256("a0");
        _submit(agreementId, 0, evidence);
        uint64 deadline = uint64(block.timestamp + 1 hours);
        bytes32 eventId = keccak256("e4");
        bytes memory sig = _sign(agreementId, eventId, 0, 1, evidence, 2, deadline);
        vm.expectRevert(ReactiveEventRegistry.StaleAttestation.selector);
        registry.attest(_att(eventId, agreementId, 0, 1, keccak256("other"), 2, deadline), sig);
    }

    function testRejectsStalePolicyVersion() public {
        _registerTwoStage();
        bytes32 evidence = keccak256("a0");
        _submit(agreementId, 0, evidence);
        uint64 deadline = uint64(block.timestamp + 1 hours);
        bytes32 eventId = keccak256("e5");
        bytes32 structHash = keccak256(
            abi.encode(
                registry.ATTESTATION_TYPEHASH(),
                eventId,
                agreementId,
                uint32(0),
                uint8(1),
                evidence,
                keccak256("policy:v2"),
                uint32(2),
                uint64(2),
                deadline
            )
        );
        bytes32 digest = keccak256(abi.encodePacked("\x19\x01", registry.domainSeparator(), structHash));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(verifierKey, digest);
        vm.expectRevert(ReactiveEventRegistry.BadSignature.selector);
        registry.attest(_att(eventId, agreementId, 0, 1, evidence, 2, deadline), abi.encodePacked(r, s, v));
    }

    /// @dev Returns the same signature with s complemented and v flipped: valid ECDSA, non-canonical.
    function _malleable(bytes memory sig) internal pure returns (bytes memory) {
        bytes32 r;
        bytes32 s;
        uint8 v;
        assembly {
            r := mload(add(sig, 0x20))
            s := mload(add(sig, 0x40))
            v := byte(0, mload(add(sig, 0x60)))
        }
        uint256 n = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141;
        return abi.encodePacked(r, bytes32(n - uint256(s)), v == 27 ? uint8(28) : uint8(27));
    }

    function testRejectsMalleableSignature() public {
        _registerTwoStage();
        bytes32 evidence = keccak256("a0");
        _submit(agreementId, 0, evidence);
        uint64 deadline = uint64(block.timestamp + 1 hours);
        bytes32 eventId = keccak256("malleable");
        bytes memory sig = _sign(agreementId, eventId, 0, 1, evidence, 2, deadline);

        vm.expectRevert(ReactiveEventRegistry.BadSignature.selector);
        registry.attest(_att(eventId, agreementId, 0, 1, evidence, 2, deadline), _malleable(sig));
    }

    function testRejectsDuplicateAgreementId() public {
        _registerTwoStage();
        uint256[] memory amounts = new uint256[](1);
        amounts[0] = 1e6;
        ReactiveEventRegistry.Policy memory p = _policy(amounts, RELEASE);
        vm.prank(payer);
        vm.expectRevert(ReactiveEventRegistry.BadState.selector);
        registry.registerAgreement(agreementId, payee, verifier, p);
    }

    function testRejectsZeroAddressParty() public {
        uint256[] memory amounts = new uint256[](1);
        amounts[0] = 1e6;
        ReactiveEventRegistry.Policy memory p = _policy(amounts, RELEASE);
        vm.prank(payer);
        vm.expectRevert(ReactiveEventRegistry.BadPolicy.selector);
        registry.registerAgreement(agreementId, address(0), verifier, p);

        vm.prank(payer);
        vm.expectRevert(ReactiveEventRegistry.BadPolicy.selector);
        registry.registerAgreement(agreementId, payee, address(0), p);
    }

    function testRejectsTooManyStages() public {
        uint256[] memory amounts = new uint256[](65);
        for (uint256 i = 0; i < 65; i++) amounts[i] = 1e6;
        vm.prank(payer);
        vm.expectRevert(ReactiveEventRegistry.BadPolicy.selector);
        registry.registerAgreement(agreementId, payee, verifier, _policy(amounts, RELEASE));
    }

    function testRejectsZeroTerm() public {
        uint256[] memory amounts = new uint256[](1);
        amounts[0] = 1e6;
        ReactiveEventRegistry.Policy memory p = _policy(amounts, RELEASE);
        p.termEpochs = 0;
        vm.prank(payer);
        vm.expectRevert(ReactiveEventRegistry.TermTooLong.selector);
        registry.registerAgreement(agreementId, payee, verifier, p);
    }

    function testRejectsUnknownAction() public {
        _registerTwoStage();
        bytes32 evidence = keccak256("a0");
        _submit(agreementId, 0, evidence);
        uint64 deadline = uint64(block.timestamp + 1 hours);
        bytes32 eventId = keccak256("bad-action");
        bytes memory sig = _sign(agreementId, eventId, 0, 3, evidence, 2, deadline);
        vm.expectRevert(ReactiveEventRegistry.BadState.selector);
        registry.attest(_att(eventId, agreementId, 0, 3, evidence, 2, deadline), sig);
    }

    function testRejectsMalformedSignature() public {
        _registerTwoStage();
        bytes32 evidence = keccak256("a0");
        _submit(agreementId, 0, evidence);
        uint64 deadline = uint64(block.timestamp + 1 hours);
        bytes32 eventId = keccak256("short-sig");
        vm.expectRevert(ReactiveEventRegistry.BadSignature.selector);
        registry.attest(_att(eventId, agreementId, 0, 1, evidence, 2, deadline), hex"1234");
    }

    function testRejectsDoubleOpen() public {
        _registerTwoStage();
        _accept(agreementId);
        vm.startPrank(payee);
        registry.openStage(agreementId, 0);
        vm.expectRevert(ReactiveEventRegistry.BadState.selector);
        registry.openStage(agreementId, 0);
        vm.stopPrank();
    }

    function testRejectsNonPayeeOpen() public {
        _registerTwoStage();
        vm.prank(outsider);
        vm.expectRevert(ReactiveEventRegistry.NotPayee.selector);
        registry.openStage(agreementId, 0);
    }

    /// The payee countersigns the terms the payer registered, and only then may the stage open.
    function testPayeeAcceptsRegisteredTermsAndThenOpens() public {
        _registerTwoStage();
        assertFalse(registry.isAccepted(agreementId));

        vm.expectEmit(true, true, false, true, address(registry));
        emit AgreementAccepted(agreementId, payee, policyHash, uint64(block.timestamp));
        vm.prank(payee);
        registry.acceptAgreement(agreementId, policyHash);

        assertTrue(registry.isAccepted(agreementId));
        assertEq(registry.acceptedAt(agreementId), uint64(block.timestamp));

        vm.prank(payee);
        registry.openStage(agreementId, 0);
        assertEq(uint8(_stageState(agreementId, 0)), uint8(ReactiveEventRegistry.State.OPEN));
    }

    /// The signature is the payee's own account: the payer cannot consent for them.
    function testPayerCannotAccept() public {
        _registerTwoStage();
        vm.prank(payer);
        vm.expectRevert(ReactiveEventRegistry.NotPayee.selector);
        registry.acceptAgreement(agreementId, policyHash);
        assertFalse(registry.isAccepted(agreementId));
    }

    /// An outsider cannot countersign either, and accepting for someone else leaves the flag clear.
    function testOutsiderCannotAccept() public {
        _registerTwoStage();
        vm.prank(outsider);
        vm.expectRevert(ReactiveEventRegistry.NotPayee.selector);
        registry.acceptAgreement(agreementId, policyHash);
        assertFalse(registry.isAccepted(agreementId));
    }

    /// The terms hash must be the one in storage: a caller cannot accept a clause nobody registered.
    function testAcceptRejectsWrongTermsHash() public {
        _registerTwoStage();
        vm.prank(payee);
        vm.expectRevert(ReactiveEventRegistry.TermsMismatch.selector);
        registry.acceptAgreement(agreementId, keccak256("policy:v1-amended"));
        assertFalse(registry.isAccepted(agreementId));
    }

    /// No payee action can precede the countersignature.
    function testOpenBeforeAcceptanceReverts() public {
        _registerTwoStage();
        vm.prank(payee);
        vm.expectRevert(ReactiveEventRegistry.NotAccepted.selector);
        registry.openStage(agreementId, 0);
        assertEq(uint8(_stageState(agreementId, 0)), uint8(ReactiveEventRegistry.State.LOCKED));
    }

    /// Acceptance is once: a second call cannot move the recorded instant.
    function testAcceptTwiceReverts() public {
        _registerTwoStage();
        vm.prank(payee);
        registry.acceptAgreement(agreementId, policyHash);
        uint64 first = registry.acceptedAt(agreementId);
        vm.warp(block.timestamp + 1 hours);
        vm.prank(payee);
        vm.expectRevert(ReactiveEventRegistry.AlreadyAccepted.selector);
        registry.acceptAgreement(agreementId, policyHash);
        assertEq(registry.acceptedAt(agreementId), first);
    }

    /// An agreement that was never registered has no terms to accept.
    function testAcceptUnknownAgreementReverts() public {
        vm.prank(payee);
        vm.expectRevert(ReactiveEventRegistry.BadState.selector);
        registry.acceptAgreement(keccak256("NEVER-REGISTERED"), policyHash);
    }

    /// The pack hash is the chain's door to the documents: the payer commits it once.
    function testPayerCommitsTheDocumentPackOnce() public {
        _registerTwoStage();
        bytes32 packHash = keccak256("pack:v1");
        vm.expectEmit(true, false, false, true, address(registry));
        emit DocumentPackCommitted(agreementId, packHash, uint64(block.timestamp));
        vm.prank(payer);
        registry.commitDocumentPack(agreementId, packHash);
        assertEq(registry.documentPack(agreementId), packHash);

        vm.prank(payer);
        vm.expectRevert(ReactiveEventRegistry.AlreadyCommitted.selector);
        registry.commitDocumentPack(agreementId, keccak256("pack:v2"));
    }

    /// The payee, or anyone else, cannot name the documents.
    function testOnlyPayerCommitsTheDocumentPack() public {
        _registerTwoStage();
        vm.prank(payee);
        vm.expectRevert(ReactiveEventRegistry.NotPayer.selector);
        registry.commitDocumentPack(agreementId, keccak256("pack:forged"));
    }

    function testEscrowTransferFailureReverts() public {
        RejectingUSDC hostile = new RejectingUSDC();
        ReactiveEventRegistry strict = new ReactiveEventRegistry(IERC20(address(hostile)));
        uint256[] memory amounts = new uint256[](1);
        amounts[0] = 1e6;
        ReactiveEventRegistry.Policy memory p = _policy(amounts, RELEASE);
        vm.prank(payer);
        vm.expectRevert(ReactiveEventRegistry.TransferFailed.selector);
        strict.registerAgreement(agreementId, payee, verifier, p);
    }

    function testWithdrawTransferFailureReverts() public {
        // A token that pays on register and refuses on withdraw.
        FlakyUSDC flaky = new FlakyUSDC();
        ReactiveEventRegistry broker = new ReactiveEventRegistry(IERC20(address(flaky)));
        flaky.mint(payer, 10e6);
        vm.prank(payer);
        flaky.approve(address(broker), 10e6);

        uint256[] memory amounts = new uint256[](1);
        amounts[0] = 1e6;
        vm.prank(payer);
        broker.registerAgreement(agreementId, payee, verifier, _policy(amounts, RELEASE));

        bytes32 evidence = keccak256("a0");
        vm.prank(payee);
        broker.acceptAgreement(agreementId, policyHash);
        vm.startPrank(payee);
        broker.openStage(agreementId, 0);
        broker.submitEvidence(agreementId, 0, evidence, agreementEnd + 30 days);
        vm.stopPrank();

        uint64 deadline = uint64(block.timestamp + 1 hours);
        bytes32 eventId = keccak256("flaky");
        broker.attest(
            _att(eventId, agreementId, 0, 1, evidence, 2, deadline),
            _signFor(broker, agreementId, eventId, 0, 1, evidence, 2, deadline)
        );

        flaky.setFailTransfers(true);
        vm.prank(payee);
        vm.expectRevert(ReactiveEventRegistry.TransferFailed.selector);
        broker.withdraw();
    }

    function testRejectsAlreadyExpiredEvidence() public {
        // agreementEnd far enough in the past that the dispute-tail check passes while the
        // timestamp check still fires.
        vm.warp(block.timestamp + 60 days);
        uint256[] memory amounts = new uint256[](1);
        amounts[0] = 1e6;
        ReactiveEventRegistry.Policy memory p = _policy(amounts, RELEASE);
        p.agreementEnd = uint64(block.timestamp) - 31 days;
        vm.prank(payer);
        registry.registerAgreement(agreementId, payee, verifier, p);

        _accept(agreementId);
        vm.startPrank(payee);
        registry.openStage(agreementId, 0);
        vm.expectRevert(ReactiveEventRegistry.EvidenceExpiryTooShort.selector);
        registry.submitEvidence(agreementId, 0, keccak256("e"), uint64(block.timestamp) - 1);
        vm.stopPrank();
    }

    function testRejectsInvalidV() public {
        _registerTwoStage();
        bytes32 evidence = keccak256("a0");
        _submit(agreementId, 0, evidence);
        uint64 deadline = uint64(block.timestamp + 1 hours);
        bytes32 eventId = keccak256("bad-v");
        bytes memory sig = _sign(agreementId, eventId, 0, 1, evidence, 2, deadline);
        sig[64] = bytes1(uint8(29));
        vm.expectRevert(ReactiveEventRegistry.BadSignature.selector);
        registry.attest(_att(eventId, agreementId, 0, 1, evidence, 2, deadline), sig);
    }

    function testRejectsSubmitOnLockedStage() public {
        _registerTwoStage();
        vm.prank(payee);
        vm.expectRevert(ReactiveEventRegistry.BadState.selector);
        registry.submitEvidence(agreementId, 0, keccak256("e"), agreementEnd + 30 days);
    }

    function testRejectsWithdrawWithNothingPending() public {
        vm.prank(payee);
        vm.expectRevert(bytes("NOTHING"));
        registry.withdraw();
    }

    function testRejectsUnrecoverableSignature() public {
        _registerTwoStage();
        bytes32 evidence = keccak256("a0");
        _submit(agreementId, 0, evidence);
        uint64 deadline = uint64(block.timestamp + 1 hours);
        bytes32 eventId = keccak256("zero-signer");
        // Well-formed but recovers to address(0): r = 0, canonical s, valid v.
        bytes memory sig = abi.encodePacked(bytes32(0), bytes32(uint256(1)), bytes1(uint8(27)));
        vm.expectRevert(ReactiveEventRegistry.BadSignature.selector);
        registry.attest(_att(eventId, agreementId, 0, 1, evidence, 2, deadline), sig);
    }

    function testRejectsNonPayeeSubmit() public {
        _registerTwoStage();
        vm.prank(outsider);
        vm.expectRevert(ReactiveEventRegistry.NotPayee.selector);
        registry.submitEvidence(agreementId, 0, keccak256("e"), agreementEnd + 30 days);
    }

    function testRejectsAttestationOnUnsubmittedStage() public {
        _registerTwoStage();
        _accept(agreementId);
        vm.prank(payee);
        registry.openStage(agreementId, 0);
        uint64 deadline = uint64(block.timestamp + 1 hours);
        bytes32 eventId = keccak256("e6");
        bytes memory sig = _sign(agreementId, eventId, 0, 1, keccak256("x"), 1, deadline);
        vm.expectRevert(ReactiveEventRegistry.BadState.selector);
        registry.attest(_att(eventId, agreementId, 0, 1, keccak256("x"), 1, deadline), sig);
    }

    function testNextSequenceTracksSubmissions() public {
        _registerTwoStage();
        _submit(agreementId, 0, keccak256("e"));
        assertEq(registry.nextSequence(agreementId), 2);
        _submit(agreementId, 1, keccak256("e2"));
        assertEq(registry.nextSequence(agreementId), 3);
    }

    function testDomainSeparatorMatchesProtocolDomain() public view {
        bytes32 expected = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256("ReactiveEventProtocol"),
                keccak256("1"),
                block.chainid,
                address(registry)
            )
        );
        assertEq(registry.domainSeparator(), expected);
    }

    // The exact strings published in handoffs/eip712.json. If one of these assertions fails, the
    // published preimage is wrong and every attestation the frontend signs will revert.
    string internal constant ATTESTATION_PREIMAGE =
        "EventAttestation(bytes32 eventId,bytes32 agreementId,uint32 milestoneId,uint8 action,bytes32 evidenceHash,bytes32 policyHash,uint32 policyVersion,uint64 actionSequence,uint64 deadline)";
    string internal constant AGREEMENT_TERMS_PREIMAGE =
        "AgreementTerms(string title,bytes32 agreementId,address payer,address payee,address verifier,bytes32 policyHash,uint32 policyVersion,uint32 stageCount,bytes32 amountsHash,uint64 agreementEnd)";
    string internal constant DOMAIN_PREIMAGE =
        "EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)";

    function testPublishedTypeStringsHashToConstants() public view {
        assertEq(keccak256(bytes(ATTESTATION_PREIMAGE)), registry.ATTESTATION_TYPEHASH());
        assertEq(
            keccak256(bytes(ATTESTATION_PREIMAGE)), 0xbd98049b22aa4d02df4b7ba3637fc2429ddadf184222859ef0f55f0808bfe984
        );
        assertEq(
            keccak256(bytes(AGREEMENT_TERMS_PREIMAGE)),
            0xea5b4f10a95fe65661c73de97a56cb81020ac8dac43cf70d9353d6063af6d2c0
        );
        assertEq(keccak256(bytes(DOMAIN_PREIMAGE)), 0x8b73c3c69bb8fe3d512ecc4cf759cc79239f7b179b0ffacaa9a75d522b39400f);
    }

    function testDomainSeparatorIsKeccakOfPublishedDomain() public view {
        bytes32 expected = keccak256(
            abi.encode(
                keccak256(bytes(DOMAIN_PREIMAGE)),
                keccak256(bytes("ReactiveEventProtocol")),
                keccak256(bytes("1")),
                block.chainid,
                address(registry)
            )
        );
        assertEq(registry.domainSeparator(), expected);
    }

    /// Spec v0.2 §6: a valid REJECT preserves the refusal in history and reopens the stage.
    function testRejectionEventCarriesRefusedEvidenceHash() public {
        _registerTwoStage();
        bytes32 evidence = keccak256("refused-evidence");
        _submit(agreementId, 0, evidence);
        uint64 expiry = agreementEnd + 30 days;
        uint64 seq = registry.nextSequence(agreementId);
        uint64 deadline = uint64(block.timestamp + 1 hours);
        bytes32 eventId = keccak256("refuse-1");
        bytes memory sig = _sign(agreementId, eventId, 0, 2, evidence, seq, deadline);

        vm.expectEmit(true, true, true, true);
        emit StageRejected(agreementId, 0, eventId, evidence, expiry, seq, uint64(block.timestamp));
        registry.attest(_att(eventId, agreementId, 0, 2, evidence, seq, deadline), sig);

        (ReactiveEventRegistry.State state, uint256 amount, bytes32 evidenceHash,,) = registry.stages(agreementId, 0);
        assertEq(uint8(state), uint8(ReactiveEventRegistry.State.OPEN));
        assertEq(evidenceHash, bytes32(0), "the refused evidence is cleared for the next attempt");
        assertEq(amount, 100e6, "escrow is not touched by a rejection");
        assertEq(registry.pendingWithdrawals(payee), 0);
    }

    /// Reject -> resubmit -> approve completes the agreement and pays the stage exactly once.
    function testRejectThenResubmitThenApproveCompletesAndPaysOnce() public {
        _registerTwoStage();
        bytes32 refused = keccak256("bad-evidence");
        _submit(agreementId, 0, refused);
        _reject(agreementId, 0, refused, keccak256("reject-a"));

        bytes32 accepted = keccak256("good-evidence");
        vm.prank(payee);
        registry.submitEvidence(agreementId, 0, accepted, agreementEnd + 30 days);
        _approve(agreementId, 0, accepted, keccak256("approve-a"));

        assertEq(uint8(_stageState(agreementId, 0)), uint8(ReactiveEventRegistry.State.SETTLED));
        assertEq(uint8(_stageState(agreementId, 1)), uint8(ReactiveEventRegistry.State.OPEN));
        assertEq(registry.pendingWithdrawals(payee), 100e6, "paid once");

        // Finish the second stage: the agreement completes and the payee's total is one stage sum.
        vm.prank(payee);
        registry.submitEvidence(agreementId, 1, keccak256("stage-1"), agreementEnd + 30 days);
        vm.expectEmit(true, true, false, true);
        emit AgreementCompleted(agreementId, uint64(block.timestamp));
        _approve(agreementId, 1, keccak256("stage-1"), keccak256("approve-b"));

        assertEq(registry.completedAt(agreementId), uint64(block.timestamp), "completion is readable on the agreement");
        assertEq(registry.pendingWithdrawals(payee), 200e6, "each stage paid exactly once");

        vm.prank(payee);
        registry.withdraw();
        assertEq(usdc.balanceOf(payee), 200e6);
    }

    /// A settlement opens exactly one next stage, and never more.
    function testPaidStageAutoOpensExactlyOneNextStage() public {
        _registerThreeStage();
        _submit(agreementId, 0, keccak256("s0"));

        vm.recordLogs();
        _approve(agreementId, 0, keccak256("s0"), keccak256("adv-0"));

        Vm.Log[] memory logs = vm.getRecordedLogs();
        bytes32 opened = keccak256("StageOpened(bytes32,uint32)");
        uint256 openedCount;
        uint32 openedStage;
        for (uint256 i = 0; i < logs.length; i++) {
            if (logs[i].topics[0] == opened) {
                openedCount++;
                openedStage = uint32(uint256(logs[i].topics[2]));
            }
        }
        assertEq(openedCount, 1, "one transition per settlement");
        assertEq(openedStage, 1);
        assertEq(uint8(_stageState(agreementId, 1)), uint8(ReactiveEventRegistry.State.OPEN));
        assertEq(uint8(_stageState(agreementId, 2)), uint8(ReactiveEventRegistry.State.LOCKED), "only one stage");
    }

    /// Two stages, two approvals, no manual openStage anywhere: the cycle completes.
    function testTwoStageCycleCompletesWithNoManualOpenStage() public {
        _registerTwoStage();
        _submit(agreementId, 0, keccak256("one"));
        _approve(agreementId, 0, keccak256("one"), keccak256("e-one"));
        assertEq(uint8(_stageState(agreementId, 1)), uint8(ReactiveEventRegistry.State.OPEN));

        vm.prank(payee);
        registry.submitEvidence(agreementId, 1, keccak256("two"), agreementEnd + 30 days);
        _approve(agreementId, 1, keccak256("two"), keccak256("e-two"));

        assertEq(uint8(_stageState(agreementId, 1)), uint8(ReactiveEventRegistry.State.SETTLED));
        assertEq(registry.completedAt(agreementId), uint64(block.timestamp));
        assertEq(registry.settledStages(agreementId), 2, "the readable status is not a client guess");
        assertEq(registry.pendingWithdrawals(payee), 200e6);
    }

    /// A rejection is not completion: the agreement's completedAt stays zero.
    function testRejectionDoesNotCompleteAgreement() public {
        _registerInvoice();
        _submit(invoiceId, 0, keccak256("refused"));
        _reject(invoiceId, 0, keccak256("refused"), keccak256("r-invoice"));
        assertEq(registry.completedAt(invoiceId), 0);
        assertEq(registry.settledStages(invoiceId), 0);
    }
}
