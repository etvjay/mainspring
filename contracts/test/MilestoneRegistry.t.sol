// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import { Test } from "forge-std/Test.sol";
import { MilestoneRegistry, IERC20 } from "../src/MilestoneRegistry.sol";
import { MockUSDC } from "./MockUSDC.sol";

contract MilestoneRegistryTest is Test {
    MilestoneRegistry internal registry;
    MockUSDC internal usdc;

    address internal client = address(0xC11E);
    address internal contractor = address(0xC047);
    address internal verifier = address(0x7E1F);
    address internal outsider = address(0xBAD);

    uint256 internal verifierKey = 0xA11CE;
    bytes32 internal agreementId = keccak256("AGREEMENT-1");
    bytes32 internal policyHash = keccak256("policy:v1");
    uint32 internal constant POLICY_VERSION = 1;
    uint64 internal agreementEnd = uint64(block.timestamp + 10 days);

    event ExecutionReceipt(
        bytes32 indexed agreementId,
        uint32 indexed milestoneId,
        bytes32 indexed eventId,
        uint8 action,
        bytes32 evidenceHash,
        uint64 actionSequence,
        uint64 timestamp
    );

    function setUp() public {
        usdc = new MockUSDC();
        registry = new MilestoneRegistry(IERC20(address(usdc)));
        verifier = vm.addr(verifierKey);
        usdc.mint(client, 1_000e6);
        vm.prank(client);
        usdc.approve(address(registry), 1_000e6);
    }

    function _register(uint32 milestones, uint32 termEpochs) internal {
        vm.prank(client);
        registry.registerAgreement(
            agreementId, contractor, verifier, policyHash, POLICY_VERSION, milestones, 100e6, agreementEnd, termEpochs
        );
    }

    function _submit(uint32 milestoneId, bytes32 evidenceHash) internal {
        vm.startPrank(contractor);
        registry.openMilestone(agreementId, milestoneId);
        registry.submitMilestone(agreementId, milestoneId, evidenceHash, agreementEnd + 30 days);
        vm.stopPrank();
    }

    function _sign(
        bytes32 eventId,
        uint32 milestoneId,
        uint8 action,
        bytes32 evidenceHash,
        uint64 sequence,
        uint64 deadline
    ) internal view returns (bytes memory) {
        bytes32 structHash = keccak256(
            abi.encode(
                registry.ATTESTATION_TYPEHASH(),
                eventId,
                agreementId,
                milestoneId,
                action,
                evidenceHash,
                policyHash,
                POLICY_VERSION,
                sequence,
                deadline
            )
        );
        bytes32 digest = keccak256(abi.encodePacked("\x19\x01", registry.domainSeparator(), structHash));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(verifierKey, digest);
        return abi.encodePacked(r, s, v);
    }

    function testLifecyclePaysContractor() public {
        _register(2, 53);
        bytes32 evidenceHash = keccak256("evidence-1");
        _submit(0, evidenceHash);

        uint64 deadline = uint64(block.timestamp + 1 hours);
        bytes32 eventId = keccak256("evt-1");
        bytes memory sig = _sign(eventId, 0, 1, evidenceHash, 2, deadline);

        vm.expectEmit(true, true, true, true);
        emit ExecutionReceipt(agreementId, 0, eventId, 1, evidenceHash, 2, uint64(block.timestamp));
        registry.attest(eventId, agreementId, 0, 1, evidenceHash, 2, deadline, sig);

        assertEq(registry.pendingWithdrawals(contractor), 100e6);
        vm.prank(contractor);
        registry.withdraw();
        assertEq(usdc.balanceOf(contractor), 100e6);
    }

    function testRejectsLongTerm() public {
        vm.prank(client);
        vm.expectRevert(MilestoneRegistry.TermTooLong.selector);
        registry.registerAgreement(
            agreementId, contractor, verifier, policyHash, POLICY_VERSION, 2, 100e6, agreementEnd, 54
        );
    }

    function testAcceptsMaximumTerm() public {
        _register(2, 53);
        (,,,,,, uint32 termEpochs,,,) = registry.agreements(agreementId);
        assertEq(termEpochs, 53);
    }

    function testRejectsShortEvidenceExpiry() public {
        _register(2, 53);
        vm.startPrank(contractor);
        registry.openMilestone(agreementId, 0);
        vm.expectRevert(MilestoneRegistry.EvidenceExpiryTooShort.selector);
        registry.submitMilestone(agreementId, 0, keccak256("e"), agreementEnd + 29 days);
        vm.stopPrank();
    }

    function testRejectsReplayedEvent() public {
        _register(1, 53);
        bytes32 evidenceHash = keccak256("e");
        _submit(0, evidenceHash);
        uint64 deadline = uint64(block.timestamp + 1 hours);
        bytes32 eventId = keccak256("evt");
        bytes memory sig = _sign(eventId, 0, 1, evidenceHash, 2, deadline);
        registry.attest(eventId, agreementId, 0, 1, evidenceHash, 2, deadline, sig);

        vm.expectRevert(MilestoneRegistry.ReusedEvent.selector);
        registry.attest(eventId, agreementId, 0, 1, evidenceHash, 2, deadline, sig);
    }

    function testRejectsBadSequence() public {
        _register(1, 53);
        bytes32 evidenceHash = keccak256("e");
        _submit(0, evidenceHash);
        uint64 deadline = uint64(block.timestamp + 1 hours);
        bytes memory sig = _sign(keccak256("e1"), 0, 1, evidenceHash, 9, deadline);
        vm.expectRevert(MilestoneRegistry.BadSequence.selector);
        registry.attest(keccak256("e1"), agreementId, 0, 1, evidenceHash, 9, deadline, sig);
    }

    function testRejectsExpiredAttestation() public {
        _register(1, 53);
        bytes32 evidenceHash = keccak256("e");
        _submit(0, evidenceHash);
        uint64 deadline = uint64(block.timestamp);
        bytes memory sig = _sign(keccak256("e2"), 0, 1, evidenceHash, 1, deadline);
        vm.warp(block.timestamp + 1);
        vm.expectRevert(MilestoneRegistry.Expired.selector);
        registry.attest(keccak256("e2"), agreementId, 0, 1, evidenceHash, 2, deadline, sig);
    }

    function testRejectsWrongSigner() public {
        _register(1, 53);
        bytes32 evidenceHash = keccak256("e");
        _submit(0, evidenceHash);
        uint64 deadline = uint64(block.timestamp + 1 hours);
        bytes32 eventId = keccak256("e3");
        bytes32 structHash = keccak256(
            abi.encode(
                registry.ATTESTATION_TYPEHASH(),
                eventId,
                agreementId,
                uint32(0),
                uint8(1),
                evidenceHash,
                policyHash,
                POLICY_VERSION,
                uint64(2),
                deadline
            )
        );
        bytes32 digest = keccak256(abi.encodePacked("\x19\x01", registry.domainSeparator(), structHash));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(0xB0B, digest);
        bytes memory sig = abi.encodePacked(r, s, v);
        vm.expectRevert(MilestoneRegistry.BadSignature.selector);
        registry.attest(eventId, agreementId, 0, 1, evidenceHash, 2, deadline, sig);
    }

    function testRejectsStaleEvidence() public {
        _register(1, 53);
        bytes32 evidenceHash = keccak256("e");
        _submit(0, evidenceHash);
        uint64 deadline = uint64(block.timestamp + 1 hours);
        bytes32 eventId = keccak256("e4");
        bytes memory sig = _sign(eventId, 0, 1, evidenceHash, 2, deadline);
        vm.expectRevert(MilestoneRegistry.StaleAttestation.selector);
        registry.attest(eventId, agreementId, 0, 1, keccak256("other"), 2, deadline, sig);
    }

    function testRejectsStalePolicyVersion() public {
        _register(1, 53);
        bytes32 evidenceHash = keccak256("e");
        _submit(0, evidenceHash);
        uint64 deadline = uint64(block.timestamp + 1 hours);
        bytes32 eventId = keccak256("e5");
        bytes32 structHash = keccak256(
            abi.encode(
                registry.ATTESTATION_TYPEHASH(),
                eventId,
                agreementId,
                uint32(0),
                uint8(1),
                evidenceHash,
                keccak256("policy:v2"),
                uint32(2),
                uint64(2),
                deadline
            )
        );
        bytes32 digest = keccak256(abi.encodePacked("\x19\x01", registry.domainSeparator(), structHash));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(verifierKey, digest);
        vm.expectRevert(MilestoneRegistry.BadSignature.selector);
        registry.attest(eventId, agreementId, 0, 1, evidenceHash, 2, deadline, abi.encodePacked(r, s, v));
    }

    function testRejectsNonContractorSubmit() public {
        _register(1, 53);
        vm.prank(outsider);
        vm.expectRevert(MilestoneRegistry.NotContractor.selector);
        registry.submitMilestone(agreementId, 0, keccak256("e"), agreementEnd + 30 days);
    }

    function testNextSequenceTracksSubmissions() public {
        _register(2, 53);
        _submit(0, keccak256("e"));
        assertEq(registry.nextSequence(agreementId), 2);
        _submit(1, keccak256("e2"));
        assertEq(registry.nextSequence(agreementId), 3);
    }

    function testDomainSeparatorMatchesChain() public view {
        bytes32 expected = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256("ArcMilestoneRegistry"),
                keccak256("1"),
                block.chainid,
                address(registry)
            )
        );
        assertEq(registry.domainSeparator(), expected);
    }
}
